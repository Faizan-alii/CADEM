// Phase 08 fix: two-way sync between TWO separate phones. Each "phone" is its own bundled copy of the data and sync
// layer with its own in-memory SQLite database (tests/device/entry.ts, bundled twice by tests/run.mjs), so these tests
// run real sessions between two independent databases over the in-memory wire or over real TCP sockets on 127.0.0.1.
// They are NOT a test of two Android devices.
import assert from "node:assert/strict";
import net from "node:net";
import test from "node:test";

import { SCHEMA_VERSION } from "../src/data/schema";
import { recordHash } from "../src/sync/records";
import { newSecret } from "../src/sync/secureChannel";
import type { SyncDeps, SyncResult, SyncSession } from "../src/sync/session";
import { createTcpTransport, type TcpModule } from "../src/sync/tcpTransport";
import { createLoopbackTransport, type Transport } from "../src/sync/transport";

type Phone = typeof import("./device/entry");
const A: Phone = require(process.env.DEVICE_A ?? "");
const B: Phone = require(process.env.DEVICE_B ?? "");
const MEDIC_A = "rescuer-medic-a-01";
const MEDIC_B = "rescuer-medic-b-01";

type Side = { phone: Phone; id: string; name: string };
let a!: Side;
let b!: Side;

const FINAL = ["done", "failed", "cancelled", "expired", "denied"];
const waitFor = async (condition: () => boolean, ms = 5000) => {
  const end = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};
const ZERO = { inserted: 0, updated: 0, unchanged: 0, keptLocal: 0, conflicts: 0, failed: 0 };

function makeSession(side: Side, role: "host" | "guest", transport: Transport, extra: Partial<SyncDeps> = {}): SyncSession {
  return new side.phone.SyncSession({
    role,
    listener: role === "host" ? transport.listener : undefined,
    connector: role === "guest" ? transport.connector : undefined,
    deviceId: side.id,
    deviceName: side.name,
    schemaVersion: SCHEMA_VERSION,
    getSnapshot: side.phone.readSnapshot,
    getBases: (peer) => side.phone.readBaselines(peer),
    requestTimeoutMs: 3000,
    reviewTimeoutMs: 3000,
    helloTimeoutMs: 1000,
    approvalTimeoutMs: 3000,
    ...extra,
  });
}

// What a phone's person does after the preview: plan, press Import, report to the other phone.
async function confirm(side: Side, session: SyncSession, createBackup: () => Promise<void> = async () => undefined) {
  await waitFor(() => session.state === "ready");
  const peerId = session.peer!.deviceId;
  const plan = await side.phone.planImport(session.incoming, peerId, session.incomingBases);
  session.beginImport();
  const outcome = await side.phone.runImport(plan, peerId, { createBackup });
  const result: SyncResult = outcome.ok ? { status: "SYNCED", ...outcome.counts } : { status: "SYNC_FAILED", ...ZERO };
  await session.reportResult(result);
  return { plan, outcome };
}

// One complete two-way session: `host` shows the QR code, `guest` scans it, the host approves, both import.
async function runSync(
  host: Side,
  guest: Side,
  options: { transport?: Transport; hostExtra?: Partial<SyncDeps>; guestExtra?: Partial<SyncDeps>; guestBackup?: () => Promise<void> } = {},
) {
  const transport = options.transport ?? createLoopbackTransport();
  const hs = makeSession(host, "host", transport, options.hostExtra);
  const gs = makeSession(guest, "guest", transport, options.guestExtra);
  await hs.start();
  const qr = host.phone.parseQr(hs.qrText!);
  assert.ok(qr.ok, "the QR code is readable");
  if (!qr.ok) throw new Error("qr");
  const guestRun = gs.start(qr.data);
  await waitFor(() => hs.state === "pending-approval");
  const hostRun = hs.approve();
  const [h, g] = await Promise.all([confirm(host, hs), confirm(guest, gs, options.guestBackup)]);
  await Promise.all([hostRun, guestRun]);
  return { hs, gs, host: h, guest: g };
}

const victimsOf = async (side: Side) => side.phone.listVictims({ limit: 500 });
const countRows = async (side: Side, sql: string) =>
  (await side.phone.withDatabase((db) => db.getFirstAsync<{ n: number }>(sql)))!.n;
