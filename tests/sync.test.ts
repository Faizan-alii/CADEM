// Phase 08: device-to-device sync engine. The test database plays device B (the receiver).
// Device A (the sender) is an in-memory snapshot. Nothing here uses a real network or camera.
import assert from "node:assert/strict";
import test from "node:test";

import { getDatabaseStatus, withDatabase } from "../src/data/database";
import { getIncident } from "../src/data/incidentRepository";
import { profileRepository } from "../src/data/profileRepository";
import { SCHEMA_VERSION } from "../src/data/schema";
import {
  applySyncChanges,
  failStaleSyncRuns,
  getOrCreateDeviceId,
  getSyncRun,
  listOpenConflicts,
  readBaselines,
  readLocalRecords,
  startSyncRun,
} from "../src/data/syncRepository";
import { getSupply } from "../src/data/inventoryRepository";
import { getVictim, updateVictim } from "../src/data/victimRepository";
import { planImport, readSnapshot, runImport } from "../src/sync/importer";
import { decideAction, toChangeSet, type IncomingRecord, type SyncPlan } from "../src/sync/plan";
import { canonicalJson, recordHash, validateRecord, type SyncRecordType } from "../src/sync/records";
import { deriveSessionKeys, newSecret, openFrame, sealFrame } from "../src/sync/secureChannel";
import { ReceiverSession, SenderSession, encodeQr, parseQr, type QrSession } from "../src/sync/session";
import { BATCH_SIZE, buildTransfer, checkBatch, validateManifest, type Snapshot } from "../src/sync/transfer";
import { createLoopbackTransport } from "../src/sync/transport";

const T = (n: number) => `2026-05-0${n}T10:00:00.000Z`;
const B_RESCUER = "rescuer-device-b";
const A_RESCUER = "rescuer-device-a";

const rescuerA = { id: A_RESCUER, displayName: "Sender Medic", role: null, createdAt: T(1), updatedAt: T(1) };
const incident = (id: string, over: Record<string, unknown> = {}) => ({
  id, title: `Incident ${id}`, description: null, status: "OPEN", reportedBy: A_RESCUER, createdAt: T(1), updatedAt: T(1), closedAt: null, ...over,
});
const victim = (id: string, over: Record<string, unknown> = {}) => ({
  id, incidentId: null, label: `Victim ${id}`, ageYears: 30, triagePriority: "URGENT", status: "REGISTERED", notes: null, createdBy: A_RESCUER, createdAt: T(1), updatedAt: T(1), ...over,
});
const supply = (id: string, over: Record<string, unknown> = {}) => ({
  id, name: `Supply ${id}`, quantity: 10, unit: "box", minStock: 2, updatedBy: A_RESCUER, updatedAt: T(1), ...over,
});
const snap = (parts: Partial<Record<SyncRecordType, unknown[]>>): Snapshot =>
  ({ RESCUER: [], INCIDENT: [], VICTIM: [], SUPPLY: [], ...parts }) as unknown as Snapshot;

let backups = 0;
const stubBackup = async () => {
  backups += 1;
};
const META = { schemaVersion: SCHEMA_VERSION, senderDeviceId: "sender-device-01", senderName: "Sender", sessionId: "session-0001", exportedAt: T(2) };

