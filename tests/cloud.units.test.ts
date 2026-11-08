// Phase 15: the pieces of cloud sync that need no database or network: key safety, session storage, when sync may run
// (Wi-Fi only), retry timing, saved choices.
import assert from "node:assert/strict";
import test from "node:test";

import { parseCloudConfig } from "../src/cloud/config";
import { blockerFor, cloudStatus, type EligibilityInput, type StatusInput } from "../src/cloud/eligibility";
import { parsePrefs, DEFAULT_PREFS } from "../src/cloud/prefs";
import { backoffDelay, runWithRetry } from "../src/cloud/retry";
import type { CloudSyncOutcome } from "../src/cloud/engine";
import { createChunkedStorage, type SecureKeyValue } from "../src/cloud/storage";

const b64url = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
const jwt = (role: string) => `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({ role, iss: "supabase" })}.signature`;
const URL = "https://abcdefghij.supabase.co";

test("config: a publishable key and a https project address are accepted", () => {
  const ok = parseCloudConfig(URL, "sb_publishable_abcDEF1234567890xyz");
  assert.equal(ok.ok, true);
  assert.equal(parseCloudConfig(URL + "/", jwt("anon")).ok, true);
  if (ok.ok) assert.equal(ok.config.url, URL);
});

test("config: a secret or service-role key is refused, so it can never ship inside the app", () => {
  assert.deepEqual(parseCloudConfig(URL, "sb_secret_abcdefghijklmnop"), { ok: false, reason: "secret-key" });
  assert.deepEqual(parseCloudConfig(URL, jwt("service_role")), { ok: false, reason: "secret-key" });
  assert.deepEqual(parseCloudConfig(URL, jwt("authenticated")), { ok: false, reason: "invalid-key" });
  assert.deepEqual(parseCloudConfig(URL, "not-a-key"), { ok: false, reason: "invalid-key" });
});

test("config: missing, placeholder and unsafe addresses are refused", () => {
  assert.deepEqual(parseCloudConfig(undefined, undefined), { ok: false, reason: "missing" });
  assert.deepEqual(parseCloudConfig("", ""), { ok: false, reason: "missing" });
  assert.deepEqual(parseCloudConfig("YOUR_SUPABASE_PROJECT_URL", "YOUR_SUPABASE_PUBLISHABLE_KEY"), { ok: false, reason: "missing" });
  for (const bad of ["http://abcdefghij.supabase.co", "https://user:pw@abcdefghij.supabase.co", "https://abcdefghij.supabase.co/rest/v1", "ftp://x.co", "https://localhost", "javascript:alert(1)"]) {
    assert.deepEqual(parseCloudConfig(bad, "sb_publishable_abcDEF1234567890xyz"), { ok: false, reason: "invalid-url" }, bad);
  }
});

function fakeStore(): SecureKeyValue & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    async getItemAsync(key) {
      return data.get(key) ?? null;
    },
    async setItemAsync(key, value) {
      assert.ok(value.length <= 2048, "the secure store only takes about 2 KB per value");
      assert.match(key, /^[A-Za-z0-9._-]+$/, "secure store key characters");
      data.set(key, value);
    },
    async deleteItemAsync(key) {
      data.delete(key);
    },
  };
}

test("session storage: a large session is split, read back whole, replaced and removed completely", async () => {
  const store = fakeStore();
  const storage = createChunkedStorage(store);
  const session = JSON.stringify({ access_token: "a".repeat(5000), refresh_token: "r".repeat(300) });
  await storage.setItem("sb-abc-auth-token", session);
  assert.equal(await storage.getItem("sb-abc-auth-token"), session);
  assert.ok(store.data.size > 3, "it was split into several pieces");
  await storage.setItem("sb-abc-auth-token", "short");
  assert.equal(await storage.getItem("sb-abc-auth-token"), "short");
  assert.equal(store.data.size, 2, "old pieces did not stay behind"); // one piece + the count
  await storage.removeItem("sb-abc-auth-token");
  assert.equal(await storage.getItem("sb-abc-auth-token"), null);
  assert.equal(store.data.size, 0, "nothing of the session is left");
});

