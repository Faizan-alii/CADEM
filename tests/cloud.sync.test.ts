// Phase 15: local SQLite <-> cloud, on two separate phone databases (two bundled copies of the data layer) talking to the
// REAL cloud SQL on a real PostgreSQL (PGlite). Not a test of Android devices, of Supabase hosting, or of the network.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

import { createCloud, type Cloud } from "./cloud/pgHarness";
import type { AuditPage, CloudApi, CloudCounts, PullPage, PushResult } from "../src/cloud/types";

const require = createRequire(import.meta.url);
type Phone = typeof import("./device/entry");
const A: Phone = require(process.env.DEVICE_A ?? "");
const B: Phone = require(process.env.DEVICE_B ?? "");

const USER = "33333333-3333-4333-8333-333333333333";
const OTHER_USER = "44444444-4444-4444-8444-444444444444";
const MEDIC_A = "rescuer-cloud-a-01";
const MEDIC_B = "rescuer-cloud-b-01";
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let cloud: Cloud;
let workspace = "";

// The CloudApi the phones use, backed by the real SQL. `signedIn` decides who the cloud thinks is calling.
function realApi(user: string | null = USER): CloudApi {
  return {
    ensureWorkspace: async () => (await cloud.rpc(user, "cadem_ensure_workspace", [])) as string,
    summary: async (ws) => (await cloud.rpc(user, "cadem_workspace_summary", [ws])) as CloudCounts,
    push: async (ws, device, changes) => (await cloud.rpc(user, "cadem_push_changes", [ws, device, changes])) as PushResult[],
    pull: async (ws, after, limit) => (await cloud.rpc(user, "cadem_pull_changes", [ws, after, limit])) as PullPage,
    pushAudit: async (ws, device, events) => (await cloud.rpc(user, "cadem_push_audit", [ws, device, events])) as { inserted: number; duplicates: number; rejected: number },
    pullAudit: async (ws, after, limit) => (await cloud.rpc(user, "cadem_pull_audit", [ws, after, limit])) as AuditPage,
  };
}

// An API that fails the Nth call of one kind, the way a lost connection would.
function flaky(phone: Phone, base: CloudApi, fail: { call: keyof CloudApi; nth: number }): CloudApi {
  let seen = 0;
  const wrapped = { ...base } as Record<string, unknown>;
  wrapped[fail.call] = async (...args: unknown[]) => {
    seen += 1;
    if (seen === fail.nth) throw new phone.CloudApiError("network", "The connection was lost.");
    return (base[fail.call] as (...a: unknown[]) => Promise<unknown>)(...args);
  };
  return wrapped as CloudApi;
}

async function setup(phone: Phone, rescuerId: string, name: string) {
  const now = new Date().toISOString();
  await phone.profileRepository.create({ id: rescuerId, displayName: name, role: null, createdAt: now, updatedAt: now });
  phone.setAuditActor(rescuerId);
  return rescuerId;
}
const link = async (phone: Phone) => phone.createCloudLink(USER, workspace);
const sync = (phone: Phone, api: CloudApi = realApi()) => phone.runCloudSync({ api, createBackup: async () => undefined });
const triage = async (phone: Phone, id: string) => (await phone.getVictim(id))?.triagePriority;
const cloudCount = async (type: string) => (await cloud.db.query<{ n: number }>("select count(*)::int as n from public.cloud_records where record_type = $1", [type])).rows[0].n;

let victimId = "";
let incidentId = "";
let supplyId = "";

test("setup: a cloud and two phones, one signed-in account", async () => {
  cloud = await createCloud();
  await cloud.addUser(USER);
  await cloud.addUser(OTHER_USER);
  workspace = await realApi().ensureWorkspace();
  await setup(A, MEDIC_A, "Medic A");
  await setup(B, MEDIC_B, "Medic B");
});

test("without a cloud link, CADEM works and a sync attempt changes nothing", async () => {
  const incident = await A.createIncident({ title: "Flood north", description: null, reportedBy: MEDIC_A });
  const victim = await A.createVictim({ triagePriority: "URGENT", createdBy: MEDIC_A, label: "Person 1", incidentId: incident.id });
  const supply = await A.createSupply({ name: "Water", quantity: 5, unit: "bottles", minStock: 7, updatedBy: MEDIC_A });
  incidentId = incident.id;
  victimId = victim.id;
  supplyId = supply.id;
  const result = await sync(A);
  assert.equal(result.status, "failed");
  assert.equal(result.errorCode, "not-linked");
  assert.equal(await cloudCount("VICTIM"), 0);
  assert.equal((await A.getVictim(victimId))?.label, "Person 1");
});

