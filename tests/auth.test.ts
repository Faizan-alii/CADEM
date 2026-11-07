// Phase 03 regression tests (profile, PIN, lock rules) plus a run of the auth service on the
// real Phase 04 database layer.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";

import { createAuthService } from "../src/auth/authService";
import { lockoutDelayMs } from "../src/auth/lockout";
import type { AttemptState, PinHasher, PinStore, PinVerifier, ProfileRepository } from "../src/auth/types";
import * as v from "../src/auth/validation";
import { PBKDF2_ITERATIONS } from "../src/constants/policy";
import { withDatabase } from "../src/data/database";
import { profileRepository } from "../src/data/profileRepository";
import type { RescuerProfile } from "../src/data/types";
import { pinStore } from "../src/security/pinStore";
import { constantTimeEqual, createPinHasher } from "../src/security/pinHash";
import { setFailWrites, store } from "./fakes/expoSecureStore";

const rb = (n: number) => new Uint8Array(randomBytes(n));
const realHasher = createPinHasher(rb);
const PIN_OK = "482916";
const good = { displayName: "  Ayesha   Khan ", role: " Medic ", pin: PIN_OK, pinConfirmation: PIN_OK };

type WorldOptions = { failCreate?: boolean; failSaveVerifier?: boolean; hasher?: PinHasher };
function makeWorld(opts: WorldOptions = {}) {
  let profile: RescuerProfile | null = null;
  let verifier: PinVerifier | null = null;
  let attempts: AttemptState = { failedAttempts: 0, lockedUntil: null };
  const log: string[] = [];
  const flags = { createFail: !!opts.failCreate, verifierFail: !!opts.failSaveVerifier };
  const profiles: ProfileRepository = {
    async get() { return profile; },
    async create(p) { if (flags.createFail) throw new Error("db down"); if (profile) throw new Error("exists"); profile = p; },
    async update(id, c) { if (!profile || profile.id !== id) throw new Error("none"); profile = { ...profile, ...c }; return profile; },
  };
  const pins: PinStore = {
    async loadVerifier() { return verifier; },
    async saveVerifier(x) { if (flags.verifierFail) throw new Error("store down"); verifier = x; log.push(JSON.stringify(x)); },
    async deleteVerifier() { verifier = null; },
    async loadAttempts() { return attempts; },
    async saveAttempts(a) { attempts = a; log.push(JSON.stringify(a)); },
  };
  let clock = 1_700_000_000_000;
  let ids = 0;
  const build = (hasher: PinHasher) => createAuthService({ profiles, pins, hasher, now: () => clock, newId: () => `id-${++ids}` });
  return {
    svc: build(opts.hasher ?? realHasher), flags, log,
    advance: (ms: number) => { clock += ms; },
    restart: (hasher: PinHasher = realHasher) => build(hasher),
    get profile() { return profile; }, get verifier() { return verifier; }, get attempts() { return attempts; },
  };
}

test("validation", () => {
  assert.equal(v.validateDisplayName("   "), "Enter your name.");
  assert.ok(v.validateDisplayName("x".repeat(41)));
  assert.equal(v.validateDisplayName("Ali"), null);
  for (const bad of ["12345", "12345a", "111111", "123456", "654321"]) assert.ok(v.validatePin(bad), bad);
  assert.equal(v.validatePin(PIN_OK), null);
  assert.ok(v.validatePinConfirmation(PIN_OK, "482917"));
});

test("lockout schedule", () => {
  assert.deepEqual([0, 4, 5, 6, 7, 8, 20].map(lockoutDelayMs), [0, 0, 30000, 60000, 300000, 900000, 900000]);
});

test("PBKDF2 hasher: verifies, salts differ, no PIN in the verifier", async () => {
  const a = await realHasher.create(PIN_OK);
  const b = await realHasher.create(PIN_OK);
  assert.notEqual(a.salt, b.salt);
  assert.notEqual(a.hash, b.hash);
  assert.equal(await realHasher.verify(PIN_OK, a), true);
  assert.equal(await realHasher.verify("482917", a), false);
  assert.ok(!JSON.stringify(a).includes(PIN_OK));
  assert.equal(a.iterations, PBKDF2_ITERATIONS);
  assert.equal(realHasher.isCurrent(a), true);
  assert.equal(realHasher.isCurrent({ ...a, iterations: 60000 }), false);
  assert.equal(constantTimeEqual(new Uint8Array([1, 2]), new Uint8Array([1, 2])), true);
  assert.equal(constantTimeEqual(new Uint8Array([1, 2]), new Uint8Array([1, 3])), false);
  assert.equal(constantTimeEqual(new Uint8Array([1]), new Uint8Array([1, 2])), false);
});