test("session storage: a missing piece or a damaged count means no session, never a half session", async () => {
  const store = fakeStore();
  const storage = createChunkedStorage(store);
  await storage.setItem("k", "x".repeat(4000));
  const piece = [...store.data.keys()].find((k) => k.endsWith(".1"))!;
  store.data.delete(piece);
  assert.equal(await storage.getItem("k"), null);
  store.data.set([...store.data.keys()].find((k) => k.endsWith(".count"))!, "banana");
  assert.equal(await storage.getItem("k"), null);
  assert.equal(await storage.getItem("never-saved"), null);
});

const base: EligibilityInput = { configured: true, enabled: true, linked: true, signedInUserId: "u1", linkedUserId: "u1", network: { kind: "wifi", internet: true }, wifiOnly: true };
const status = (extra: Partial<StatusInput> = {}): StatusInput => ({ ...base, syncing: false, openConflicts: 0, pending: 0, lastRunFailed: false, everSynced: true, ...extra });

test("eligibility: sync runs only with a working internet path and the Wi-Fi rule satisfied", () => {
  assert.equal(blockerFor(base), null, "Wi-Fi with internet, Wi-Fi only on");
  assert.equal(blockerFor({ ...base, network: { kind: "wifi", internet: false } }), "waiting-internet", "Wi-Fi WITHOUT internet must not sync");
  assert.equal(blockerFor({ ...base, network: { kind: "wifi", internet: null } }), "waiting-internet", "not measured yet is not 'online'");
  assert.equal(blockerFor({ ...base, network: { kind: "cellular", internet: true } }), "waiting-wifi", "mobile data is not used when Wi-Fi only is on");
  assert.equal(blockerFor({ ...base, network: { kind: "cellular", internet: true }, wifiOnly: false }), null, "mobile data is allowed when Wi-Fi only is off");
  assert.equal(blockerFor({ ...base, network: { kind: "cellular", internet: false }, wifiOnly: false }), "waiting-internet");
  assert.equal(blockerFor({ ...base, network: { kind: "none", internet: false } }), "waiting-internet");
  assert.equal(blockerFor({ ...base, network: { kind: "none", internet: false }, wifiOnly: false }), "waiting-internet");
  assert.equal(blockerFor({ ...base, network: { kind: "other", internet: true } }), "waiting-wifi", "an unknown connection type is not assumed to be free");
  assert.equal(blockerFor({ ...base, network: { kind: "other", internet: true }, wifiOnly: false }), null);
});

test("eligibility: account and setup problems stop sync before the network is even considered", () => {
  assert.equal(blockerFor({ ...base, configured: false }), "not-configured");
  assert.equal(blockerFor({ ...base, enabled: false }), "disabled");
  assert.equal(blockerFor({ ...base, signedInUserId: null }), "auth-required");
  assert.equal(blockerFor({ ...base, signedInUserId: "someone-else" }), "account-mismatch");
  assert.equal(blockerFor({ ...base, linked: false, linkedUserId: null }), "not-linked");
  // signed-out with a link is "authentication required", not a mismatch, and pending changes are untouched by this function
  assert.equal(blockerFor({ ...base, signedInUserId: null, linked: true }), "auth-required");
});

test("status: each state is named from what is really true, and a local-only change never shows as cloud-synced", () => {
  assert.equal(cloudStatus(status()), "synced");
  assert.equal(cloudStatus(status({ pending: 3 })), "pending");
  assert.equal(cloudStatus(status({ everSynced: false })), "pending", "never synced is not 'Synced'");
  assert.equal(cloudStatus(status({ syncing: true })), "syncing");
  assert.equal(cloudStatus(status({ openConflicts: 2 })), "needs-review");
  assert.equal(cloudStatus(status({ lastRunFailed: true })), "failed");
  assert.equal(cloudStatus(status({ enabled: false })), "disabled");
  assert.equal(cloudStatus(status({ network: { kind: "wifi", internet: false }, pending: 4 })), "waiting-internet");
  assert.equal(cloudStatus(status({ network: { kind: "cellular", internet: true }, pending: 4 })), "waiting-wifi");
  assert.equal(cloudStatus(status({ signedInUserId: null, pending: 4 })), "auth-required");
});