const openConflicts = async (side: Side, recordId: string) => (await side.phone.listOpenConflicts()).filter((c) => c.recordId === recordId);

test("setup: two phones with their own databases, own rescuers and own sync ids", async () => {
  const now = new Date().toISOString();
  await A.profileRepository.create({ id: MEDIC_A, displayName: "Medic A", role: null, createdAt: now, updatedAt: now });
  await B.profileRepository.create({ id: MEDIC_B, displayName: "Medic B", role: null, createdAt: now, updatedAt: now });
  a = { phone: A, id: await A.getOrCreateDeviceId(), name: "Medic A" };
  b = { phone: B, id: await B.getOrCreateDeviceId(), name: "Medic B" };
  assert.notEqual(a.id, b.id);
  assert.deepEqual(await victimsOf(a), []);
  assert.deepEqual(await victimsOf(b), []);
});

test("ACCEPTANCE V-101: A creates it and syncs to B; B changes Red to Yellow; syncing back updates the SAME record on A", async () => {
  const incident = await A.createIncident({ title: "Flood at the bridge", reportedBy: MEDIC_A });
  const v101 = await A.createVictim({
    label: "V-101", ageYears: 41, notes: "Leg injury", triagePriority: "IMMEDIATE", incidentId: incident.id, createdBy: MEDIC_A,
  });

  // 1. A synchronizes with B: B now holds the same victim with the same stable UUID.
  const first = await runSync(a, b);
  assert.equal(first.hs.state, "done");
  assert.equal(first.gs.state, "done");
  const onB = await B.getVictim(v101.id);
  assert.ok(onB, "B has V-101");
  assert.equal(onB?.id, v101.id, "same UUID");
  assert.equal(onB?.triagePriority, "IMMEDIATE");
  assert.equal(onB?.incidentId, incident.id);
  assert.equal((await victimsOf(b)).length, 1);

  // 2. B changes the triage from Red (IMMEDIATE) to Yellow (DELAYED). It is a local change.
  await new Promise((resolve) => setTimeout(resolve, 5));
  await B.updateVictim(v101.id, { triagePriority: "DELAYED" });

  // 3. B synchronizes with A (B shows the QR code this time).
  const second = await runSync(b, a);
  assert.equal(second.hs.state, "done");
  assert.equal(second.gs.state, "done");
  const guestPlan = second.guest.plan; // A's plan
  const hostPlan = second.host.plan; // B's plan
  const v101Plan = guestPlan.items.find((i) => i.id === v101.id)!;
  assert.equal(v101Plan.action, "update", "A recognises that V-101 exists and takes B's change");
  assert.equal(hostPlan.items.find((i) => i.id === v101.id)!.action, "keep-local", "B keeps its own newer change");
  assert.equal(guestPlan.counts.conflicts, 0);

  // 4. A shows Yellow, still ONE victim, nothing else lost.
  const onA = await A.getVictim(v101.id);
  assert.equal(onA?.triagePriority, "DELAYED", "A displays Yellow after the sync");
  assert.equal((await victimsOf(a)).filter((v) => v.label === "V-101").length, 1, "no second V-101 on A");
  assert.equal((await victimsOf(a)).length, 1);
  assert.equal(onA?.incidentId, incident.id, "incident link intact");
  assert.equal(onA?.label, "V-101");
  assert.equal(onA?.ageYears, 41);
  assert.equal(onA?.notes, "Leg injury");
  assert.equal(onA?.createdBy, MEDIC_A);
  assert.equal(onA?.createdAt, v101.createdAt);
  assert.equal((await A.listIncidents()).length, 1);
  assert.equal((await B.getVictim(v101.id))?.triagePriority, "DELAYED");
  assert.equal((await A.listOpenConflicts()).length + (await B.listOpenConflicts()).length, 0);

  // 5. The other direction: A changes something, B receives it.
  await new Promise((resolve) => setTimeout(resolve, 5));
  await A.updateVictim(v101.id, { notes: "Leg injury, splinted" });
  const third = await runSync(a, b);
  assert.equal(third.guest.plan.items.find((i) => i.id === v101.id)!.action, "update");
  assert.equal((await B.getVictim(v101.id))?.notes, "Leg injury, splinted");
  assert.equal((await B.getVictim(v101.id))?.triagePriority, "DELAYED", "B's earlier triage change is still there");
  assert.equal((await victimsOf(b)).length, 1);
});

