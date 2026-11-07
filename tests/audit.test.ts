// Phase 10: the audit trail, checked against a real (test) SQLite database. The screens are React Native and are not run here.
import assert from "node:assert/strict";
import test from "node:test";

import { describeHistoryItem } from "../src/audit/describe";
import {
  importAuditEvents,
  listAuditEvents,
  listAuditHistory,
  setAuditActor,
  type AuditEventRow,
} from "../src/data/auditRepository";
import { withDatabase } from "../src/data/database";
import { createIncident, updateIncident } from "../src/data/incidentRepository";
import { createSupply, updateSupply } from "../src/data/inventoryRepository";
import { profileRepository } from "../src/data/profileRepository";
import { finishSyncRun, getOrCreateDeviceId, startSyncRun } from "../src/data/syncRepository";
import { createVictim, getVictim, setVictimIncident, updateVictim } from "../src/data/victimRepository";

const PHASE = process.env.PHASE ?? "all";
const RESCUER = "rescuer-audit";
const SECRETS = ["Secret Name Zed", "private note text", "Hidden Area Place", "Secret Incident Title", "Secret description", "Secret Supply Name"];
const exec = (sql: string) => withDatabase((db) => db.execAsync(sql));
const count = async () => (await withDatabase((db) => db.getFirstAsync<{ n: number }>("SELECT COUNT(*) AS n FROM audit_events")))!.n;
const forEntity = (id: string) => listAuditEvents({ entityId: id, limit: 50 });
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function ensureRescuer(): Promise<void> {
  if (await profileRepository.get()) return;
  const now = new Date().toISOString();
  await profileRepository.create({ id: RESCUER, displayName: "Audit Tester", role: null, createdAt: now, updatedAt: now });
}

if (PHASE === "write") {
  test("restart write: records with audit events", async () => {
    await ensureRescuer();
    setAuditActor(RESCUER);
    const v = await createVictim({ triagePriority: "URGENT", createdBy: RESCUER, label: "Restart Person" });
    await updateVictim(v.id, { triagePriority: "IMMEDIATE" });
    assert.equal(await count(), 2);
  });
}

if (PHASE === "read") {
  test("restart read: the history is still there in a new process", async () => {
    const events = await listAuditEvents({ limit: 50 });
    assert.equal(events.length, 2);
    assert.deepEqual(events.map((e) => e.action).sort(), ["CREATED", "TRIAGE_CHANGED"]);
    const changed = events.find((e) => e.action === "TRIAGE_CHANGED")!;
    assert.deepEqual(changed.changes.triage_priority, { from: "URGENT", to: "IMMEDIATE" });
    assert.equal(changed.actorName, "Audit Tester");
    assert.equal((await listAuditHistory(10)).items.length, 2);
  });
}