test("first sync: local records reach PostgreSQL, parents first, no duplicates on repeat", async () => {
  const before = await A.readLocalCounts();
  await link(A);
  const pending = await A.readPendingChanges(workspace);
  assert.equal(pending.length, before.rescuers + before.incidents + before.victims + before.supplies);
  assert.deepEqual(pending.map((p) => p.type), [...pending.map((p) => p.type)].sort((x, y) => ["RESCUER", "INCIDENT", "VICTIM", "SUPPLY"].indexOf(x) - ["RESCUER", "INCIDENT", "VICTIM", "SUPPLY"].indexOf(y)));

  const first = await sync(A);
  assert.equal(first.status, "synced");
  assert.equal(first.uploaded, pending.length);
  assert.equal(await cloudCount("VICTIM"), 1);
  assert.equal(await cloudCount("INCIDENT"), 1);
  assert.equal(await cloudCount("SUPPLY"), 1);
  assert.equal(await cloudCount("RESCUER"), 1);
  assert.equal((await A.readPendingChanges(workspace)).length, 0, "everything was acknowledged");

  const again = await sync(A);
  assert.equal(again.status, "synced");
  assert.equal(again.uploaded, 0);
  assert.equal(await cloudCount("VICTIM"), 1, "a repeat creates no duplicate");
  assert.ok((await A.getCloudLink())?.lastSyncedAt, "last sync time is recorded");
});

test("a second phone on the same account downloads everything with its relationships intact", async () => {
  await link(B);
  const result = await sync(B);
  assert.equal(result.status, "synced");
  assert.equal(result.downloaded.inserted, 4); // medic A, incident, victim, supply
  assert.equal(result.uploaded, 1); // its own rescuer
  const victim = await B.getVictim(victimId);
  assert.equal(victim?.incidentId, incidentId);
  assert.equal(victim?.createdBy, MEDIC_A);
  assert.equal((await B.getSupply(supplyId))?.name, "Water");
  assert.deepEqual(await B.withDatabase((db) => db.getAllAsync("PRAGMA foreign_key_check")), []);
  // and phone A learns about medic B
  const back = await sync(A);
  assert.equal(back.downloaded.inserted, 1);
  assert.equal(await cloudCount("RESCUER"), 2);
});

test("audit history: events travel once, keep their device and time, arrive marked IMPORTED, never duplicated", async () => {
  const onA = await A.listAuditEvents({ limit: 100 });
  assert.ok(onA.length >= 3);
  const onB = await B.listAuditEvents({ limit: 100 });
  const importedOnB = onB.filter((e) => e.origin === "IMPORTED");
  assert.equal(importedOnB.length, onA.filter((e) => e.origin === "LOCAL").length);
  const sample = onA.find((e) => e.origin === "LOCAL")!;
  const copy = importedOnB.find((e) => e.id === sample.id)!;
  assert.equal(copy.deviceId, sample.deviceId);
  assert.equal(copy.createdAt, sample.createdAt);
  assert.equal((await cloud.db.query<{ n: number }>("select count(*)::int as n from public.cloud_audit_events")).rows[0].n, onA.length);
  // syncing again changes nothing
  await sync(B);
  await sync(A);
  assert.equal((await B.listAuditEvents({ limit: 100 })).length, onB.length);
  assert.equal((await cloud.db.query<{ n: number }>("select count(*)::int as n from public.cloud_audit_events")).rows[0].n, onA.length + (await B.listAuditEvents({ limit: 100 })).filter((e) => e.origin === "LOCAL").length);
});

test("local-only change: it is pending, uploads once, and the other phone updates (no conflict)", async () => {
  await A.updateVictim(victimId, { triagePriority: "IMMEDIATE" });
  assert.equal((await A.readPendingChanges(workspace)).length, 1);
  const up = await sync(A);
  assert.equal(up.uploaded, 1);
  assert.equal(up.status, "synced");
  const down = await sync(B);
  assert.equal(down.downloaded.updated, 1);
  assert.equal(down.conflicts, 0);
  assert.equal(await triage(B, victimId), "IMMEDIATE");
  assert.equal((await B.listVictims({ limit: 50 })).length, 1, "still one victim");
});

test("cloud-only change: a phone that did not touch the record takes the newer version", async () => {
  await B.updateSupply(supplyId, { quantity: 20 });
  await sync(B);
  const result = await sync(A);
  assert.equal(result.downloaded.updated, 1);
  assert.equal((await A.getSupply(supplyId))?.quantity, 20);
  assert.equal((await A.readPendingChanges(workspace)).length, 0, "taking the cloud's version creates nothing to upload");
});