test("setup: validates, persists, normalizes, no plaintext PIN anywhere", async () => {
  const w = makeWorld();
  for (const bad of [{ ...good, displayName: "  " }, { ...good, pin: "12" }, { ...good, pinConfirmation: "482917" }, { ...good, pin: "111111", pinConfirmation: "111111" }]) {
    assert.equal((await w.svc.setup(bad)).ok, false);
  }
  assert.equal(w.profile, null);
  assert.equal(w.verifier, null);
  assert.equal((await w.svc.setup(good)).ok, true);
  const stored = w.profile as RescuerProfile | null;
  assert.equal(stored?.displayName, "Ayesha Khan");
  assert.equal(stored?.role, "Medic");
  assert.match(stored?.createdAt ?? "", /^\d{4}-\d\d-\d\dT.*Z$/);
  assert.ok(![JSON.stringify(w.profile), JSON.stringify(w.verifier), ...w.log].some((s) => s.includes(PIN_OK)));
});

test("setup: double submission creates one profile; partial failure leaves nothing", async () => {
  const w = makeWorld();
  const [a, b] = await Promise.all([w.svc.setup(good), w.svc.setup(good)]);
  assert.equal([a, b].filter((x) => x.ok).length, 1);
  assert.equal((await w.svc.setup(good)).ok, false);
  const failing = makeWorld({ failCreate: true });
  assert.equal((await failing.svc.setup(good)).ok, false);
  assert.equal(failing.verifier, null);
  const noStore = makeWorld({ failSaveVerifier: true });
  assert.equal((await noStore.svc.setup(good)).ok, false);
  assert.equal(noStore.profile, null);
});

test("bootstrap: setup, locked, and recovery states", async () => {
  const w = makeWorld();
  assert.deepEqual(await w.svc.bootstrap(), { kind: "needs-setup" });
  await w.svc.setup(good);
  assert.equal((await w.restart().bootstrap()).kind, "locked");
  const broken: PinStore = { loadVerifier: async () => { throw new Error("bad"); }, saveVerifier: async () => {}, deleteVerifier: async () => {}, loadAttempts: async () => ({ failedAttempts: 0, lockedUntil: null }), saveAttempts: async () => {} };
  const recovery = createAuthService({ profiles: { get: async () => w.profile, create: async () => {}, update: async () => w.profile as RescuerProfile }, pins: broken, hasher: realHasher, now: () => 0, newId: () => "x" });
  assert.deepEqual(await recovery.bootstrap(), { kind: "recovery", reason: "storage", detail: "bad" });
  const damaged: PinStore = { ...broken, loadVerifier: async () => { throw new Error("Stored PIN data is unreadable."); } };
  const unreadable = createAuthService({ profiles: { get: async () => w.profile, create: async () => {}, update: async () => w.profile as RescuerProfile }, pins: damaged, hasher: realHasher, now: () => 0, newId: () => "x" });
  assert.deepEqual(await unreadable.bootstrap(), { kind: "recovery", reason: "unreadable" });
  const empty: PinStore = { ...broken, loadVerifier: async () => null };
  const missing = createAuthService({ profiles: { get: async () => w.profile, create: async () => {}, update: async () => w.profile as RescuerProfile }, pins: empty, hasher: realHasher, now: () => 0, newId: () => "x" });
  assert.deepEqual(await missing.bootstrap(), { kind: "recovery", reason: "missing" });
});