if (PHASE === "all") {
  test("a new victim writes one CREATED event: device, no actor yet, no personal text", async () => {
    await ensureRescuer();
    const device = await getOrCreateDeviceId();
    const v = await createVictim({ triagePriority: "URGENT", createdBy: RESCUER, label: SECRETS[0], notes: SECRETS[1], area: SECRETS[2], ageYears: 30 });
    const events = await forEntity(v.id);
    assert.equal(events.length, 1);
    const e = events[0];
    assert.equal(e.action, "CREATED");
    assert.equal(e.entityType, "VICTIM");
    assert.equal(e.origin, "LOCAL");
    assert.equal(e.deviceId, device);
    assert.equal(e.actorId, null, "no one was named, so no one is claimed");
    assert.equal(e.actorName, null);
    assert.deepEqual(e.changes.triage_priority, { to: "URGENT" });
    assert.deepEqual(Object.keys(e.changes).sort(), ["incident_id", "status", "triage_priority"]);
    assert.ok(/^\d{4}-\d{2}-\d{2}T/.test(e.createdAt));
  });

  test("a triage change records the previous and the new triage, the actor and the device", async () => {
    setAuditActor(RESCUER);
    const v = await createVictim({ triagePriority: "URGENT", createdBy: RESCUER });
    await updateVictim(v.id, { triagePriority: "IMMEDIATE" });
    const events = await forEntity(v.id);
    assert.equal(events.length, 2);
    const e = events.find((x) => x.action === "TRIAGE_CHANGED")!;
    assert.deepEqual(e.changes, { triage_priority: { from: "URGENT", to: "IMMEDIATE" } });
    assert.equal(e.actorId, RESCUER);
    assert.equal(e.actorName, "Audit Tester");
    assert.equal(e.deviceId, await getOrCreateDeviceId());
    const line = describeHistoryItem({ kind: "AUDIT", at: e.createdAt, event: e }, e.deviceId);
    assert.equal(line.title, "Victim triage changed");
    assert.ok(line.details.includes("Triage: Urgent to Immediate"), line.details.join("|"));
    assert.equal(line.device, "This device");
    assert.equal(line.by, "Audit Tester");
    setAuditActor(null);
    await updateVictim(v.id, { status: "IN_CARE" });
    const after = (await forEntity(v.id)).find((x) => x.action === "STATUS_CHANGED")!;
    assert.equal(after.actorId, null, "after the app locks, no actor is recorded");
  });

  test("editing a name or note records only that it was edited, never the text; no change writes nothing", async () => {
    const v = await createVictim({ triagePriority: "DELAYED", createdBy: RESCUER });
    await updateVictim(v.id, { label: SECRETS[0], notes: SECRETS[1], area: SECRETS[2] });
    const e = (await forEntity(v.id)).find((x) => x.action === "UPDATED")!;
    assert.deepEqual(e.changes, { label: { changed: true }, area: { changed: true }, notes: { changed: true } });
    const before = await count();
    await updateVictim(v.id, { label: SECRETS[0], triagePriority: "DELAYED" }); // same values
    assert.equal(await count(), before, "an update that changes nothing leaves no event");
  });

  test("linking and unlinking an incident are events with the incident id", async () => {
    const incident = await createIncident({ title: SECRETS[3], reportedBy: RESCUER });
    const v = await createVictim({ triagePriority: "URGENT", createdBy: RESCUER });
    await setVictimIncident(v.id, incident.id);
    await setVictimIncident(v.id, null);
    const links = (await forEntity(v.id)).filter((x) => x.action === "INCIDENT_LINK_CHANGED");
    assert.equal(links.length, 2);
    assert.ok(links.some((x) => x.changes.incident_id.from === null && x.changes.incident_id.to === incident.id));
    assert.ok(links.some((x) => x.changes.incident_id.from === incident.id && x.changes.incident_id.to === null));
    const text = describeHistoryItem({ kind: "AUDIT", at: links[0].createdAt, event: links[0] }, null).details.join(" ");
    assert.ok(/Incident: /.test(text) && !/undefined/.test(text), text);
  });

  test("incident events: created OPEN, status change, title edit without the title text", async () => {
    const incident = await createIncident({ title: SECRETS[3], description: SECRETS[4], reportedBy: RESCUER });
    await updateIncident(incident.id, { status: "IN_PROGRESS" });
    await updateIncident(incident.id, { title: "Another title" });
    const events = await forEntity(incident.id);
    assert.deepEqual(events.map((e) => e.action).sort(), ["CREATED", "STATUS_CHANGED", "UPDATED"]);
    const status = events.find((e) => e.action === "STATUS_CHANGED")!;
    assert.deepEqual(status.changes, { status: { from: "OPEN", to: "IN_PROGRESS" } });
    assert.deepEqual(events.find((e) => e.action === "UPDATED")!.changes, { title: { changed: true } });
    assert.deepEqual(events.find((e) => e.action === "CREATED")!.changes, { status: { to: "OPEN" } });
  });

  test("supply events: created, quantity change with old and new, other edits without the name", async () => {
    const supply = await createSupply({ name: SECRETS[5], quantity: 10, unit: "boxes", minStock: 2 });
    await updateSupply(supply.id, { quantity: 4 });
    await updateSupply(supply.id, { name: "Renamed supply" });
    await updateSupply(supply.id, { quantity: 9, minStock: 3 });
    const events = await forEntity(supply.id);
    assert.equal(events.length, 4);
    assert.deepEqual(events.find((e) => e.action === "CREATED")!.changes, { quantity: { to: 10 }, min_stock: { to: 2 } });
    assert.deepEqual(events.find((e) => e.action === "QUANTITY_CHANGED")!.changes, { quantity: { from: 10, to: 4 } });
    const updates = events.filter((e) => e.action === "UPDATED");
    assert.equal(updates.length, 2);
    assert.ok(updates.some((e) => JSON.stringify(e.changes) === JSON.stringify({ name: { changed: true } })));
    assert.ok(updates.some((e) => e.changes.quantity?.from === 4 && e.changes.quantity?.to === 9 && e.changes.min_stock?.to === 3));
  });

  test("a failed change leaves no event: invalid update, missing record, and an audit write that fails rolls the change back", async () => {
    const v = await createVictim({ triagePriority: "URGENT", createdBy: RESCUER });
    const baseline = await count();
    await assert.rejects(() => updateVictim(v.id, { triagePriority: "DECEASED", status: "IN_CARE" }));
    await assert.rejects(() => updateVictim("no-such-victim", { triagePriority: "DELAYED" }));
    await assert.rejects(() => createVictim({ triagePriority: "URGENT", createdBy: RESCUER, incidentId: "no-such-incident" }));
    assert.equal(await count(), baseline, "nothing was recorded for the failed actions");
    assert.equal((await getVictim(v.id))!.triagePriority, "URGENT");

    // Make the audit write itself fail: the change in the same transaction must not stay.
    await exec("CREATE TRIGGER test_audit_fail BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT, 'audit down'); END");
    try {
      await assert.rejects(() => updateVictim(v.id, { triagePriority: "DELAYED" }));
      assert.equal((await getVictim(v.id))!.triagePriority, "URGENT", "the record change was rolled back together with the event");
      const rows = await withDatabase((db) => db.getFirstAsync<{ n: number }>("SELECT COUNT(*) AS n FROM victims_casualties"));
      await assert.rejects(() => createVictim({ triagePriority: "URGENT", createdBy: RESCUER }));
      const rowsAfter = await withDatabase((db) => db.getFirstAsync<{ n: number }>("SELECT COUNT(*) AS n FROM victims_casualties"));
      assert.equal(rowsAfter!.n, rows!.n, "no victim was saved without its event");
      await assert.rejects(() => createIncident({ title: "x", reportedBy: RESCUER }));
      await assert.rejects(() => createSupply({ name: "Never saved", quantity: 1, unit: "u" }));
    } finally {
      await exec("DROP TRIGGER test_audit_fail");
    }
    assert.equal(await count(), baseline);
  });

  test("audit events cannot be updated or deleted through SQL", async () => {
    const before = await listAuditEvents({ limit: 1 });
    assert.equal(before.length, 1);
    const id = before[0].id;
    await assert.rejects(() => exec(`UPDATE audit_events SET action = 'UPDATED' WHERE id = '${id}'`), /cannot be changed/);
    await assert.rejects(() => exec(`DELETE FROM audit_events WHERE id = '${id}'`), /cannot be deleted/);
    await assert.rejects(() => exec("DELETE FROM audit_events"), /cannot be deleted/);
    assert.deepEqual((await listAuditEvents({ limit: 1 }))[0], before[0]);
  });

  test("the history screen data: audit events, sync runs and conflicts, newest first, nothing invented", async () => {
    const peer = "peer-device-audit-0001";
    const run = await startSyncRun(peer);
    await finishSyncRun(run, "SYNCED", null, { inserted: 0, updated: 0, unchanged: 0, keptLocal: 0, conflicts: 0, failed: 0 });
    const failed = await startSyncRun(peer);
    await finishSyncRun(failed, "SYNC_FAILED", "network", { inserted: 0, updated: 0, unchanged: 0, keptLocal: 0, conflicts: 0, failed: 0 });
    await startSyncRun(peer); // still running: not shown, it has no result
    await exec("INSERT INTO sync_conflicts (id, peer_device_id, record_type, record_id, reason, incoming_json, incoming_hash, local_hash, detected_at, status) VALUES ('c-audit', '" + peer + "', 'VICTIM', 'victim-conflict-0001', 'test', '{}', '" + "a".repeat(64) + "', NULL, '2099-01-01T00:00:00.000Z', 'OPEN')");
    const history = await listAuditHistory(500);
    assert.equal(history.localDeviceId, await getOrCreateDeviceId());
    const kinds = new Set(history.items.map((i) => i.kind));
    assert.deepEqual([...kinds].sort(), ["AUDIT", "SYNC_CONFLICT", "SYNC_RUN"]);
    assert.equal(history.items.filter((i) => i.kind === "SYNC_RUN").length, 2, "a run that has not finished is not listed");
    for (let i = 1; i < history.items.length; i += 1) assert.ok(history.items[i - 1].at >= history.items[i].at, "newest first");
    assert.equal(history.items[0].kind, "SYNC_CONFLICT");
    const lines = history.items.map((item) => describeHistoryItem(item, history.localDeviceId));
    assert.ok(lines.some((l) => l.title === "Synchronization completed"));
    assert.ok(lines.some((l) => l.title === "Synchronization failed" && l.details.includes("Reason: network")));
    const conflict = lines.find((l) => l.title === "Sync conflict detected")!;
    assert.equal(conflict.record, "Victim victim-c");
    assert.ok(conflict.details[0].includes("needs review"));
    for (const l of lines) assert.ok(!JSON.stringify(l).includes("undefined"), l.title);
    assert.equal(history.items.length, Math.min(500, history.items.length));
    assert.equal((await listAuditHistory(3)).items.length, 3, "the limit is applied");
  });

  test("events from another device keep their identity, are marked imported and are never duplicated", async () => {
    const incoming = {
      id: "evt-from-device-b-0001",
      entityType: "VICTIM",
      entityId: "victim-on-device-b",
      action: "TRIAGE_CHANGED",
      changes: { triage_priority: { from: "RED", to: "YELLOW" } },
      actorId: "rescuer-on-b",
      deviceId: "device-b-0000000001",
      createdAt: "2026-01-02T03:04:05.678Z",
    };
    const before = await count();
    const first = await importAuditEvents([incoming]);
    assert.deepEqual(first, { inserted: 1, duplicates: 0, rejected: 0 });
    const second = await importAuditEvents([incoming, incoming]);
    assert.deepEqual(second, { inserted: 0, duplicates: 2, rejected: 0 });
    assert.equal(await count(), before + 1);
    const stored = (await listAuditEvents({ entityId: "victim-on-device-b" }))[0] as AuditEventRow;
    assert.equal(stored.id, incoming.id);
    assert.equal(stored.deviceId, "device-b-0000000001");
    assert.equal(stored.actorId, "rescuer-on-b");
    assert.equal(stored.createdAt, "2026-01-02T03:04:05.678Z");
    assert.equal(stored.origin, "IMPORTED");
    assert.equal(stored.actorName, null, "an actor that is unknown here is not given a made-up name");
    const line = describeHistoryItem({ kind: "AUDIT", at: stored.createdAt, event: stored }, await getOrCreateDeviceId());
    assert.ok(line.device.startsWith("Device device-b"), "shown as another device");
    assert.ok(line.details.includes("Received from another device"));

    const bad = await importAuditEvents([
      { ...incoming, id: "bad-1", entityType: "SOMETHING" },
      { ...incoming, id: "bad-2", action: "DROP_TABLE" },
      { ...incoming, id: "bad-3", createdAt: "yesterday" },
      { ...incoming, id: "bad-4", changes: "text" },
      { ...incoming, id: "", },
      { ...incoming, id: "bad-6", changes: { x: "y".repeat(3000) } },
    ]);
    assert.deepEqual(bad, { inserted: 0, duplicates: 0, rejected: 6 });
    assert.equal(await count(), before + 1);
  });

  test("no event ever contains the personal text that was entered, and every stored change has a known shape", async () => {
    const rows = await withDatabase((db) => db.getAllAsync<{ changes_json: string; id: string }>("SELECT id, changes_json FROM audit_events"));
    assert.ok(rows.length > 10);
    for (const row of rows) {
      for (const secret of SECRETS) assert.ok(!row.changes_json.includes(secret), `event ${row.id} contains personal text`);
      const parsed = JSON.parse(row.changes_json) as Record<string, Record<string, unknown>>;
      for (const change of Object.values(parsed)) {
        for (const key of Object.keys(change)) assert.ok(["from", "to", "changed"].includes(key), `unexpected key ${key}`);
      }
    }
    await wait(1);
  });
}