test("both phones change the same victim's triage offline: nothing is overwritten, both versions are kept for review", async () => {
  await A.updateVictim(victimId, { triagePriority: "DELAYED" });
  await B.updateVictim(victimId, { triagePriority: "URGENT" });
  assert.equal((await sync(B)).status, "synced"); // B reaches the cloud first
  const cloudHash = (await cloud.db.query<{ content_hash: string }>("select content_hash from public.cloud_records where record_id = $1", [victimId])).rows[0].content_hash;

  const result = await sync(A); // A's change is now based on an old version
  assert.equal(result.status, "needs-review");
  assert.equal(result.conflicts, 1);
  assert.equal(await triage(A, victimId), "DELAYED", "A keeps its own version");
  assert.equal((await cloud.db.query<{ content_hash: string }>("select content_hash from public.cloud_records where record_id = $1", [victimId])).rows[0].content_hash, cloudHash, "the cloud was not overwritten");
  const open = await A.listOpenConflicts();
  assert.equal(open.length, 1);
  assert.equal(JSON.parse(open[0].incomingJson).triagePriority, "URGENT", "B's version is kept for review");

  // the same sync again does not pile up conflicts or hide the open one
  const repeat = await sync(A);
  assert.equal((await A.listOpenConflicts()).length, 1);
  assert.notEqual(repeat.status, "failed");
  assert.equal((await cloud.db.query("select 1 from public.cloud_records where record_id = $1", [victimId])).rows.length, 1);
});

test("resolving the conflict 'use theirs' applies the cloud version and ends it", async () => {
  const conflict = (await A.listOpenConflicts())[0];
  const outcome = await A.resolveConflict(conflict.id, "theirs");
  assert.equal(outcome.ok, true);
  assert.equal(await triage(A, victimId), "URGENT");
  assert.equal((await A.listOpenConflicts()).length, 0);
  const next = await sync(A);
  assert.equal(next.status, "synced");
  assert.equal(next.uploaded, 0, "nothing to upload: both agree");
});

test("conflict resolved with 'keep mine': the next sync uploads it (the cloud's version is the agreed base) and the other phone takes it", async () => {
  await A.updateVictim(victimId, { triagePriority: "MISSING" });
  await B.updateVictim(victimId, { triagePriority: "DELAYED" });
  await sync(B);
  const conflicted = await sync(A);
  assert.equal(conflicted.conflicts, 1);
  const conflict = (await A.listOpenConflicts())[0];
  const kept = await A.resolveConflict(conflict.id, "mine");
  assert.equal(kept.ok, true);
  assert.equal(await triage(A, victimId), "MISSING");
  const up = await sync(A);
  assert.equal(up.uploaded, 1);
  assert.equal(up.status, "synced");
  const down = await sync(B);
  assert.equal(down.downloaded.updated, 1);
  assert.equal(await triage(B, victimId), "MISSING");
});

test("a lost connection during upload leaves the change pending; a retry sends it once", async () => {
  await A.updateSupply(supplyId, { quantity: 31 });
  assert.equal((await A.readPendingChanges(workspace)).length, 1);
  const failed = await sync(A, flaky(A, realApi(), { call: "push", nth: 1 }));
  assert.equal(failed.status, "failed");
  assert.equal(failed.errorCode, "network");
  assert.equal((await A.readPendingChanges(workspace)).length, 1, "still pending: the cloud never confirmed it");
  assert.equal((await A.getCloudLink())?.lastError !== null, true);
  const retried = await sync(A);
  assert.equal(retried.status, "synced");
  assert.equal(retried.uploaded, 1);
  assert.equal(await cloudSupplyQuantity(), 31);
  assert.equal((await sync(A)).uploaded, 0, "and not again");
});
const cloudSupplyQuantity = async () => (await cloud.db.query<{ q: number }>("select (data->>'quantity')::int as q from public.cloud_records where record_id = $1", [supplyId])).rows[0].q;

test("an answer lost AFTER the cloud stored the change: the retry is 'unchanged' and the phone catches up without a duplicate", async () => {
  await sync(B); // B first takes what A uploaded, so its edit starts from the current version
  await B.updateSupply(supplyId, { quantity: 40 });
  // the cloud stores it, but the phone never hears back
  const lossy: CloudApi = { ...realApi(), push: async (ws, device, changes) => { await realApi().push(ws, device, changes); throw new B.CloudApiError("network", "timeout"); } };
  assert.equal((await sync(B, lossy)).errorCode, "network");
  assert.equal((await B.readPendingChanges(workspace)).length, 1, "the phone does not know, so it is still pending");
  const retry = await sync(B);
  assert.equal(retry.status, "synced");
  assert.equal((await B.readPendingChanges(workspace)).length, 0);
  assert.equal(await cloudSupplyQuantity(), 40);
  assert.equal(await cloudCount("SUPPLY"), 1);
});