test("repeating the same sync creates no duplicates and does not touch unchanged records", async () => {
  const before = [...(await victimsOf(a)), ...(await victimsOf(b))].map((v) => `${v.id}@${v.updatedAt}`);
  const again = await runSync(b, a);
  for (const plan of [again.host.plan, again.guest.plan]) {
    assert.equal(plan.counts.inserted, 0);
    assert.equal(plan.counts.updated, 0);
    assert.equal(plan.counts.conflicts, 0);
    assert.equal(plan.counts.keptLocal, 0);
    assert.equal(plan.counts.unchanged, plan.counts.total, "everything is skipped as unchanged");
  }
  assert.deepEqual([...(await victimsOf(a)), ...(await victimsOf(b))].map((v) => `${v.id}@${v.updatedAt}`), before, "no record was modified");
  assert.equal((await victimsOf(a)).length, 1);
  assert.equal((await victimsOf(b)).length, 1);
});

test("records that exist on only one phone are kept and also reach the other phone; nothing is deleted", async () => {
  const onlyA = await A.createVictim({ label: "Only A", triagePriority: "URGENT", createdBy: MEDIC_A });
  const onlyB = await B.createVictim({ label: "Only B", triagePriority: "DELAYED", createdBy: MEDIC_B });
  const supplyA = await A.createSupply({ name: "Gauze", unit: "box", quantity: 9, minStock: 2, updatedBy: MEDIC_A });
  const beforeA = await A.getVictim(onlyA.id);
  const beforeB = await B.getVictim(onlyB.id);
  const result = await runSync(a, b);
  assert.equal(result.hs.state, "done");
  assert.deepEqual(await A.getVictim(onlyA.id), beforeA, "A's own record is unchanged");
  assert.deepEqual(await B.getVictim(onlyB.id), beforeB, "B's own record is unchanged");
  assert.ok(await A.getVictim(onlyB.id), "B's record reached A");
  assert.ok(await B.getVictim(onlyA.id), "A's record reached B");
  assert.equal((await B.getSupply(supplyA.id))?.name, "Gauze");
  assert.equal((await victimsOf(a)).length, (await victimsOf(b)).length);
  assert.equal((await victimsOf(a)).length, 3, "V-101, Only A, Only B on each phone, no duplicates");

  // a record missing from the other phone's transfer is never an instruction to delete it
  const solo = await A.createVictim({ label: "Solo", triagePriority: "DELAYED", createdBy: MEDIC_A });
  const again = await runSync(b, a); // A has Solo, B does not: B's transfer lacks it
  assert.equal(again.hs.state, "done");
  assert.ok(await A.getVictim(solo.id), "A still has Solo although B's transfer did not list it");
});

test("changing the same victim on both phones is a conflict: both versions are kept, nothing is overwritten", async () => {
  const x = await A.createVictim({ label: "Conflict X", triagePriority: "IMMEDIATE", notes: "start", createdBy: MEDIC_A });
  await runSync(a, b);
  assert.equal((await B.getVictim(x.id))?.triagePriority, "IMMEDIATE");

  await A.updateVictim(x.id, { triagePriority: "URGENT" });
  await B.updateVictim(x.id, { triagePriority: "DELAYED" });
  const clash = await runSync(a, b);
  assert.equal(clash.hs.state, "done");
  assert.equal(clash.host.plan.items.find((i) => i.id === x.id)!.action, "conflict");
  assert.equal(clash.guest.plan.items.find((i) => i.id === x.id)!.action, "conflict");
  assert.equal((await A.getVictim(x.id))?.triagePriority, "URGENT", "A keeps its own value, no timestamp decides");
  assert.equal((await B.getVictim(x.id))?.triagePriority, "DELAYED", "B keeps its own value");
  const onA = await openConflicts(a, x.id);
  const onB = await openConflicts(b, x.id);
  assert.equal(onA.length, 1);
  assert.equal(onB.length, 1);
  assert.ok(onA[0].incomingJson.includes("DELAYED"), "A kept B's version for review");
  assert.ok(onB[0].incomingJson.includes("URGENT"), "B kept A's version for review");

  // syncing again changes nothing and does not pile up conflicts
  await runSync(b, a);
  assert.equal((await openConflicts(a, x.id)).length, 1);
  assert.equal((await openConflicts(b, x.id)).length, 1);
  assert.equal((await A.getVictim(x.id))?.triagePriority, "URGENT");
  assert.equal((await B.getVictim(x.id))?.triagePriority, "DELAYED");

  // resolution: A takes B's version, B keeps its own
  assert.deepEqual(await A.resolveConflict(onA[0].id, "theirs"), { ok: true });
  assert.deepEqual(await B.resolveConflict(onB[0].id, "mine"), { ok: true });
  assert.equal((await A.getVictim(x.id))?.triagePriority, "DELAYED");
  assert.equal((await openConflicts(a, x.id)).length + (await openConflicts(b, x.id)).length, 0);
  const settled = await runSync(a, b);
  assert.equal(settled.host.plan.counts.conflicts + settled.guest.plan.counts.conflicts, 0, "no new conflict after the resolution");
  assert.equal((await A.getVictim(x.id))?.triagePriority, "DELAYED");
  assert.equal((await B.getVictim(x.id))?.triagePriority, "DELAYED");
});