const outcome = (status: CloudSyncOutcome["status"], errorCode: string | null = null): CloudSyncOutcome => ({
  status, uploaded: 0, downloaded: { inserted: 0, updated: 0, unchanged: 0 }, conflicts: 0, failed: 0, auditUploaded: 0, auditDownloaded: 0, errorCode, message: null,
});

test("retry: backoff grows, is capped and is random below the cap", () => {
  assert.equal(backoffDelay(0, () => 0.999), 999);
  assert.equal(backoffDelay(3, () => 0.5), 4000);
  assert.ok(backoffDelay(20, () => 0.999) <= 30000);
  assert.equal(backoffDelay(5, () => 0), 0);
  const samples = new Set(Array.from({ length: 30 }, () => backoffDelay(4)));
  assert.ok(samples.size > 5, "jitter: not every phone waits the same time");
});

test("retry: connection and server failures are retried a limited number of times; sign-in and other problems are not", async () => {
  const waited: number[] = [];
  const sleep = async (ms: number) => void waited.push(ms);
  let calls = 0;
  const flaky = await runWithRetry(async () => (++calls < 3 ? outcome("failed", "network") : outcome("synced")), { sleep, random: () => 0.5 });
  assert.equal(flaky.status, "synced");
  assert.equal(calls, 3);
  assert.deepEqual(waited, [500, 1000]);

  calls = 0;
  const always = await runWithRetry(async () => (calls++, outcome("failed", "server")), { sleep, maxAttempts: 3 });
  assert.equal(always.status, "failed");
  assert.equal(calls, 3, "stops after the limit");

  for (const code of ["auth", "forbidden", "invalid", "partial", "backup-failed", "cancelled", "not-linked"]) {
    calls = 0;
    await runWithRetry(async () => (calls++, outcome("failed", code)), { sleep });
    assert.equal(calls, 1, `${code} is not retried automatically`);
  }
  calls = 0;
  await runWithRetry(async () => (calls++, outcome("needs-review")), { sleep });
  assert.equal(calls, 1);
  calls = 0;
  await runWithRetry(async () => (calls++, outcome("failed", "network")), { sleep, shouldStop: () => true });
  assert.equal(calls, 1, "a cancelled run is not retried");
});

test("saved choices: safe defaults (cloud off, Wi-Fi only on) and damaged data falls back to them", () => {
  assert.deepEqual(DEFAULT_PREFS, { enabled: false, wifiOnly: true });
  assert.deepEqual(parsePrefs(null), DEFAULT_PREFS);
  assert.deepEqual(parsePrefs("garbage"), DEFAULT_PREFS);
  assert.deepEqual(parsePrefs(JSON.stringify({ enabled: true, wifiOnly: false })), { enabled: true, wifiOnly: false });
  assert.deepEqual(parsePrefs(JSON.stringify({ enabled: "yes", wifiOnly: "no" })), { enabled: false, wifiOnly: true });
  assert.deepEqual(parsePrefs(JSON.stringify({ enabled: true })), { enabled: true, wifiOnly: true });
});

import { mapRpcError } from "../src/cloud/supabaseApi";

test("cloud errors are sorted into the few kinds the app acts on, with fixed safe text", () => {
  assert.equal(mapRpcError({ message: "JWT expired", code: "PGRST301", status: 401 }).kind, "auth");
  assert.equal(mapRpcError({ message: "x", code: "28000" }).kind, "auth");
  assert.equal(mapRpcError({ message: "no access to this workspace", code: "42501", status: 403 }).kind, "forbidden");
  assert.equal(mapRpcError({ message: "slow down", status: 429 }).kind, "rate-limit");
  assert.equal(mapRpcError({ message: "boom", status: 503 }).kind, "server");
  assert.equal(mapRpcError({ message: "invalid change list", code: "22023", status: 400 }).kind, "invalid");
  assert.equal(mapRpcError({ message: "TypeError: Network request failed", status: 0 }).kind, "network");
  const secretish = mapRpcError({ message: "row for victim Jane Doe violates something", code: "23514", status: 400 });
  assert.equal(secretish.message.includes("Jane"), false, "the server's own text (which could echo data) is never kept");
});