// What device B does with a snapshot, without the network: pack it, check every batch, plan, import.
async function syncOnce(snapshot: Snapshot, peer: string, options: { createBackup?: () => Promise<void> } = {}) {
  const built = buildTransfer(snapshot, META);
  const incoming: IncomingRecord[] = [];
  const invalid: unknown[] = [];
  for (const info of built.manifest.batches) {
    const check = checkBatch(info, built.batches.get(info.batchId));
    assert.ok(check.ok);
    if (check.ok) {
      incoming.push(...check.valid);
      invalid.push(...check.invalid);
    }
  }
  const plan = await planImport(incoming, peer);
  const outcome = await runImport(plan, peer, { createBackup: options.createBackup ?? stubBackup });
  return { plan, outcome, invalid };
}
const count = async (table: string) => (await withDatabase((db) => db.getFirstAsync<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`)))!.n;
const waitFor = async (condition: () => boolean, ms = 3000) => {
  const end = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

test("the database is at version 3 and this device gets one stable sync id", async () => {
  const now = new Date().toISOString();
  await profileRepository.create({ id: B_RESCUER, displayName: "Receiver Medic", role: null, createdAt: now, updatedAt: now });
  assert.equal((await getDatabaseStatus()).schemaVersion, SCHEMA_VERSION);
  assert.equal(SCHEMA_VERSION, 3);
  const first = await getOrCreateDeviceId();
  assert.equal(await getOrCreateDeviceId(), first, "the device id never changes");
  assert.ok(first.length >= 8);
});

test("decision rule: every case, no clocks involved", () => {
  const [base, a, b] = ["b".repeat(64), "a".repeat(64), "c".repeat(64)];
  assert.equal(decideAction(a, null, null), "insert");
  assert.equal(decideAction(a, null, base), "insert", "missing locally is inserted even with a baseline");
  assert.equal(decideAction(a, a, null), "unchanged");
  assert.equal(decideAction(a, a, base), "unchanged");
  assert.equal(decideAction(a, b, null), "conflict", "different and never synced: do not guess");
  assert.equal(decideAction(a, base, base), "update", "only the sender changed it");
  assert.equal(decideAction(base, b, base), "keep-local", "only this phone changed it");
  assert.equal(decideAction(a, b, base), "conflict", "both changed it");
});

test("record hashes ignore field order and extra fields; validation rejects bad data", () => {
  const one = incident("inc-hash");
  const reordered = Object.fromEntries(Object.entries(one).reverse());
  assert.equal(recordHash("INCIDENT", one as never), recordHash("INCIDENT", reordered as never));
  assert.notEqual(recordHash("INCIDENT", one as never), recordHash("INCIDENT", { ...one, title: "Other" } as never));
  assert.equal(canonicalJson("INCIDENT", { ...one, junk: "x" } as never), canonicalJson("INCIDENT", one as never));

  const bad: [SyncRecordType, unknown][] = [
    ["INCIDENT", incident("x1", { status: "CLOSED" })], ["INCIDENT", incident("x2", { status: "ACTIVE" })], ["INCIDENT", incident("bad id")],
    ["INCIDENT", incident("x3", { createdAt: "yesterday" })], ["INCIDENT", incident("x4", { title: "  padded " })],
    ["VICTIM", victim("v1", { triagePriority: "DECEASED", status: "IN_CARE" })], ["VICTIM", victim("v2", { ageYears: 121 })],
    ["VICTIM", victim("v3", { notes: "n".repeat(501) })], ["VICTIM", victim("v4", { createdBy: "" })], ["VICTIM", "not an object"],
    ["SUPPLY", supply("s1", { quantity: -1 })], ["SUPPLY", supply("s2", { quantity: 1.5 })], ["SUPPLY", supply("s3", { unit: "" })],
    ["RESCUER", { ...rescuerA, displayName: "" }], ["RESCUER", null],
  ];
  for (const [type, record] of bad) assert.ok(!validateRecord(type, record).ok, `${type} ${JSON.stringify(record).slice(0, 50)}`);
  const clean = validateRecord("SUPPLY", { ...supply("s9"), evil: "DROP TABLE x", updatedBy: null });
  assert.ok(clean.ok && !("evil" in clean.data), "unknown fields are dropped");
});

test("manifest and batches: sizes, integrity, damaged data and invalid records are caught", () => {
  const victims = Array.from({ length: BATCH_SIZE * 2 + 5 }, (_, i) => victim(`bulk-${String(i).padStart(3, "0")}`));
  const built = buildTransfer(snap({ RESCUER: [rescuerA], VICTIM: victims }), META);
  assert.equal(built.manifest.counts.VICTIM, victims.length);
  assert.equal(built.manifest.batches.filter((b) => b.type === "VICTIM").length, 3);
  const checked = validateManifest(JSON.parse(JSON.stringify(built.manifest)), SCHEMA_VERSION);
  assert.ok(checked.ok);

  const manifest = JSON.parse(JSON.stringify(built.manifest));
  const rejected = (change: (m: Record<string, any>) => void, code?: string) => {
    const copy = JSON.parse(JSON.stringify(manifest));
    change(copy);
    const result = validateManifest(copy, SCHEMA_VERSION);
    assert.ok(!result.ok);
    if (code && !result.ok) assert.equal(result.code, code);
  };
  rejected((m) => (m.protocol = 2), "unsupported-protocol");
  rejected((m) => (m.schemaVersion = SCHEMA_VERSION - 1), "unsupported-schema");
  rejected((m) => (m.counts.VICTIM += 1));
  rejected((m) => (m.batches[1].batchId = m.batches[0].batchId));
  rejected((m) => (m.batches[0].sha256 = "xyz"));
  rejected((m) => (m.batches[0].type = "USER"));
  rejected((m) => (m.sessionId = "x"));
  assert.ok(!validateManifest("nope", SCHEMA_VERSION).ok);

  const info = built.manifest.batches.find((b) => b.type === "VICTIM")!;
  const good = built.batches.get(info.batchId)!;
  assert.ok(checkBatch(info, good).ok);
  const damaged = { ...good, records: good.records.map((r, i) => (i === 0 ? { ...(r as object), label: "tampered" } : r)) };
  const damagedResult = checkBatch(info, damaged);
  assert.ok(!damagedResult.ok && damagedResult.code === "integrity");
  assert.ok(!checkBatch(info, { ...good, records: good.records.slice(1) }).ok, "missing record");
  assert.ok(!checkBatch(info, { ...good, batchId: "victim-9" }).ok, "wrong batch");

  // A record that is invalid on its own is reported; the others in the batch still arrive.
  const mixed = buildTransfer(snap({ VICTIM: [victim("m1"), victim("m2", { ageYears: 500 })] }), META);
  const mixedInfo = mixed.manifest.batches[0];
  const mixedResult = checkBatch(mixedInfo, mixed.batches.get(mixedInfo.batchId));
  assert.ok(mixedResult.ok && mixedResult.valid.length === 1 && mixedResult.invalid.length === 1);
});

test("first sync inserts new records, parents first; repeating it changes nothing and duplicates nothing", async () => {
  const peer = "peer-device-aaaa";
  const data = snap({
    RESCUER: [rescuerA],
    INCIDENT: [incident("inc-1")],
    VICTIM: [victim("vic-1", { incidentId: "inc-1" }), victim("vic-2")],
    SUPPLY: [supply("sup-1", { name: "Gauze" })],
  });
  const first = await syncOnce(data, peer);
  assert.ok(first.outcome.ok);
  assert.deepEqual(first.plan.counts, { total: 5, inserted: 5, updated: 0, unchanged: 0, keptLocal: 0, conflicts: 0, failed: 0 });
  assert.equal((await getVictim("vic-1"))?.incidentId, "inc-1");
  assert.equal((await getVictim("vic-1"))?.createdBy, A_RESCUER, "authorship is kept");
  assert.equal((await getSupply("sup-1"))?.name, "Gauze");
  assert.equal(backups > 0, true, "a safety copy was requested before writing");
  const run = first.outcome.ok ? await getSyncRun(first.outcome.runId) : null;
  assert.equal(run?.status, "SYNCED");
  assert.equal(run?.inserted, 5);
  assert.equal((await readBaselines(peer)).size, 5);

  const before = [await count("victims_casualties"), await count("emergency_incidents"), await count("inventory_supplies"), await count("users_rescuers")];
  const second = await syncOnce(data, peer);
  assert.ok(second.outcome.ok);
  assert.deepEqual(second.plan.counts, { total: 5, inserted: 0, updated: 0, unchanged: 5, keptLocal: 0, conflicts: 0, failed: 0 });
  const after = [await count("victims_casualties"), await count("emergency_incidents"), await count("inventory_supplies"), await count("users_rescuers")];
  assert.deepEqual(after, before, "no duplicates");
});

test("only the sender changed a record: it is updated; only this phone changed it: it is kept", async () => {
  const peer = "peer-device-aaaa";
  // A changes vic-1, B changes vic-2 locally
  await updateVictim("vic-2", { notes: "Edited on phone B" });
  const data = snap({
    RESCUER: [rescuerA],
    INCIDENT: [incident("inc-1")],
    VICTIM: [victim("vic-1", { incidentId: "inc-1", triagePriority: "IMMEDIATE", updatedAt: T(3) }), victim("vic-2")],
    SUPPLY: [supply("sup-1", { name: "Gauze" })],
  });
  const result = await syncOnce(data, peer);
  assert.ok(result.outcome.ok);
  assert.equal(result.plan.counts.updated, 1);
  assert.equal(result.plan.counts.keptLocal, 1);
  assert.equal((await getVictim("vic-1"))?.triagePriority, "IMMEDIATE", "sender's change arrived");
  assert.equal((await getVictim("vic-2"))?.notes, "Edited on phone B", "this phone's change was not overwritten");
  assert.equal((await listOpenConflicts()).length, 0);

  // Syncing again: the kept-local record stays kept, everything else is unchanged
  const again = await syncOnce(data, peer);
  assert.equal(again.plan.counts.updated, 0);
  assert.equal(again.plan.counts.keptLocal, 1);
  assert.equal(again.plan.counts.unchanged, 4);
});

test("both phones changed the same record: conflict, local kept, incoming remembered once", async () => {
  const peer = "peer-device-aaaa";
  await updateVictim("vic-1", { notes: "Phone B note" });
  const data = snap({
    RESCUER: [rescuerA], INCIDENT: [incident("inc-1")],
    VICTIM: [victim("vic-1", { incidentId: "inc-1", triagePriority: "IMMEDIATE", notes: "Phone A note", updatedAt: T(4) }), victim("vic-2")],
    SUPPLY: [supply("sup-1", { name: "Gauze" })],
  });
  const result = await syncOnce(data, peer);
  assert.ok(result.outcome.ok);
  assert.equal(result.plan.counts.conflicts, 1);
  assert.equal((await getVictim("vic-1"))?.notes, "Phone B note", "local version preserved");
  const conflicts = await listOpenConflicts();
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].recordId, "vic-1");
  assert.ok(conflicts[0].incomingJson.includes("Phone A note"), "incoming version is kept for review");
  assert.match(conflicts[0].reason, /both phones/);

  await syncOnce(data, peer);
  assert.equal((await listOpenConflicts()).length, 1, "the same conflict is not stored twice");
  assert.equal((await getVictim("vic-1"))?.notes, "Phone B note");
});

test("a record that differs on a never-synced peer is a conflict, not a guess", async () => {
  const result = await syncOnce(
    snap({ RESCUER: [rescuerA], INCIDENT: [incident("inc-1", { title: "A renamed it", updatedAt: T(5) })] }),
    "peer-new-device-1",
  );
  assert.ok(result.outcome.ok);
  assert.equal(result.plan.counts.conflicts, 1);
  assert.notEqual((await getIncident("inc-1"))?.title, "A renamed it");
  assert.equal(result.plan.items.find((i) => i.type === "INCIDENT")?.reason, "different on both phones and never synced before");
});

test("records only this phone has are kept, and missing from the snapshot never means delete", async () => {
  const now = new Date().toISOString();
  await withDatabase((db) =>
    db.runAsync(
      "INSERT INTO victims_casualties (id, incident_id, label, age_years, triage_priority, status, notes, created_by, created_at, updated_at) VALUES ('local-only-1', NULL, 'Only on B', NULL, 'DELAYED', 'REGISTERED', NULL, ?, ?, ?)",
      B_RESCUER, now, now,
    ),
  );
  const local = await count("victims_casualties");
  const result = await syncOnce(snap({ RESCUER: [rescuerA] }), "peer-device-aaaa");
  assert.ok(result.outcome.ok);
  assert.equal(await count("victims_casualties"), local, "nothing was deleted");
  assert.ok(await getVictim("local-only-1"));
  assert.ok(await getVictim("vic-2"), "an earlier synced record is not removed when the sender stops listing it");
  assert.ok(await getSupply("sup-1"));
  assert.equal(result.plan.counts.total, 1);
});

test("orphans are refused: a missing parent record is reported and nothing is written for it", async () => {
  const peer = "peer-device-bbbb";
  const result = await syncOnce(
    snap({
      RESCUER: [rescuerA],
      VICTIM: [victim("orphan-1", { incidentId: "no-such-incident" }), victim("orphan-2", { createdBy: "unknown-rescuer" }), victim("fine-1")],
      INCIDENT: [incident("orphan-inc", { reportedBy: "unknown-rescuer" })],
    }),
    peer,
  );
  assert.ok(result.outcome.ok);
  assert.equal(result.plan.counts.failed, 3);
  assert.equal(result.plan.counts.inserted, 1);
  assert.equal(await getVictim("orphan-1"), null);
  assert.equal(await getVictim("orphan-2"), null);
  assert.equal(await getIncident("orphan-inc"), null);
  assert.ok(await getVictim("fine-1"));
  assert.match(result.plan.items.find((i) => i.id === "orphan-1")!.reason!, /incident/);
});

test("a supply with an existing name and unit under another id is flagged, never merged", async () => {
  const result = await syncOnce(
    snap({ RESCUER: [rescuerA], SUPPLY: [supply("sup-dupe", { name: "gauze", unit: "BOX" }), supply("sup-new-a", { name: "Tape" }), supply("sup-new-b", { name: "TAPE" })] }),
    "peer-device-bbbb",
  );
  assert.ok(result.outcome.ok);
  assert.equal(await getSupply("sup-dupe"), null);
  assert.equal(result.plan.counts.conflicts, 2, "the clash with Gauze and the second Tape");
  assert.equal(result.plan.counts.inserted, 1);
  assert.match(result.plan.items.find((i) => i.id === "sup-dupe")!.reason!, /possible duplicate/);
});

test("text that looks like SQL is stored as plain text and the tables survive", async () => {
  const label = "x'); DROP TABLE victims_casualties; --";
  const result = await syncOnce(snap({ RESCUER: [rescuerA], VICTIM: [victim("sql-1", { label, notes: "'; DELETE FROM emergency_incidents; --" })] }), "peer-device-cccc");
  assert.ok(result.outcome.ok);
  assert.equal((await getVictim("sql-1"))?.label, label);
  assert.ok((await count("emergency_incidents")) > 0);
});

test("a failed safety copy stops the import before anything is written", async () => {
  const before = await count("victims_casualties");
  const result = await syncOnce(snap({ RESCUER: [rescuerA], VICTIM: [victim("never-written")] }), "peer-device-dddd", {
    createBackup: async () => {
      throw new Error("disk full");
    },
  });
  assert.ok(!result.outcome.ok && result.outcome.code === "backup-failed");
  assert.equal(await count("victims_casualties"), before);
  assert.equal(await getVictim("never-written"), null);
  const run = !result.outcome.ok ? await getSyncRun(result.outcome.runId) : null;
  assert.equal(run?.status, "SYNC_FAILED");
  assert.equal(run?.errorCode, "backup-failed");
});

test("a write that fails half way is rolled back completely and marked failed, never synced", async () => {
  const before = [await count("emergency_incidents"), await count("victims_casualties"), await count("sync_baseline")];
  // A hand-made plan whose second record points to an incident that does not exist (the planner would refuse it).
  const goodIncident = validateRecord("INCIDENT", incident("rollback-inc", { reportedBy: B_RESCUER }));
  const badVictim = validateRecord("VICTIM", victim("rollback-vic", { incidentId: "nowhere", createdBy: B_RESCUER }));
  assert.ok(goodIncident.ok && badVictim.ok);
  if (!goodIncident.ok || !badVictim.ok) return;
  const plan: SyncPlan = {
    counts: { total: 2, inserted: 2, updated: 0, unchanged: 0, keptLocal: 0, conflicts: 0, failed: 0 },
    items: [
      { type: "INCIDENT", id: "rollback-inc", action: "insert", reason: null, hash: recordHash("INCIDENT", goodIncident.data), localHash: null, data: goodIncident.data },
      { type: "VICTIM", id: "rollback-vic", action: "insert", reason: null, hash: recordHash("VICTIM", badVictim.data), localHash: null, data: badVictim.data },
    ],
  };
  const outcome = await runImport(plan, "peer-device-eeee", { createBackup: stubBackup });
  assert.ok(!outcome.ok && outcome.code === "write-failed");
  assert.deepEqual([await count("emergency_incidents"), await count("victims_casualties"), await count("sync_baseline")], before, "nothing from the failed import remains");
  assert.equal(await getIncident("rollback-inc"), null);
  const run = !outcome.ok ? await getSyncRun(outcome.runId) : null;
  assert.equal(run?.status, "SYNC_FAILED");
  assert.equal(run?.errorCode, "write-failed");

  // The database refuses a duplicate id directly as well
  await assert.rejects(applySyncChanges("peer-device-eeee", toChangeSet({ ...plan, items: [plan.items[0], plan.items[0]] })));
  assert.equal(await getIncident("rollback-inc"), null, "the duplicate attempt left nothing behind");
});

test("a run left in SYNCING after a crash is marked failed, not successful", async () => {
  const id = await startSyncRun("peer-device-ffff");
  assert.equal((await getSyncRun(id))?.status, "SYNCING");
  assert.ok((await failStaleSyncRuns()) >= 1);
  const run = await getSyncRun(id);
  assert.equal(run?.status, "SYNC_FAILED");
  assert.equal(run?.errorCode, "interrupted");
});

test("encryption: same key on both sides, wrong key, replay, wrong direction and tampering are all refused", () => {
  const secret = newSecret();
  const a = deriveSessionKeys(secret, "session-0001");
  const b = deriveSessionKeys(secret, "session-0001");
  assert.equal(a.verificationCode, b.verificationCode);
  assert.match(a.verificationCode, /^\d{6}$/);
  assert.notEqual(deriveSessionKeys(secret, "session-0002").verificationCode, a.verificationCode);

  const frame = sealFrame(a, "session-0001", "A2B", 0, { t: "hello", secretData: "visible only inside" });
  assert.ok(!frame.includes("hello"), "the frame is not readable text");
  assert.deepEqual(openFrame(b, "session-0001", "A2B", 0, frame), { t: "hello", secretData: "visible only inside" });
  assert.equal(openFrame(deriveSessionKeys(newSecret(), "session-0001"), "session-0001", "A2B", 0, frame), null, "wrong secret");
  assert.equal(openFrame(b, "session-0001", "A2B", 1, frame), null, "replayed at another position");
  assert.equal(openFrame(b, "session-0001", "B2A", 0, frame), null, "wrong direction");
  assert.equal(openFrame(b, "session-0002", "A2B", 0, frame), null, "other session");
  const flipped = frame.slice(0, 30) + (frame[30] === "A" ? "B" : "A") + frame.slice(31);
  assert.equal(openFrame(b, "session-0001", "A2B", 0, flipped), null, "tampered");
  assert.equal(openFrame(b, "session-0001", "A2B", 0, "garbage!!"), null);
  assert.notEqual(sealFrame(a, "session-0001", "A2B", 0, { x: 1 }), sealFrame(a, "session-0001", "A2B", 0, { x: 1 }), "fresh nonce every time");
});

test("QR code content: connection data only; expiry, bad host and bad key are refused", () => {
  const secret = newSecret();
  const base: QrSession = { sessionId: "session-0001", senderDeviceId: "sender-device-01", host: "192.168.1.20", port: 45454, secret, expiresAt: new Date(Date.now() + 60_000).toISOString() };
  const text = encodeQr(base);
  assert.ok(text.length < 400);
  const parsed = parseQr(text);
  assert.ok(parsed.ok && parsed.data.host === "192.168.1.20" && parsed.data.secret.length === 32);
  const variants: [string, (q: Record<string, unknown>) => void][] = [
    ["public host", (q) => (q.host = "8.8.8.8")], ["name host", (q) => (q.host = "example.com")], ["bad port", (q) => (q.port = 80)],
    ["short key", (q) => (q.key = "AAAA")], ["bad version", (q) => (q.v = 2)], ["no session", (q) => delete q.sid],
  ];
  for (const [name, change] of variants) {
    const q = JSON.parse(text);
    change(q);
    assert.ok(!parseQr(JSON.stringify(q)).ok, name);
  }
  const expired = parseQr(text, new Date(Date.now() + 120_000));
  assert.ok(!expired.ok && expired.code === "expired");
  for (const other of ["https://example.com", "", "not json", "{}", '{"cadem":"other"}', "x".repeat(2000)]) assert.ok(!parseQr(other).ok);
  for (const host of ["10.1.2.3", "172.16.0.9", "172.31.255.1", "169.254.1.1"]) {
    assert.ok(parseQr(encodeQr({ ...base, host })).ok, host);
  }
  assert.ok(!parseQr(encodeQr({ ...base, host: "172.32.0.1" })).ok);
});

// ---- Whole sessions over the in-memory wire (the real phone transport needs a development build) ----

const DATA = snap({
  RESCUER: [rescuerA],
  INCIDENT: [incident("sess-inc")],
  VICTIM: [victim("sess-vic-1", { incidentId: "sess-inc", label: "Secret Person Name" }), victim("sess-vic-2")],
  SUPPLY: [supply("sess-sup", { name: "Session saline" })],
});

function makeSender(overrides: Partial<ConstructorParameters<typeof SenderSession>[0]> = {}, snapshot: Snapshot = DATA) {
  const transport = createLoopbackTransport();
  const sender = new SenderSession({
    listener: transport.listener, getSnapshot: async () => snapshot, deviceId: "sender-device-01", deviceName: "Sender phone",
    schemaVersion: SCHEMA_VERSION, requestTimeoutMs: 1500, helloTimeoutMs: 500, ...overrides,
  });
  const makeReceiver = (extra: Partial<ConstructorParameters<typeof ReceiverSession>[0]> = {}) =>
    new ReceiverSession({
      connector: transport.connector, deviceId: "receiver-dev-01", deviceName: "Receiver phone", schemaVersion: SCHEMA_VERSION,
      requestTimeoutMs: 1500, approvalTimeoutMs: 1500, ...extra,
    });
  return { transport, sender, makeReceiver };
}
function qrOf(sender: SenderSession): QrSession {
  const parsed = parseQr(sender.qrText!);
  assert.ok(parsed.ok);
  if (!parsed.ok) throw new Error("qr");
  return parsed.data;
}

test("session: sender shows a QR with no records; receiver scans, sender approves, data arrives, B imports, A is unchanged", async () => {
  const { transport, sender, makeReceiver } = makeSender();
  await sender.start();
  assert.equal(sender.state, "waiting");
  assert.ok(!sender.qrText!.includes("Secret Person Name") && !sender.qrText!.includes("sess-vic"), "no record data in the QR code");
  const qr = qrOf(sender);

  const receiver = makeReceiver();
  const running = receiver.start(qr);
  await waitFor(() => sender.state === "pending-approval");
  assert.equal(sender.receiver?.name, "Receiver phone");
  assert.equal(sender.verificationCode, receiver.verificationCode, "both screens show the same code");
  const sending = sender.approve();
  await running;
  assert.equal(receiver.state, "ready");
  assert.equal(receiver.incoming.length, 5);
  assert.equal(receiver.progress.received, receiver.progress.total);

  const senderBefore = JSON.stringify(DATA);
  const plan = await planImport(receiver.incoming, sender.receiver!.deviceId === "x" ? "" : receiver.sender!.deviceId);
  assert.equal(plan.counts.inserted, 4, "the sender's rescuer is already here from the earlier tests");
  assert.equal(plan.counts.unchanged, 1);
  assert.equal(await getVictim("sess-vic-1"), null, "nothing imported before the person confirms");
  const outcome = await runImport(plan, receiver.sender!.deviceId, { createBackup: stubBackup });
  assert.ok(outcome.ok);
  await receiver.finish({ status: "SYNCED", ...(outcome.ok ? outcome.counts : { inserted: 0, updated: 0, unchanged: 0, keptLocal: 0, conflicts: 0, failed: 0 }) });
  await sending;
  assert.equal(sender.state, "done");
  assert.equal(sender.result?.inserted, 4);
  assert.equal(sender.qrText, null, "the credential is gone");
  assert.equal(JSON.stringify(DATA), senderBefore, "the sender's data was not touched");
  assert.equal((await getVictim("sess-vic-1"))?.label, "Secret Person Name");
  await assert.rejects(transport.connector.connect("127.0.0.1", 45454), "the temporary service is closed");
});

test("session: someone without the secret is dropped, a second receiver is turned away, the right one still works", async () => {
  const { sender, makeReceiver } = makeSender();
  await sender.start();
  const qr = qrOf(sender);
  const stranger = makeReceiver({ approvalTimeoutMs: 400 });
  await stranger.start({ ...qr, secret: newSecret() });
  assert.equal(stranger.state, "failed");
  assert.equal(sender.state, "waiting", "the stranger did not end the session");

  const real = makeReceiver();
  const running = real.start(qr);
  await waitFor(() => sender.state === "pending-approval");
  const late = makeReceiver({ deviceId: "late-device-02", approvalTimeoutMs: 400 });
  await late.start(qr);
  assert.equal(late.state, "failed", "the one-time secret is used up");
  assert.equal(sender.receiver?.deviceId, "receiver-dev-01");
  await sender.deny();
  await running;
  assert.equal(real.state, "denied");
  assert.equal(sender.state, "denied");
});

test("session: a stranger is dropped at once so the real receiver is not blocked; a transfer that does not match the scanned code is refused", async () => {
  const { sender, makeReceiver } = makeSender(); // hello timeout is 500 ms
  await sender.start();
  const qr = qrOf(sender);
  void makeReceiver({ approvalTimeoutMs: 800 }).start({ ...qr, secret: newSecret() });
  await new Promise((resolve) => setTimeout(resolve, 30));
  const real = makeReceiver();
  const running = real.start(qr);
  const started = Date.now();
  await waitFor(() => sender.state === "pending-approval", 400);
  assert.ok(Date.now() - started < 400, "joined without waiting for the stranger's timeout");
  void sender.approve();
  await running;
  assert.equal(real.state, "ready");
  await real.cancel();

  // The code says one sender, the transfer comes from another: refused, nothing kept.
  const other = makeSender();
  await other.sender.start();
  const wrong = other.makeReceiver();
  const run2 = wrong.start({ ...qrOf(other.sender), senderDeviceId: "someone-else-99" });
  await waitFor(() => other.sender.state === "pending-approval");
  void other.sender.approve();
  await run2;
  assert.equal(wrong.state, "failed");
  assert.equal(wrong.errorCode, "wrong-sender");
  assert.equal(wrong.incoming.length, 0);
});

test("session: an expired session closes itself and refuses connections; an expired QR is refused by the scanner", async () => {
  const { transport, sender } = makeSender({ ttlMs: 60 });
  await sender.start();
  const qr = qrOf(sender);
  await waitFor(() => sender.state === "expired");
  assert.equal(sender.qrText, null);
  await assert.rejects(transport.connector.connect(qr.host, qr.port));
  assert.ok(!parseQr(encodeQr(qr), new Date(Date.now() + 10_000)).ok);
});

test("session: cancelling by the sender or the receiver ends the other side and never looks successful", async () => {
  const one = makeSender();
  await one.sender.start();
  const receiver = one.makeReceiver();
  const running = receiver.start(qrOf(one.sender));
  await waitFor(() => one.sender.state === "pending-approval");
  void one.sender.approve();
  await waitFor(() => receiver.state === "receiving" || receiver.state === "ready");
  await one.sender.cancel();
  await running;
  assert.equal(one.sender.state, "cancelled");
  assert.notEqual(receiver.state, "denied");
  assert.ok(receiver.state === "failed" || receiver.state === "ready");

  const two = makeSender();
  await two.sender.start();
  const r2 = two.makeReceiver();
  const run2 = r2.start(qrOf(two.sender));
  await waitFor(() => two.sender.state === "pending-approval");
  void two.sender.approve();
  await run2;
  await r2.cancel();
  await waitFor(() => two.sender.state === "cancelled");
  assert.notEqual(two.sender.result?.status, "SYNCED");
});

test("session: a damaged batch is asked for again; a batch that stays damaged ends the transfer with nothing imported", async () => {
  const flaky = makeSender({
    transformBatch: (batch, attempt) => (attempt === 1 && batch.type === "VICTIM" ? { ...batch, records: batch.records.map((r) => ({ ...(r as object), label: "damaged" })) } : batch),
  });
  await flaky.sender.start();
  const receiver = flaky.makeReceiver();
  const running = receiver.start(qrOf(flaky.sender));
  await waitFor(() => flaky.sender.state === "pending-approval");
  void flaky.sender.approve();
  await running;
  assert.equal(receiver.state, "ready", "the retry repaired it");
  assert.ok(receiver.incoming.every((r) => !(r.type === "VICTIM" && r.data.label === "damaged")));
  await receiver.cancel();

  const broken = makeSender({
    transformBatch: (batch) => (batch.type === "VICTIM" ? { ...batch, records: batch.records.map((r) => ({ ...(r as object), label: "damaged" })) } : batch),
  });
  await broken.sender.start();
  const r2 = broken.makeReceiver();
  const run2 = r2.start(qrOf(broken.sender));
  await waitFor(() => broken.sender.state === "pending-approval");
  const before = await count("victims_casualties");
  void broken.sender.approve();
  await run2;
  assert.equal(r2.state, "failed");
  assert.equal(r2.errorCode, "integrity");
  assert.equal(await count("victims_casualties"), before, "nothing imported");
});

test("session: a lost connection and a different database version both end the transfer cleanly", async () => {
  const lost = makeSender({
    transformBatch: () => {
      throw new Error("sender stops");
    },
  });
  await lost.sender.start();
  const receiver = lost.makeReceiver();
  const running = receiver.start(qrOf(lost.sender));
  await waitFor(() => lost.sender.state === "pending-approval");
  void lost.sender.approve();
  await running;
  assert.equal(receiver.state, "failed");
  assert.ok(["interrupted", "unreachable"].includes(receiver.errorCode ?? ""));

  const old = makeSender({ schemaVersion: SCHEMA_VERSION - 1 });
  await old.sender.start();
  const r2 = old.makeReceiver();
  const run2 = r2.start(qrOf(old.sender));
  await waitFor(() => old.sender.state === "pending-approval");
  void old.sender.approve();
  await run2;
  assert.equal(r2.state, "failed");
  assert.equal(r2.errorCode, "unsupported-schema");
  assert.equal(r2.incoming.length, 0);

  const unreachable = makeSender();
  const r3 = unreachable.makeReceiver();
  await r3.start({ sessionId: "session-0001", senderDeviceId: "sender-device-01", host: "127.0.0.1", port: 45454, secret: newSecret(), expiresAt: new Date(Date.now() + 1000).toISOString() });
  assert.equal(r3.state, "failed");
  assert.equal(r3.errorCode, "unreachable");
});

test("the local snapshot reads real records and leaves the database alone", async () => {
  const before = [await count("users_rescuers"), await count("victims_casualties")];
  const snapshot = await readSnapshot();
  assert.ok(snapshot.VICTIM.length >= 1 && snapshot.RESCUER.length >= 1);
  assert.deepEqual(await readLocalRecords("RESCUER"), snapshot.RESCUER);
  assert.deepEqual([await count("users_rescuers"), await count("victims_casualties")], before);
});