test("'keep mine' on one phone makes the other phone take that version at the next sync, without a new conflict", async () => {
  const y = await A.createVictim({ label: "Conflict Y", triagePriority: "IMMEDIATE", createdBy: MEDIC_A });
  await runSync(a, b);
  await A.updateVictim(y.id, { triagePriority: "URGENT" });
  await B.updateVictim(y.id, { triagePriority: "DELAYED" });
  await runSync(a, b);
  const onA = await openConflicts(a, y.id);
  assert.equal(onA.length, 1);
  assert.deepEqual(await A.resolveConflict(onA[0].id, "mine"), { ok: true });
  const next = await runSync(b, a);
  assert.equal(next.host.plan.counts.conflicts + next.guest.plan.counts.conflicts, 0);
  assert.equal((await B.getVictim(y.id))?.triagePriority, "URGENT", "B took A's chosen version");
  assert.equal((await A.getVictim(y.id))?.triagePriority, "URGENT");
  assert.equal((await openConflicts(b, y.id)).length, 0, "B's conflict ended by itself");
  assert.equal((await A.resolveConflict(onA[0].id, "mine")).ok, false, "resolving the same conflict twice is refused");
});

test("an update changes only what changed: incident link, rescuer, age, notes and every other victim stay intact", async () => {
  const incident = await A.createIncident({ title: "Fields incident", description: "kept", reportedBy: MEDIC_A });
  const v = await A.createVictim({ label: "Fields V", ageYears: 7, notes: "n1", triagePriority: "DELAYED", incidentId: incident.id, createdBy: MEDIC_A });
  await runSync(a, b);
  await B.updateVictim(v.id, { triagePriority: "IMMEDIATE" });
  const others = (await victimsOf(a)).filter((x) => x.id !== v.id);
  const incidentsBefore = (await A.listIncidents()).length;
  const rescuersBefore = await countRows(a, "SELECT COUNT(*) AS n FROM users_rescuers");
  await runSync(b, a);
  const after = await A.getVictim(v.id);
  assert.deepEqual({ ...after, triagePriority: "x", updatedAt: "x" }, { ...v, triagePriority: "x", updatedAt: "x" }, "only triage (and its update time) differ");
  assert.equal(after?.triagePriority, "IMMEDIATE");
  assert.deepEqual((await victimsOf(a)).filter((x) => x.id !== v.id), others, "other victims untouched");
  assert.equal((await A.listIncidents()).length, incidentsBefore);
  assert.equal(await countRows(a, "SELECT COUNT(*) AS n FROM users_rescuers"), rescuersBefore);
  assert.equal(await countRows(a, "SELECT COUNT(*) AS n FROM sync_conflicts WHERE status = 'OPEN' AND record_id = '" + v.id + "'"), 0);
});

