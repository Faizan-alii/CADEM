// Phase 13: emergency alerts, checked against a real (test) SQLite database. The screens, Android notifications and the
// permission dialog are React Native / Android and are not run here.
import assert from "node:assert/strict";
import test from "node:test";

import { describeAlert, notificationText, stateLabel } from "../src/alerts/describe";
import {
  STALE_SYNC_MS,
  acknowledgeAlert,
  countActiveAlerts,
  dismissAlert,
  listAlerts,
  listUnnotifiedActive,
  markAllOpenNotified,
  markNotified,
  refreshAlerts,
} from "../src/data/alertRepository";
import { withDatabase } from "../src/data/database";
import { createIncident } from "../src/data/incidentRepository";
import { createSupply, getSupply, updateSupply } from "../src/data/inventoryRepository";
import { HIGH_PRIORITY_TRIAGE } from "../src/data/models";
import { parseNotificationsEnabled } from "../src/security/alertPrefsStore";
import { profileRepository } from "../src/data/profileRepository";
import { finishSyncRun, getOrCreateDeviceId, startSyncRun } from "../src/data/syncRepository";
import { createVictim, getVictim, updateVictim } from "../src/data/victimRepository";

const PHASE = process.env.PHASE ?? "all";
const RESCUER = "rescuer-alerts";
const SECRET = "Secret Name Zed";
const ZERO = { inserted: 0, updated: 0, unchanged: 0, keptLocal: 0, conflicts: 0, failed: 0 };
const exec = (sql: string) => withDatabase((db) => db.execAsync(sql));
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const rows = (sql: string) => withDatabase((db) => db.getAllAsync<Record<string, string | number | null>>(sql));
const episodes = async (entityId: string) => rows(`SELECT state, alert_type, detail, resolved_at FROM alert_states WHERE entity_id = '${entityId}' ORDER BY created_at, rowid`);
const totalRows = async () => Number((await rows("SELECT COUNT(*) AS n FROM alert_states"))[0].n);

async function ensureRescuer(): Promise<void> {
  if (await profileRepository.get()) return;
  const now = new Date().toISOString();
  await profileRepository.create({ id: RESCUER, displayName: "Alert Tester", role: null, createdAt: now, updatedAt: now });
}

if (PHASE === "write") {
  test("restart write: an alert that was acknowledged", async () => {
    await ensureRescuer();
    const v = await createVictim({ triagePriority: "IMMEDIATE", createdBy: RESCUER });
    await refreshAlerts();
    const [alert] = await listAlerts("ACTIVE");
    assert.equal(alert.entityId, v.id);
    assert.ok(await acknowledgeAlert(alert.id));
  });
}
if (PHASE === "read") {
  test("restart read: the alert and its state are still there, and no second alert appears", async () => {
    assert.equal((await listAlerts("ACKNOWLEDGED")).length, 1);
    const before = await totalRows();
    const result = await refreshAlerts();
    assert.equal(result.created.length, 0);
    assert.equal(await totalRows(), before);
  });
}

