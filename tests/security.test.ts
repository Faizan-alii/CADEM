// Phase 10: auto-lock timing and the saved security setting. The AppState wiring in AuthProvider is React Native and is not run here.
import assert from "node:assert/strict";
import test from "node:test";

import { isLockTimeout, lockTimeoutLabel, parseLockTimeout, shouldLockOnReturn } from "../src/auth/lockPolicy";
import { DEFAULT_LOCK_TIMEOUT_MS, LOCK_TIMEOUT_OPTIONS_MS } from "../src/constants/policy";
import { settingsStore } from "../src/security/settingsStore";
import { store } from "./fakes/expoSecureStore";

const MIN = 60_000;

test("the default is the strictest choice and every option is valid", () => {
  assert.equal(DEFAULT_LOCK_TIMEOUT_MS, 0);
  assert.equal(Math.min(...LOCK_TIMEOUT_OPTIONS_MS), 0);
  for (const ms of LOCK_TIMEOUT_OPTIONS_MS) assert.ok(isLockTimeout(ms));
  for (const bad of [-1, 1, 30_000, 3_600_000, NaN, "0", null, undefined]) assert.ok(!isLockTimeout(bad), String(bad));
});

test("saved setting: valid values are read; missing, damaged or tampered data gives the strictest setting", () => {
  assert.equal(parseLockTimeout(null), 0);
  assert.equal(parseLockTimeout(JSON.stringify({ lockTimeoutMs: 5 * MIN })), 5 * MIN);
  assert.equal(parseLockTimeout(JSON.stringify({ lockTimeoutMs: 999_999_999 })), 0, "a value that is not an offered option is ignored");
  assert.equal(parseLockTimeout(JSON.stringify({ lockTimeoutMs: -5 })), 0);
  assert.equal(parseLockTimeout(JSON.stringify({ lockTimeoutMs: "300000" })), 0);
  assert.equal(parseLockTimeout("not json"), 0);
  assert.equal(parseLockTimeout("null"), 0);
  assert.equal(parseLockTimeout("[]"), 0);
});

test("the setting is saved in the secure store and read back; it never holds a PIN", async () => {
  store.clear();
  assert.equal(await settingsStore.loadLockTimeout(), 0);
  await settingsStore.saveLockTimeout(15 * MIN);
  assert.equal(await settingsStore.loadLockTimeout(), 15 * MIN);
  const raw = [...store.entries()].filter(([key]) => key.includes("security.settings"));
  assert.equal(raw.length, 1);
  assert.deepEqual(JSON.parse(raw[0][1]), { lockTimeoutMs: 15 * MIN });
  store.set(raw[0][0], "{broken");
  assert.equal(await settingsStore.loadLockTimeout(), 0, "damaged data falls back to locking at once");
});

test("lock on return: immediately, after the chosen time, and when the clock jumps back", () => {
  const t0 = 1_700_000_000_000;
  assert.equal(shouldLockOnReturn(null, t0, 0), false, "the app never left, so there is nothing to lock");
  assert.equal(shouldLockOnReturn(t0, t0 + 1, 0), true, "'Immediately' always locks");
  assert.equal(shouldLockOnReturn(t0, t0 + MIN - 1, MIN), false, "back before the time is up");
  assert.equal(shouldLockOnReturn(t0, t0 + MIN, MIN), true, "exactly at the time");
  assert.equal(shouldLockOnReturn(t0, t0 + 20 * MIN, 15 * MIN), true);
  assert.equal(shouldLockOnReturn(t0, t0 + 14 * MIN, 15 * MIN), false);
  assert.equal(shouldLockOnReturn(t0, t0 - 5 * MIN, 15 * MIN), true, "a clock set backwards locks (fail safe)");
});

test("labels are plain words", () => {
  assert.deepEqual(LOCK_TIMEOUT_OPTIONS_MS.map(lockTimeoutLabel), ["Immediately", "After 1 minute", "After 5 minutes", "After 15 minutes"]);
});