test("incomplete or failed transfers never look successful and never change the database", async () => {
  const syncedRows = async (side: Side) => countRows(side, "SELECT COUNT(*) AS n FROM sync_history WHERE status = 'SYNCED'");
  const snapshotOf = async (side: Side) => JSON.stringify(await side.phone.readSnapshot());
  const marker = await A.createVictim({ label: "Never arrives", triagePriority: "DELAYED", createdBy: MEDIC_A });
  const bBefore = await snapshotOf(b);
  const bSynced = await syncedRows(b);

  // (1) one batch stays damaged on the way: the receiving phone gives up with nothing imported
  {
    const transport = createLoopbackTransport();
    const hs = makeSession(a, "host", transport, {
      transformBatch: (batch) => (batch.type === "VICTIM" ? { ...batch, records: batch.records.map((r) => ({ ...(r as object), label: "damaged" })) } : batch),
    });
    const gs = makeSession(b, "guest", transport);
    await hs.start();
    const qr = a.phone.parseQr(hs.qrText!);
    assert.ok(qr.ok);
    if (!qr.ok) return;
    const guestRun = gs.start(qr.data);
    await waitFor(() => hs.state === "pending-approval");
    const hostRun = hs.approve();
    await Promise.all([hostRun, guestRun]);
    assert.equal(gs.state, "failed");
    assert.equal(gs.errorCode, "integrity");
    assert.notEqual(hs.state, "done");
  }
  assert.equal(await snapshotOf(b), bBefore, "B is exactly as before");
  assert.equal(await B.getVictim(marker.id), null);

  // (2) the sending phone cancels after everything arrived but before B imported
  {
    const transport = createLoopbackTransport();
    const hs = makeSession(a, "host", transport);
    const gs = makeSession(b, "guest", transport);
    await hs.start();
    const qr = a.phone.parseQr(hs.qrText!);
    assert.ok(qr.ok);
    if (!qr.ok) return;
    const guestRun = gs.start(qr.data);
    await waitFor(() => hs.state === "pending-approval");
    const hostRun = hs.approve();
    await waitFor(() => gs.state === "ready");
    await hs.cancel();
    await Promise.all([hostRun, guestRun]);
    assert.equal(hs.state, "cancelled");
    assert.equal(gs.state, "cancelled");
    assert.equal(gs.errorCode, "cancelled-by-peer");
  }
  assert.equal(await snapshotOf(b), bBefore, "nothing was imported");

  // (3) the sending phone stops half way (its sending fails): the other phone reports a lost connection
  {
    const transport = createLoopbackTransport();
    const hs = makeSession(a, "host", transport, {
      transformBatch: () => {
        throw new Error("sender stops");
      },
    });
    const gs = makeSession(b, "guest", transport);
    await hs.start();
    const qr = a.phone.parseQr(hs.qrText!);
    assert.ok(qr.ok);
    if (!qr.ok) return;
    const guestRun = gs.start(qr.data);
    await waitFor(() => hs.state === "pending-approval");
    const hostRun = hs.approve();
    await Promise.all([hostRun, guestRun]);
    assert.equal(gs.state, "failed");
    assert.ok(["interrupted", "send-failed"].includes(gs.errorCode ?? ""));
  }
  assert.equal(await snapshotOf(b), bBefore);

  // (4) the safety copy fails on B: B imports nothing and says so; A learns that B failed, and A's own import still works
  const aGets = await B.createVictim({ label: "B new victim", triagePriority: "URGENT", createdBy: MEDIC_B });
  const bBefore2 = await snapshotOf(b);
  const failed = await runSync(a, b, {
    guestBackup: async () => {
      throw new Error("disk full");
    },
  });
  assert.equal(failed.guest.outcome.ok, false);
  assert.equal(failed.hs.peerResult?.status, "SYNC_FAILED", "the other phone is told that B failed");
  assert.equal(failed.hs.state, "done");
  assert.equal(await snapshotOf(b), bBefore2, "B changed nothing");
  assert.equal(await B.getVictim(marker.id), null);
  assert.ok(await A.getVictim(aGets.id), "A did receive B's new victim");
  assert.equal(await syncedRows(b), bSynced, "B has no SYNCED record from the failed attempts");

  // and a later normal sync repairs everything
  const repaired = await runSync(a, b);
  assert.equal(repaired.hs.state, "done");
  assert.ok(await B.getVictim(marker.id));
});