test("unlock: wrong PIN, counting, delay, throttle, persisted across restart, reset", async () => {
  const w = makeWorld();
  await w.svc.setup(good);
  assert.deepEqual(await w.svc.unlock("12"), { ok: false, reason: "invalid-format" });
  assert.equal(w.attempts.failedAttempts, 0);
  assert.deepEqual(await w.svc.unlock("999111"), { ok: false, reason: "incorrect", attemptsBeforeDelay: 4, retryAfterMs: null });
  for (let i = 0; i < 3; i += 1) await w.svc.unlock("999111");
  assert.deepEqual(await w.svc.unlock("999111"), { ok: false, reason: "incorrect", attemptsBeforeDelay: 0, retryAfterMs: 30000 });
  const blocked = await w.svc.unlock(PIN_OK);
  assert.equal(blocked.ok === false && blocked.reason, "throttled");
  const restarted = w.restart();
  const stillBlocked = await restarted.unlock(PIN_OK);
  assert.equal(stillBlocked.ok === false && stillBlocked.reason, "throttled");
  w.advance(31_000);
  assert.deepEqual(await restarted.unlock(PIN_OK), { ok: true });
  assert.deepEqual(w.attempts, { failedAttempts: 0, lockedUntil: null });
});

test("unlock: the attempt is saved before it is checked; storage failures fail closed", async () => {
  const w = makeWorld();
  await w.svc.setup(good);
  const order: string[] = [];
  const spy = createAuthService({
    profiles: { get: async () => w.profile, create: async () => {}, update: async () => w.profile as RescuerProfile },
    pins: { loadVerifier: async () => w.verifier, saveVerifier: async () => {}, deleteVerifier: async () => {}, loadAttempts: async () => ({ failedAttempts: 0, lockedUntil: null }), saveAttempts: async (a) => { order.push(`save:${a.failedAttempts}`); } },
    hasher: { create: realHasher.create, isCurrent: realHasher.isCurrent, verify: async (p, ver) => { order.push("verify"); return realHasher.verify(p, ver); } },
    now: () => 0, newId: () => "x",
  });
  await spy.unlock(PIN_OK);
  assert.deepEqual(order, ["save:1", "verify", "save:0"]);
  const crashing = createAuthService({
    profiles: { get: async () => w.profile, create: async () => {}, update: async () => w.profile as RescuerProfile },
    pins: { loadVerifier: async () => w.verifier, saveVerifier: async () => {}, deleteVerifier: async () => {}, loadAttempts: async () => w.attempts, saveAttempts: async () => {} },
    hasher: { create: realHasher.create, isCurrent: realHasher.isCurrent, verify: async () => { throw new Error("killed"); } },
    now: () => 0, newId: () => "x",
  });
  const r = await crashing.unlock(PIN_OK);
  assert.equal(r.ok === false && r.reason, "storage");
});

test("change PIN: needs the current PIN, failed save keeps the old verifier", async () => {
  const w = makeWorld();
  await w.svc.setup(good);
  const before = JSON.stringify(w.verifier);
  assert.equal((await w.svc.changePin("999111", "739204", "739204")).ok, false);
  assert.equal((await w.svc.changePin(PIN_OK, "739204", "739205")).ok, false);
  assert.equal((await w.svc.changePin(PIN_OK, PIN_OK, PIN_OK)).ok, false);
  assert.equal((await w.svc.changePin(PIN_OK, "123456", "123456")).ok, false);
  assert.equal(JSON.stringify(w.verifier), before);
  w.flags.verifierFail = true;
  assert.equal((await w.svc.changePin(PIN_OK, "739204", "739204")).ok, false);
  assert.equal(JSON.stringify(w.verifier), before);
  w.flags.verifierFail = false;
  assert.deepEqual(await w.svc.unlock(PIN_OK), { ok: true });
  assert.deepEqual(await w.svc.changePin(PIN_OK, "739204", "739204"), { ok: true });
  const oldPin = await w.svc.unlock(PIN_OK);
  assert.equal(oldPin.ok === false && oldPin.reason, "incorrect");
  assert.deepEqual(await w.svc.unlock("739204"), { ok: true });
  assert.ok(!w.log.some((s) => s.includes("739204") || s.includes(PIN_OK)));
});