test("a lost connection during download keeps the cursor, so nothing is skipped on the retry", async () => {
  await sync(A); // A first takes the newest cloud version, then edits
  await A.updateSupply(supplyId, { quantity: 41 });
  await sync(A);
  const cursorBefore = (await B.getCloudLink())!.recordsCursor;
  const failed = await sync(B, flaky(B, realApi(), { call: "pull", nth: 1 }));
  assert.equal(failed.status, "failed");
  assert.equal((await B.getCloudLink())!.recordsCursor, cursorBefore);
  assert.equal((await B.getSupply(supplyId))?.quantity, 40, "nothing was half-applied");
  const retry = await sync(B);
  assert.equal(retry.status, "synced");
  assert.equal((await B.getSupply(supplyId))?.quantity, 41);
  assert.ok((await B.getCloudLink())!.recordsCursor > cursorBefore);
});

test("an incomplete answer is not success: a change the cloud did not answer stays pending", async () => {
  await sync(B);
  await sync(A);
  await A.updateSupply(supplyId, { quantity: 42 });
  const silent: CloudApi = { ...realApi(), push: async () => [] };
  const result = await sync(A, silent);
  assert.equal(result.status, "failed");
  assert.equal((await A.readPendingChanges(workspace)).length, 1);
  assert.equal((await sync(A)).status, "synced");
});

test("the same record already on both phones (for example from phone-to-phone sync) is recognised, not duplicated", async () => {
  // Phone B inserts a copy of a record phone A has, as if it had arrived through the QR sync: same id, same content, no cloud baseline.
  const incident = await A.getIncident(incidentId);
  const fresh = await A.createIncident({ title: "Second flood", description: null, reportedBy: MEDIC_A });
  const original = (await A.getIncident(fresh.id))!;
  await B.withDatabase((db) =>
    db.runAsync(
      "INSERT INTO emergency_incidents (id, title, description, status, reported_by, created_at, updated_at, closed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      original.id, original.title, original.description, original.status, original.reportedBy, original.createdAt, original.updatedAt, original.closedAt,
    ),
  );
  void incident;
  assert.equal((await sync(A)).status, "synced"); // the cloud now has it
  const result = await sync(B);
  assert.equal(result.status, "synced");
  assert.equal(result.conflicts, 0);
  assert.equal((await B.listIncidents({ limit: 50 })).filter((i) => i.id === fresh.id).length, 1);
  assert.equal(await cloudCount("INCIDENT"), 2);
  assert.equal((await B.readPendingChanges(workspace)).length, 0);
});

test("two cloud syncs at the same moment: the second is refused, not run in parallel", async () => {
  await sync(A);
  await A.updateSupply(supplyId, { quantity: 50 });
  const slow: CloudApi = { ...realApi(), push: async (...args) => { await wait(60); return realApi().push(...args); } };
  const first = sync(A, slow);
  await wait(10);
  const second = await sync(A);
  assert.equal(second.status, "busy");
  assert.equal((await first).status, "synced");
});

test("unlinking forgets the cloud agreements but keeps every record and conflict on the phone", async () => {
  const records = (await B.listVictims({ limit: 50 })).length;
  await B.clearCloudLink();
  assert.equal(await B.getCloudLink(), null);
  assert.equal((await B.listVictims({ limit: 50 })).length, records);
  assert.equal((await B.withDatabase((db) => db.getFirstAsync<{ n: number }>("SELECT COUNT(*) AS n FROM sync_baseline WHERE peer_device_id LIKE 'cloud:%'")))!.n, 0);
  // linking again later starts from "never agreed": identical records are recognised, differing ones become conflicts, nothing is wiped
  await link(B);
  const result = await sync(B);
  assert.notEqual(result.status, "failed");
  assert.equal((await B.listVictims({ limit: 50 })).length, records);
});

test("restoring a local backup resets the audit upload marker so history is re-sent safely (the cloud ignores duplicates)", async () => {
  const payload = await A.buildBackupPayload("test");
  await A.restoreTables(payload, async () => undefined);
  assert.equal((await A.getCloudLink())!.auditUploadedRowid, 0);
  const auditBefore = (await cloud.db.query<{ n: number }>("select count(*)::int as n from public.cloud_audit_events")).rows[0].n;
  const result = await sync(A);
  assert.notEqual(result.status, "failed");
  assert.equal((await cloud.db.query<{ n: number }>("select count(*)::int as n from public.cloud_audit_events")).rows[0].n, auditBefore, "no duplicates in the cloud");
});