test("strangers, a second phone, a refusal and an expired code are all turned away", async () => {
  // someone without the secret is dropped at once and the session survives; a second phone is refused after the first joined
  const transport = createLoopbackTransport();
  const hs = makeSession(a, "host", transport);
  await hs.start();
  const qr = a.phone.parseQr(hs.qrText!);
  assert.ok(qr.ok);
  if (!qr.ok) return;
  const stranger = makeSession(b, "guest", transport, { approvalTimeoutMs: 400 });
  void stranger.start({ ...qr.data, secret: newSecret() });
  await new Promise((resolve) => setTimeout(resolve, 30));
  const real = makeSession(b, "guest", transport);
  const realRun = real.start(qr.data);
  await waitFor(() => hs.state === "pending-approval", 400);
  const late = makeSession(b, "guest", transport, { approvalTimeoutMs: 400 });
  await late.start(qr.data);
  assert.equal(late.state, "failed", "the one-time secret is used up");
  await hs.deny();
  await realRun;
  assert.equal(real.state, "denied");
  assert.equal(hs.state, "denied");

  // the QR code expires and the temporary service closes
  const t2 = createLoopbackTransport();
  const shortLived = makeSession(a, "host", t2, { ttlMs: 80 });
  await shortLived.start();
  const q2 = a.phone.parseQr(shortLived.qrText!);
  assert.ok(q2.ok);
  await waitFor(() => shortLived.state === "expired");
  assert.equal(shortLived.qrText, null);
  if (q2.ok) await assert.rejects(t2.connector.connect(q2.data.host, q2.data.port));

  // a transfer that does not belong to the scanned QR code is refused
  const t3 = createLoopbackTransport();
  const real3 = makeSession(a, "host", t3);
  await real3.start();
  const q3 = a.phone.parseQr(real3.qrText!);
  assert.ok(q3.ok);
  if (!q3.ok) return;
  const wrong = makeSession(b, "guest", t3);
  const wrongRun = wrong.start({ ...q3.data, senderDeviceId: "someone-else-99" });
  await waitFor(() => real3.state === "pending-approval");
  void real3.approve();
  await wrongRun;
  assert.equal(wrong.state, "failed");
  assert.equal(wrong.errorCode, "wrong-sender");
  assert.equal(wrong.incoming.length, 0);
});

test("a different database version is refused before any record is exchanged", async () => {
  const transport = createLoopbackTransport();
  const hs = makeSession(a, "host", transport, { schemaVersion: SCHEMA_VERSION - 1 });
  const gs = makeSession(b, "guest", transport);
  await hs.start();
  const qr = a.phone.parseQr(hs.qrText!);
  assert.ok(qr.ok);
  if (!qr.ok) return;
  const guestRun = gs.start(qr.data);
  await waitFor(() => hs.state === "pending-approval");
  const hostRun = hs.approve();
  await Promise.all([hostRun, guestRun]);
  assert.equal(gs.state, "failed");
  assert.equal(gs.errorCode, "unsupported-schema");
  assert.equal(gs.incoming.length, 0);
});

test("a phone's person can take minutes to read the preview: the other phone waits, and gives up only after the review time", async () => {
  const slow = createLoopbackTransport();
  const hs = makeSession(a, "host", slow, { requestTimeoutMs: 150, reviewTimeoutMs: 3000 });
  const gs = makeSession(b, "guest", slow, { requestTimeoutMs: 150, reviewTimeoutMs: 3000 });
  await hs.start();
  const qr = a.phone.parseQr(hs.qrText!);
  assert.ok(qr.ok);
  if (!qr.ok) return;
  const guestRun = gs.start(qr.data);
  await waitFor(() => hs.state === "pending-approval");
  const hostRun = hs.approve();
  await waitFor(() => hs.state === "ready" && gs.state === "ready");
  await new Promise((resolve) => setTimeout(resolve, 500)); // longer than the request timeout
  assert.equal(hs.state, "ready", "still waiting, not failed");
  assert.equal(gs.state, "ready");
  await Promise.all([confirm(a, hs), confirm(b, gs)]);
  await Promise.all([hostRun, guestRun]);
  assert.equal(hs.state, "done");

  const silent = createLoopbackTransport();
  const h2 = makeSession(a, "host", silent, { requestTimeoutMs: 150, reviewTimeoutMs: 400 });
  const g2 = makeSession(b, "guest", silent, { requestTimeoutMs: 150, reviewTimeoutMs: 400 });
  await h2.start();
  const q2 = a.phone.parseQr(h2.qrText!);
  assert.ok(q2.ok);
  if (!q2.ok) return;
  const run2 = g2.start(q2.data);
  await waitFor(() => h2.state === "pending-approval");
  const hostRun2 = h2.approve();
  await waitFor(() => h2.state === "ready" && g2.state === "ready");
  await Promise.all([hostRun2, run2]); // nobody confirms: both give up after the review time
  assert.equal(h2.state, "failed");
  assert.equal(h2.errorCode, "interrupted");
});