if (PHASE === "all") {
  test("the alert rule is the existing high-priority rule: Immediate and Urgent only", () => {
    assert.deepEqual([...HIGH_PRIORITY_TRIAGE], ["IMMEDIATE", "URGENT"]);
  });

  test("an empty database has no alerts", async () => {
    await ensureRescuer();
    const result = await refreshAlerts();
    assert.deepEqual(result, { created: [], resolved: 0 });
    assert.equal(await countActiveAlerts(), 0);
  });

  test("high-priority victims raise an alert; other triage does not; the alert shows no name", async () => {
    const urgent = await createVictim({ triagePriority: "URGENT", createdBy: RESCUER, label: SECRET, notes: "private note" });
    const immediate = await createVictim({ triagePriority: "IMMEDIATE", createdBy: RESCUER });
    for (const triage of ["DELAYED", "MISSING", "DECEASED"] as const) await createVictim({ triagePriority: triage, createdBy: RESCUER });
    const result = await refreshAlerts();
    assert.equal(result.created.length, 2);
    assert.ok(result.created.every((c) => c.type === "VICTIM_HIGH_PRIORITY"));
    const active = await listAlerts("ACTIVE");
    assert.deepEqual(active.map((a) => a.entityId).sort(), [urgent.id, immediate.id].sort());
    const views = active.map(describeAlert);
    assert.ok(!JSON.stringify(views).includes(SECRET) && !JSON.stringify(views).includes("private note"), "no personal text in an alert");
    const view = views[active.findIndex((a) => a.entityId === urgent.id)];
    assert.ok(view.lines[0].includes("marked Urgent") && view.lines[0].includes(urgent.id.slice(0, 8)));
    assert.deepEqual(view.href, { pathname: "/victims/[id]", params: { id: urgent.id } });
  });

  test("the alert names the incident when the victim is linked to one", async () => {
    const incident = await createIncident({ title: "Flood in Sector 4", reportedBy: RESCUER });
    const v = await createVictim({ triagePriority: "URGENT", createdBy: RESCUER, incidentId: incident.id });
    await refreshAlerts();
    const alert = (await listAlerts("ACTIVE")).find((a) => a.entityId === v.id)!;
    assert.equal(alert.context.incidentTitle, "Flood in Sector 4");
    assert.ok(describeAlert(alert).lines.some((l) => l.includes("Flood in Sector 4")));
  });

  test("refreshing again and again creates no duplicate alert", async () => {
    const before = await totalRows();
    for (let i = 0; i < 5; i += 1) {
      const result = await refreshAlerts();
      assert.equal(result.created.length, 0);
      assert.equal(result.resolved, 0);
    }
    assert.equal(await totalRows(), before);
    // two refreshes at the same moment cannot make a second open episode either
    await Promise.all([refreshAlerts(), refreshAlerts(), refreshAlerts()]);
    assert.equal(await totalRows(), before);
    // and the database itself refuses a second open episode for one condition
    const [row] = await rows("SELECT alert_key FROM alert_states WHERE state = 'ACTIVE' LIMIT 1");
    await assert.rejects(() =>
      exec(`INSERT INTO alert_states (id, alert_key, alert_type, entity_type, entity_id, state, created_at) VALUES ('dup-1', '${row.alert_key}', 'LOW_STOCK', 'SUPPLY', 'x', 'ACTIVE', '2026-01-01T00:00:00.000Z')`),
    );
  });

  test("changing triage inside the high-priority group keeps one alert; leaving it resolves it; returning starts a new one", async () => {
    const v = await createVictim({ triagePriority: "URGENT", createdBy: RESCUER });
    await refreshAlerts();
    await updateVictim(v.id, { triagePriority: "IMMEDIATE" });
    assert.equal((await refreshAlerts()).created.length, 0, "still high priority: same alert");
    let eps = await episodes(v.id);
    assert.equal(eps.length, 1);
    assert.equal(eps[0].detail, "IMMEDIATE", "the alert follows the recorded triage");

    await updateVictim(v.id, { triagePriority: "DELAYED" });
    const gone = await refreshAlerts();
    assert.equal(gone.resolved >= 1, true);
    eps = await episodes(v.id);
    assert.equal(eps.length, 1);
    assert.equal(eps[0].state, "RESOLVED");
    assert.ok(eps[0].resolved_at);
    const history = (await listAlerts("HISTORY")).find((a) => a.entityId === v.id)!;
    assert.ok(stateLabel(history).startsWith("Resolved"));
    assert.ok(describeAlert(history).lines[0].includes("marked Immediate"), "history says what it was when it ended");

    await updateVictim(v.id, { triagePriority: "URGENT" });
    const again = await refreshAlerts();
    assert.equal(again.created.length, 1);
    eps = await episodes(v.id);
    assert.deepEqual(eps.map((e) => e.state), ["RESOLVED", "ACTIVE"], "old event kept, new event added");
  });

  test("stock: low and out follow the existing rule; a missing minimum of 0 gives no fake alert; changes move the alert", async () => {
    const fine = await createSupply({ name: "Water", quantity: 50, unit: "bottles", minStock: 10 });
    const zeroMin = await createSupply({ name: "Blankets", quantity: 5, unit: "pcs", minStock: 0 });
    const low = await createSupply({ name: "Medical Kit", quantity: 3, unit: "kits", minStock: 5 });
    const atMin = await createSupply({ name: "Gloves", quantity: 5, unit: "boxes", minStock: 5 });
    const out = await createSupply({ name: "Torches", quantity: 0, unit: "pcs", minStock: 4 });
    const noThreshold = await createSupply({ name: "Rope", quantity: 0, unit: "m" }); // minimum 0, nothing left
    const result = await refreshAlerts();
    const byEntity = new Map((await listAlerts("ACTIVE")).map((a) => [a.entityId, a]));
    assert.ok(!byEntity.has(fine.id) && !byEntity.has(zeroMin.id), "above the minimum: no alert");
    assert.equal(byEntity.get(low.id)?.type, "LOW_STOCK");
    assert.equal(byEntity.get(atMin.id)?.type, "LOW_STOCK", "at the minimum is low (the existing rule)");
    assert.equal(byEntity.get(out.id)?.type, "OUT_OF_STOCK");
    assert.equal(byEntity.get(noThreshold.id)?.type, "OUT_OF_STOCK", "nothing left is out, whatever the minimum");
    assert.ok(result.created.filter((c) => c.type !== "VICTIM_HIGH_PRIORITY").length >= 4);

    const view = describeAlert(byEntity.get(low.id)!);
    assert.equal(view.title, "Low stock: Medical Kit");
    assert.ok(view.lines[0].includes("3 kits left") && view.lines[0].includes("minimum 5"), view.lines[0]);
    assert.deepEqual(view.href, { pathname: "/inventory/[id]", params: { id: low.id } });

    // low -> out: the low alert ends and a new out-of-stock alert starts (a worse condition is announced again)
    await updateSupply(low.id, { quantity: 0 });
    await refreshAlerts();
    const eps = await episodes(low.id);
    assert.deepEqual(eps.map((e) => `${e.alert_type}:${e.state}`), ["LOW_STOCK:RESOLVED", "OUT_OF_STOCK:ACTIVE"]);
    // restocked above the minimum: resolved
    await updateSupply(low.id, { quantity: 20 });
    await refreshAlerts();
    assert.equal((await episodes(low.id)).at(-1)?.state, "RESOLVED");
    // the stock itself is exactly what the user set: alerts never change a quantity
    assert.equal((await getSupply(low.id))!.quantity, 20);
  });

  test("synchronization: failed and unfinished runs alert, a good run does not, a later success resolves", async () => {
    const peer = "peer-device-alerts-0001";
    const base = await countActiveAlerts();
    const ok = await startSyncRun(peer);
    await finishSyncRun(ok, "SYNCED", null, ZERO);
    assert.equal((await refreshAlerts()).created.filter((c) => c.type.startsWith("SYNC")).length, 0, "a successful run raises nothing");
    await wait(5); // two runs never start in the same millisecond in real use; the test must not either
    const running = await startSyncRun(peer); // still running, started just now
    assert.equal((await refreshAlerts()).created.filter((c) => c.type.startsWith("SYNC")).length, 0, "a running sync is not a failure");

    await wait(5);
    const failed = await startSyncRun(peer);
    await finishSyncRun(failed, "SYNC_FAILED", "network", ZERO);
    const raised = await refreshAlerts();
    assert.equal(raised.created.filter((c) => c.type === "SYNC_FAILED").length, 1);
    const alert = (await listAlerts("ACTIVE")).find((a) => a.entityId === failed)!;
    const view = describeAlert(alert);
    assert.equal(view.title, "Synchronization failed");
    assert.ok(view.lines.some((l) => l.includes("Reason: network")));
    assert.ok(view.lines.some((l) => l.includes("No later synchronization has succeeded")));
    assert.equal(view.href, "/sync");
    assert.equal((await rows(`SELECT status FROM sync_history WHERE id = '${failed}'`))[0].status, "SYNC_FAILED");

    // the earlier run that never finished is reported as unfinished once it is old enough
    const later = new Date(Date.now() + STALE_SYNC_MS + 60_000);
    await refreshAlerts(later);
    assert.equal((await rows(`SELECT alert_type FROM alert_states WHERE entity_id = '${running}'`))[0].alert_type, "SYNC_UNFINISHED");
    // the stale-run test above used a future clock; close that run so later steps see a normal history
    await exec(`UPDATE sync_history SET status = 'SYNC_FAILED', error_code = 'interrupted', finished_at = started_at WHERE id = '${running}'`);

    // a LATER successful run resolves every failure before it
    await wait(5);
    const good = await startSyncRun(peer);
    await finishSyncRun(good, "SYNCED", null, ZERO);
    await refreshAlerts();
    assert.equal(await countActiveAlerts(), base, "the sync alerts are over");
    assert.ok((await episodes(failed)).every((e) => e.state === "RESOLVED"));
    assert.ok((await listAlerts("HISTORY")).some((a) => a.entityId === failed), "the failure stays in the history");
  });

  test("an open sync conflict alerts; once it is resolved the alert is resolved, not before", async () => {
    await exec("INSERT INTO sync_conflicts (id, peer_device_id, record_type, record_id, reason, incoming_json, incoming_hash, local_hash, detected_at, status) VALUES ('conf-a1', 'peer-device-alerts-0001', 'VICTIM', 'victim-conflict-12345678', 'both-changed', '{}', '" + "a".repeat(64) + "', NULL, '2026-05-01T10:00:00.000Z', 'OPEN')");
    assert.equal((await refreshAlerts()).created.filter((c) => c.type === "SYNC_CONFLICT").length, 1);
    const alert = (await listAlerts("ACTIVE")).find((a) => a.entityId === "conf-a1")!;
    const view = describeAlert(alert);
    assert.ok(view.lines[0].startsWith("Victim victim-c"), view.lines[0]);
    assert.equal(view.href, "/sync");
    await dismissAlert(alert.id); // hiding it does not resolve it
    assert.equal((await rows("SELECT status FROM sync_conflicts WHERE id = 'conf-a1'"))[0].status, "OPEN");
    await refreshAlerts();
    assert.equal((await episodes("conf-a1")).length, 1, "the conflict is still open, so no new alert");
    await exec("UPDATE sync_conflicts SET status = 'RESOLVED' WHERE id = 'conf-a1'");
    await refreshAlerts();
    assert.equal((await episodes("conf-a1"))[0].state, "RESOLVED");
  });

  test("acknowledge and dismiss change only the alert, never the record; they cannot be repeated or applied to resolved alerts", async () => {
    const v = await createVictim({ triagePriority: "IMMEDIATE", createdBy: RESCUER });
    const s = await createSupply({ name: "Saline", quantity: 1, unit: "bags", minStock: 3 });
    await refreshAlerts();
    const victimBefore = await getVictim(v.id);
    const supplyBefore = await getSupply(s.id);
    const alerts = await listAlerts("ACTIVE");
    const victimAlert = alerts.find((a) => a.entityId === v.id)!;
    const supplyAlert = alerts.find((a) => a.entityId === s.id)!;

    assert.equal(await acknowledgeAlert(victimAlert.id), true);
    assert.equal(await acknowledgeAlert(victimAlert.id), false, "already acknowledged");
    assert.equal(await dismissAlert(supplyAlert.id), true);
    assert.deepEqual(await getVictim(v.id), victimBefore, "acknowledging did not touch the victim");
    assert.deepEqual(await getSupply(s.id), supplyBefore, "dismissing did not touch the supply");

    assert.ok((await listAlerts("ACKNOWLEDGED")).some((a) => a.id === victimAlert.id));
    assert.ok(!(await listAlerts("ACTIVE")).some((a) => a.id === victimAlert.id || a.id === supplyAlert.id));
    assert.ok((await listAlerts("HISTORY")).some((a) => a.id === supplyAlert.id && a.state === "DISMISSED"));
    assert.ok(stateLabel((await listAlerts("ACKNOWLEDGED")).find((a) => a.id === victimAlert.id)!).includes("condition still exists"));

    // the conditions still hold, so refreshing neither re-announces nor changes the states
    const result = await refreshAlerts();
    assert.equal(result.created.length, 0);
    assert.equal((await episodes(v.id))[0].state, "ACKNOWLEDGED");
    assert.equal((await episodes(s.id))[0].state, "DISMISSED");

    // when a condition really ends, even an acknowledged or dismissed alert is resolved
    await updateVictim(v.id, { triagePriority: "DELAYED" });
    await updateSupply(s.id, { quantity: 30 });
    await refreshAlerts();
    assert.deepEqual((await episodes(v.id)).map((e) => e.state), ["RESOLVED"]);
    assert.deepEqual((await episodes(s.id)).map((e) => e.state), ["RESOLVED"]);
    assert.equal(await acknowledgeAlert(victimAlert.id), false, "a resolved alert cannot be acknowledged");
    assert.equal(await dismissAlert(supplyAlert.id), false);

    // and if it comes back after being dismissed, the user is told again with a new alert
    await updateSupply(s.id, { quantity: 0 });
    assert.equal((await refreshAlerts()).created.some((c) => c.type === "OUT_OF_STOCK"), true);
  });

  test("notification bookkeeping: each new alert is announced once; turning notifications on does not announce old alerts", async () => {
    const before = await listUnnotifiedActive();
    assert.ok(before.length > 0);
    await markNotified(before.map((a) => a.id));
    assert.equal((await listUnnotifiedActive()).length, 0);
    await refreshAlerts();
    assert.equal((await listUnnotifiedActive()).length, 0, "reopening does not make them new again");
    const fresh = await createVictim({ triagePriority: "URGENT", createdBy: RESCUER });
    await refreshAlerts();
    const now = await listUnnotifiedActive();
    assert.equal(now.length, 1);
    await markAllOpenNotified();
    assert.equal((await listUnnotifiedActive()).length, 0);
    assert.ok(fresh.id);

    assert.equal(parseNotificationsEnabled(null), false);
    assert.equal(parseNotificationsEnabled("garbage"), false);
    assert.equal(parseNotificationsEnabled('{"notificationsEnabled":true}'), true);
    assert.equal(parseNotificationsEnabled('{"notificationsEnabled":"yes"}'), false);
  });

  test("the notification text only counts alerts: no names, ids, quantities or places", () => {
    assert.equal(notificationText([]), null);
    const one = notificationText(["VICTIM_HIGH_PRIORITY"])!;
    assert.equal(one.title, "CADEM: 1 new alert");
    assert.equal(one.body, "1 high-priority victim. Open CADEM to review.");
    const many = notificationText(["VICTIM_HIGH_PRIORITY", "VICTIM_HIGH_PRIORITY", "LOW_STOCK", "OUT_OF_STOCK", "SYNC_FAILED"])!;
    assert.equal(many.title, "CADEM: 5 new alerts");
    assert.equal(many.body, "2 high-priority victims, 2 stock alerts, 1 sync problem. Open CADEM to review.");
    assert.ok(!/[0-9a-f]{8}-/.test(many.body));
  });

  test("alerts are separate from the records: alerts never reach the sync tables or the audit trail", async () => {
    const device = await getOrCreateDeviceId();
    assert.ok(device);
    const auditAlertRows = await rows("SELECT COUNT(*) AS n FROM audit_events WHERE entity_type NOT IN ('VICTIM','INCIDENT','SUPPLY')");
    assert.equal(Number(auditAlertRows[0].n), 0);
    const names = (await rows("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'alert%'")).map((r) => r.name);
    assert.deepEqual(names, ["alert_states"]);
  });
}