test("update profile: id and created time stable, updated time moves, bad input rejected", async () => {
  const w = makeWorld();
  await w.svc.setup(good);
  const before = w.profile as RescuerProfile;
  w.advance(60_000);
  assert.equal((await w.svc.updateProfile(before.id, { displayName: " ", role: "" })).ok, false);
  assert.equal((await w.svc.updateProfile(before.id, { displayName: "Ayesha K.", role: "" })).ok, true);
  assert.equal(w.profile?.id, before.id);
  assert.equal(w.profile?.createdAt, before.createdAt);
  assert.notEqual(w.profile?.updatedAt, before.updatedAt);
  assert.equal(w.profile?.role, null);
});

test("old-setting verifier is re-hashed after a correct unlock; a failed re-hash still unlocks", async () => {
  const oldHasher = createPinHasher(rb, 3000);
  const w = makeWorld({ hasher: oldHasher });
  await w.svc.setup(good);
  assert.equal(w.verifier?.iterations, 3000);
  await w.restart().unlock("999111");
  assert.equal(w.verifier?.iterations, 3000);
  assert.deepEqual(await w.restart().unlock(PIN_OK), { ok: true });
  assert.equal(w.verifier?.iterations, PBKDF2_ITERATIONS);
  const stuck = makeWorld({ hasher: oldHasher });
  await stuck.svc.setup(good);
  const snapshot = JSON.stringify(stuck.verifier);
  stuck.flags.verifierFail = true;
  assert.deepEqual(await stuck.restart().unlock(PIN_OK), { ok: true });
  assert.equal(JSON.stringify(stuck.verifier), snapshot);
});

test("pinStore: round trip, malformed data rejected, unreadable counter fails safe", async () => {
  const verifier: PinVerifier = { version: 1, algorithm: "pbkdf2-sha256", iterations: 1500, salt: "ab".repeat(16), hash: "cd".repeat(32) };
  assert.equal(await pinStore.loadVerifier(), null);
  await pinStore.saveVerifier(verifier);
  assert.deepEqual(await pinStore.loadVerifier(), verifier);
  await pinStore.saveAttempts({ failedAttempts: 2, lockedUntil: null });
  assert.deepEqual(await pinStore.loadAttempts(), { failedAttempts: 2, lockedUntil: null });
  for (const bad of ["not json", "{}", JSON.stringify({ ...verifier, algorithm: "sha256" }), JSON.stringify({ ...verifier, hash: "cd".repeat(10) })]) {
    store.set("cadem.pin.verifier.v1", bad);
    await assert.rejects(pinStore.loadVerifier(), /unreadable/);
  }
  store.set("cadem.pin.attempts.v1", "garbage");
  assert.deepEqual(await pinStore.loadAttempts(), { failedAttempts: 5, lockedUntil: null });
  setFailWrites("verifier");
  await assert.rejects(pinStore.saveVerifier(verifier));
  setFailWrites(null);
  store.clear();
});

test("integration: auth service on the real Phase 04 database; PIN never reaches the database", async () => {
  store.clear();
  let ids = 0;
  const svc = createAuthService({ profiles: profileRepository, pins: pinStore, hasher: realHasher, now: () => Date.now(), newId: () => `00000000-0000-4000-8000-00000000000${++ids}` });
  assert.deepEqual(await svc.bootstrap(), { kind: "needs-setup" });
  const result = await svc.setup(good);
  assert.equal(result.ok, true);
  assert.equal((await svc.bootstrap()).kind, "locked");
  assert.deepEqual(await svc.unlock(PIN_OK), { ok: true });
  const edited = await svc.updateProfile(result.ok ? result.profile.id : "", { displayName: "Ayesha K.", role: "Lead" });
  assert.equal(edited.ok && edited.profile.displayName, "Ayesha K.");
  const everything = await withDatabase(async (db) => {
    const tables = await db.getAllAsync<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'");
    const dump: unknown[] = [];
    for (const t of tables) dump.push(await db.getAllAsync(`SELECT * FROM ${t.name}`));
    return JSON.stringify(dump);
  });
  assert.ok(!everything.includes(PIN_OK), "PIN found in the database");
  assert.ok(!everything.includes("pbkdf2"), "PIN verifier found in the database");
  assert.ok(![...store.values()].some((value) => value.includes(PIN_OK)), "PIN found in secure storage");
  assert.equal((await withDatabase((db) => db.getAllAsync("SELECT id FROM users_rescuers"))).length, 1);
});