test("the acceptance scenario also works over real TCP sockets between the two phones", async () => {
  const tcp = net as unknown as TcpModule;
  const transport = createTcpTransport(tcp, { getLocalAddress: async () => "127.0.0.1" });
  const v = await A.createVictim({ label: "V-TCP", ageYears: 30, triagePriority: "IMMEDIATE", createdBy: MEDIC_A });
  const first = await runSync(a, b, { transport });
  assert.equal(first.hs.state, "done");
  assert.equal((await B.getVictim(v.id))?.label, "V-TCP");
  await new Promise((resolve) => setTimeout(resolve, 5));
  await B.updateVictim(v.id, { triagePriority: "DELAYED" });
  const back = await runSync(b, a, { transport: createTcpTransport(tcp, { getLocalAddress: async () => "127.0.0.1" }) });
  assert.equal(back.hs.state, "done");
  assert.equal(back.guest.plan.items.find((i) => i.id === v.id)!.action, "update");
  assert.equal((await A.getVictim(v.id))?.triagePriority, "DELAYED");
  assert.equal((await victimsOf(a)).filter((x) => x.label === "V-TCP").length, 1);
});

test("both phones end with the same content for everything that was synchronized", async () => {
  const final = await runSync(a, b);
  assert.equal(final.hs.state, "done");
  for (const type of ["RESCUER", "INCIDENT", "VICTIM", "SUPPLY"] as const) {
    const onA = (await A.readLocalRecords(type)).map((r) => `${r.id}:${recordHash(type, r as never)}`).sort();
    const onB = (await B.readLocalRecords(type)).map((r) => `${r.id}:${recordHash(type, r as never)}`).sort();
    // open conflicts keep a phone's own version on purpose, so compare only records without an open conflict
    const conflictIds = new Set([...(await A.listOpenConflicts()), ...(await B.listOpenConflicts())].map((c) => `${c.recordId}`));
    const strip = (list: string[]) => list.filter((entry) => !conflictIds.has(entry.split(":")[0]));
    assert.deepEqual(strip(onA), strip(onB), `${type} records are identical on both phones`);
  }
});

test("a victim marked MISSING with an area on one phone reaches the other phone, and being found later travels back", async () => {
  const lost = await A.createVictim({ label: "Missing person", ageYears: 9, area: "Camp 2", triagePriority: "URGENT", incidentId: null, createdBy: MEDIC_A });
  await runSync(a, b);
  await new Promise((resolve) => setTimeout(resolve, 5));
  // B's team cannot find the person any more: MISSING, and the last seen area is changed
  await B.updateVictim(lost.id, { triagePriority: "MISSING", area: "Last seen near the bridge" });
  const toA = await runSync(b, a);
  assert.equal(toA.guest.plan.items.find((i) => i.id === lost.id)!.action, "update");
  const onA = await A.getVictim(lost.id);
  assert.equal(onA?.triagePriority, "MISSING", "A's team and database now know the person is missing");
  assert.equal(onA?.area, "Last seen near the bridge");
  assert.equal(onA?.label, "Missing person");
  assert.equal(onA?.ageYears, 9);
  assert.equal((await victimsOf(a)).filter((v) => v.label === "Missing person").length, 1);

  // the person is found: A changes the triage back and the record can be in care again
  await new Promise((resolve) => setTimeout(resolve, 5));
  await A.updateVictim(lost.id, { triagePriority: "IMMEDIATE", status: "IN_CARE" });
  const toB = await runSync(a, b);
  assert.equal(toB.guest.plan.items.find((i) => i.id === lost.id)!.action, "update");
  assert.equal((await B.getVictim(lost.id))?.triagePriority, "IMMEDIATE");
  assert.equal((await B.getVictim(lost.id))?.status, "IN_CARE");
  assert.equal((await B.getVictim(lost.id))?.area, "Last seen near the bridge", "the area stays");
});
