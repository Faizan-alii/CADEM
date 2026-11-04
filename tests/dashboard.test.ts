// Phase 09: the numbers and links behind the Emergency Overview, checked against a real (test) SQLite database.
// The screen itself (layout, loading / empty / error drawing) is React Native and is not run here.
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import test from "node:test";

import { countSupplyStock, getSyncSummary, listRecentRecords } from "../src/data/dashboardRepository";
import { withDatabase } from "../src/data/database";
import { createIncident, updateIncident } from "../src/data/incidentRepository";
import { createSupply, listSupplies, updateSupply } from "../src/data/inventoryRepository";
import { isLowStock } from "../src/data/models";
import { profileRepository } from "../src/data/profileRepository";
import { finishSyncRun, startSyncRun } from "../src/data/syncRepository";
import { createVictim, updateVictim } from "../src/data/victimRepository";
import { RECENT_LIMIT, STALE_RUN_MS, describeRecent, describeSync, loadDashboardSummary, summarizeIncidents, summarizeVictims } from "../src/dashboard/summary";
import { incidentsHref, inventoryHref, recentHref, syncHref, victimsHref } from "../src/dashboard/links";
import { planImport, runImport } from "../src/sync/importer";
import { validateRecord } from "../src/sync/records";
import { formatTime } from "../src/victims/format";

const RESCUER = "rescuer-dashboard";
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const exec = (sql: string) => withDatabase((db) => db.execAsync(sql));
const ZERO = { inserted: 0, updated: 0, unchanged: 0, keptLocal: 0, conflicts: 0, failed: 0 };

async function ok<T>(section: Promise<{ ok: true; data: T } | { ok: false; message: string }> | { ok: true; data: T } | { ok: false; message: string }): Promise<T> {
  const value = await section;
  if (!value.ok) throw new Error(`the section did not load: ${value.message}`);
  return value.data;
}

test("empty database: every section loads and shows zeros, an empty list, and no sync", async () => {
  const now = new Date().toISOString();
  await profileRepository.create({ id: RESCUER, displayName: "Dashboard Tester", role: null, createdAt: now, updatedAt: now });
  const summary = await loadDashboardSummary();
  assert.deepEqual(await ok(summary.incidents), { total: 0, OPEN: 0, IN_PROGRESS: 0, CLOSED: 0, active: 0 });
  assert.deepEqual(await ok(summary.victims), { total: 0, IMMEDIATE: 0, URGENT: 0, DELAYED: 0, MISSING: 0, DECEASED: 0, highPriority: 0, needsAttention: 0 });
  assert.deepEqual(await ok(summary.inventory), { total: 0, low: 0, out: 0, ok: 0 });
  assert.deepEqual(await ok(summary.recent), []);
  const sync = await ok(summary.sync);
  assert.deepEqual(sync, { lastSyncedAt: null, lastRun: null, openConflicts: 0 });
  const view = describeSync(sync, formatTime);
  assert.equal(view.tone, "none");
  assert.match(view.headline, /No sync has been done/);
  assert.ok(!/synchronized|finished|synced/i.test(view.headline), "an empty database is never shown as synchronized");
  assert.ok(view.lines.some((line) => /not tracked/.test(line)), "pending changes are not claimed");
  assert.ok(!Number.isNaN(Date.parse(summary.loadedAt)));
});

test("incident summary: total, active (open + in progress) and closed come from the real records", async () => {
  const a = await createIncident({ title: "Flood", reportedBy: RESCUER });
  const b = await createIncident({ title: "Fire", reportedBy: RESCUER });
  const c = await createIncident({ title: "Quake", reportedBy: RESCUER });
  await updateIncident(b.id, { status: "IN_PROGRESS" });
  await updateIncident(c.id, { status: "CLOSED" });
  const counts = await ok((await loadDashboardSummary()).incidents);
  assert.deepEqual(counts, { total: 3, OPEN: 1, IN_PROGRESS: 1, CLOSED: 1, active: 2 });
  assert.deepEqual(summarizeIncidents({ total: 5, OPEN: 2, IN_PROGRESS: 2, CLOSED: 1 }).active, 4);
  assert.ok(a.id);
});

test("victim summary: counts per existing triage category, high priority, needs attention, no double counting", async () => {
  const incident = (await createIncident({ title: "Linked", reportedBy: RESCUER })).id;
  const make = (label: string, triagePriority: "IMMEDIATE" | "URGENT" | "DELAYED" | "MISSING" | "DECEASED", extra: Record<string, unknown> = {}) =>
    createVictim({ label, triagePriority, createdBy: RESCUER, ...extra });
  await make("v1", "IMMEDIATE", { incidentId: incident });
  await make("v2", "IMMEDIATE", { incidentId: incident });
  await make("v3", "URGENT");
  await make("v4", "DELAYED", { incidentId: incident });
  await make("v5", "MISSING", { area: "Camp 2" });
  await make("v6", "DECEASED", { status: "CLOSED" });
  const victims = await ok((await loadDashboardSummary()).victims);
  assert.equal(victims.total, 6);
  assert.deepEqual({ i: victims.IMMEDIATE, u: victims.URGENT, d: victims.DELAYED, m: victims.MISSING, x: victims.DECEASED }, { i: 2, u: 1, d: 1, m: 1, x: 1 });
  assert.equal(victims.highPriority, 3, "Immediate + Urgent");
  assert.equal(victims.needsAttention, 4, "Immediate + Urgent + Missing");
  // victims linked to an incident (and a victim that also has an area) are still counted once each
  const rows = (await withDatabase((db) => db.getFirstAsync<{ n: number }>("SELECT COUNT(*) AS n FROM victims_casualties")))!.n;
  assert.equal(victims.total, rows, "the total equals the number of records");
  const byGroup = Object.values({ a: victims.IMMEDIATE, b: victims.URGENT, c: victims.DELAYED, d: victims.MISSING, e: victims.DECEASED }).reduce((x, y) => x + y, 0);
  assert.equal(byGroup, victims.total, "the categories add up to the total: nobody is counted twice or not at all");
  assert.deepEqual(summarizeVictims({ total: 3, IMMEDIATE: 1, URGENT: 1, DELAYED: 0, MISSING: 1, DECEASED: 0 }).needsAttention, 3);
});

test("inventory summary uses the existing low-stock rule; empty, zero and invalid quantities are never shown as available", async () => {
  const make = (name: string, quantity: number, minStock: number) => createSupply({ name, unit: "box", quantity, minStock, updatedBy: RESCUER });
  await make("Plenty", 10, 5); // ok
  await make("At minimum", 5, 5); // low (equal counts as low)
  await make("Below", 3, 5); // low
  await make("Empty, no minimum", 0, 0); // out + low
  await make("Empty, minimum 5", 0, 5); // out + low
  const stock = await countSupplyStock();
  assert.deepEqual(stock, { total: 5, low: 4, out: 2, ok: 1 });
  // the same answer as the rule used on the inventory screen
  const list = await listSupplies({ limit: 500 });
  assert.equal(list.filter(isLowStock).length, stock.low);
  assert.equal(list.filter((s) => s.quantity <= 0).length, stock.out);
  assert.equal(stock.ok + stock.low, stock.total);

  // an invalid negative quantity (the database normally refuses it) must never count as available
  await exec("PRAGMA ignore_check_constraints = ON");
  await exec("INSERT INTO inventory_supplies (id, name, quantity, unit, min_stock, updated_by, updated_at) VALUES ('bad-qty', 'Broken', -3, 'box', 2, NULL, '2026-05-01T10:00:00.000Z')");
  await exec("PRAGMA ignore_check_constraints = OFF");
  assert.deepEqual(await countSupplyStock(), { total: 6, low: 5, out: 3, ok: 1 });
  await exec("DELETE FROM inventory_supplies WHERE id = 'bad-qty'");
});

test("recent activity: newest first, limited, added / updated / changed wording, no victim names, invalid timestamps left out", async () => {
  await exec("DELETE FROM victims_casualties; DELETE FROM emergency_incidents; DELETE FROM inventory_supplies;");
  await wait(3);
  const incident = await createIncident({ title: "Recent incident", reportedBy: RESCUER });
  await wait(3);
  const victim = await createVictim({ label: "Secret Person Name", triagePriority: "URGENT", createdBy: RESCUER });
  await wait(3);
  const supply = await createSupply({ name: "Recent gauze", unit: "box", quantity: 4, minStock: 1, updatedBy: RESCUER });
  await wait(3);
  await updateVictim(victim.id, { triagePriority: "IMMEDIATE" }); // newest change

  let recent = (await ok((await loadDashboardSummary()).recent));
  assert.deepEqual(recent.map((r) => `${r.kind}:${r.id}`), [`VICTIM:${victim.id}`, `SUPPLY:${supply.id}`, `INCIDENT:${incident.id}`], "sorted by update time, newest first");
  const byKind = Object.fromEntries(recent.map((r) => [r.kind, r]));
  assert.equal(byKind.VICTIM.action, "updated", "its update time is later than its creation time");
  assert.equal(byKind.INCIDENT.action, "added", "never changed after it was created");
  assert.equal(byKind.SUPPLY.action, "changed", "supplies have no creation time: only 'added or updated' can be said");
  assert.equal(byKind.VICTIM.title, "Victim record: Immediate");
  assert.ok(!JSON.stringify(recent).includes("Secret Person Name"), "a victim's name is not exposed");
  assert.equal(byKind.INCIDENT.title, "Incident: Recent incident");

  // the limit
  for (let i = 0; i < RECENT_LIMIT + 3; i += 1) await createIncident({ title: `Bulk ${i}`, reportedBy: RESCUER });
  recent = await ok((await loadDashboardSummary()).recent);
  assert.equal(recent.length, RECENT_LIMIT);
  assert.ok(recent.every((r, i) => i === 0 || recent[i - 1].updatedAt >= r.updatedAt));
  assert.equal((await listRecentRecords(3)).length, 3);
  assert.equal((await listRecentRecords(0)).length, 1, "the limit is kept within 1..50");

  // a row with an invalid update time is left out instead of breaking the list
  await exec("PRAGMA ignore_check_constraints = ON");
  await exec(`INSERT INTO victims_casualties (id, incident_id, label, age_years, area, triage_priority, status, notes, created_by, created_at, updated_at) VALUES ('bad-time', NULL, 'x', NULL, NULL, 'DELAYED', 'REGISTERED', NULL, '${RESCUER}', 'garbage', 'garbage')`);
  await exec("PRAGMA ignore_check_constraints = OFF");
  const afterBad = await listRecentRecords(50);
  assert.ok(!afterBad.some((r) => r.id === "bad-time"));
  assert.ok(afterBad.length >= RECENT_LIMIT);
  await exec("DELETE FROM victims_casualties WHERE id = 'bad-time'");
  assert.equal(describeRecent({ kind: "VICTIM", id: "x", detail: "NOT_A_TRIAGE", createdAt: "a", updatedAt: "a" }).title, "Victim record: Unknown triage", "an unknown triage value is shown safely");
});

test("sync summary: last success, failed attempts, runs that did not finish and open conflicts; never 'synced' without a record of it", async () => {
  const none = await getSyncSummary();
  assert.equal(none.lastSyncedAt, null);

  const ok1 = await startSyncRun("peer-device-0001");
  await finishSyncRun(ok1, "SYNCED", null, ZERO);
  const afterOk = await getSyncSummary();
  assert.ok(afterOk.lastSyncedAt, "the time of a recorded successful run");
  assert.equal(afterOk.lastRun?.status, "SYNCED");
  assert.equal(describeSync(afterOk, formatTime).tone, "ok");
  assert.ok(describeSync(afterOk, formatTime).lines[0].startsWith("Last successful sync:"));

  await wait(5);
  const failed = await startSyncRun("peer-device-0001");
  await finishSyncRun(failed, "SYNC_FAILED", "write-failed", ZERO);
  const afterFail = await getSyncSummary();
  assert.equal(afterFail.lastSyncedAt, afterOk.lastSyncedAt, "a failed run does not move the last successful time");
  const failView = describeSync(afterFail, formatTime);
  assert.equal(failView.tone, "alert");
  assert.match(failView.headline, /failed/);
  assert.ok(failView.lines[0].startsWith("Last successful sync:"), "the older success is still shown, as the older success");

  await wait(5);
  await startSyncRun("peer-device-0001"); // still SYNCING
  const running = await getSyncSummary();
  assert.equal(describeSync(running, formatTime, new Date()).tone, "warn");
  assert.match(describeSync(running, formatTime, new Date()).headline, /in progress/);
  const stale = describeSync(running, formatTime, new Date(Date.now() + STALE_RUN_MS + 60_000));
  assert.equal(stale.tone, "alert", "a run that never finished is not shown as running forever");
  assert.match(stale.headline, /did not finish/);
  await exec("UPDATE sync_history SET status = 'SYNC_FAILED', error_code = 'interrupted', finished_at = started_at WHERE status = 'SYNCING'");

  await exec("INSERT INTO sync_conflicts (id, peer_device_id, record_type, record_id, reason, incoming_json, incoming_hash, local_hash, detected_at, status) VALUES ('c1', 'peer-device-0001', 'VICTIM', 'v-x', 'test', '{}', '" + "a".repeat(64) + "', NULL, '2026-05-01T10:00:00.000Z', 'OPEN')");
  const withConflict = await getSyncSummary();
  assert.equal(withConflict.openConflicts, 1);
  assert.ok(describeSync(withConflict, formatTime).lines.some((line) => /1 conflict needs review/.test(line)));
  await exec("UPDATE sync_conflicts SET status = 'RESOLVED' WHERE id = 'c1'");
  assert.equal((await getSyncSummary()).openConflicts, 0);
});

test("the overview follows local changes and a completed synchronization", async () => {
  const before = await loadDashboardSummary();
  const victimsBefore = (await ok(before.victims)).total;
  const stockBefore = await ok(before.inventory);

  // local changes show up on the next load
  const v = await createVictim({ label: "Changes", triagePriority: "DELAYED", createdBy: RESCUER });
  const s = await createSupply({ name: "Changing stock", unit: "bag", quantity: 9, minStock: 2, updatedBy: RESCUER });
  let after = await loadDashboardSummary();
  assert.equal((await ok(after.victims)).total, victimsBefore + 1);
  assert.equal((await ok(after.inventory)).ok, stockBefore.ok + 1);
  const delayed = (await ok(after.victims)).DELAYED;
  await updateVictim(v.id, { triagePriority: "URGENT" });
  await updateSupply(s.id, { quantity: 1 });
  after = await loadDashboardSummary();
  assert.equal((await ok(after.victims)).DELAYED, delayed - 1, "a triage change moves the count");
  assert.equal((await ok(after.inventory)).low, stockBefore.low + 1, "a stock change moves the low-stock count");

  // a completed sync import: the new records and the last successful sync time appear
  const incoming = validateRecord("VICTIM", {
    id: "from-other-phone", incidentId: null, label: "Imported", ageYears: null, area: null, triagePriority: "IMMEDIATE", status: "REGISTERED", notes: null,
    createdBy: RESCUER, createdAt: "2026-05-01T10:00:00.000Z", updatedAt: "2026-05-01T10:00:00.000Z",
  });
  assert.ok(incoming.ok);
  if (!incoming.ok) return;
  const syncBefore = await getSyncSummary();
  const plan = await planImport([{ type: "VICTIM", data: incoming.data }], "peer-device-0002");
  const outcome = await runImport(plan, "peer-device-0002", { createBackup: async () => undefined });
  assert.ok(outcome.ok);
  const synced = await loadDashboardSummary();
  assert.equal((await ok(synced.victims)).total, (await ok(after.victims)).total + 1);
  const sync = await ok(synced.sync);
  assert.ok(sync.lastSyncedAt && sync.lastSyncedAt >= (syncBefore.lastSyncedAt ?? ""), "the finished sync is recorded");
  assert.equal(sync.lastRun?.status, "SYNCED");
});

test("a section that cannot be read does not take the others down", async () => {
  await exec("PRAGMA ignore_check_constraints = ON");
  await exec(`INSERT INTO emergency_incidents (id, title, description, status, reported_by, created_at, updated_at, closed_at) VALUES ('bad-status', 'Unknown status', NULL, 'ON_HOLD', '${RESCUER}', '2026-05-01T10:00:00.000Z', '2026-05-01T10:00:00.000Z', NULL)`);
  await exec(`INSERT INTO victims_casualties (id, incident_id, label, age_years, area, triage_priority, status, notes, created_by, created_at, updated_at) VALUES ('bad-triage', NULL, 'x', NULL, NULL, 'CRITICAL', 'REGISTERED', NULL, '${RESCUER}', '2026-05-01T10:00:00.000Z', '2026-05-01T10:00:00.000Z')`);
  await exec("PRAGMA ignore_check_constraints = OFF");
  const summary = await loadDashboardSummary();
  assert.equal(summary.incidents.ok, false, "an unknown incident status is reported, not guessed");
  assert.equal(summary.victims.ok, false, "an unknown triage value is reported, not guessed");
  assert.ok(!summary.incidents.ok && summary.incidents.message.length > 0);
  assert.equal(summary.inventory.ok, true);
  assert.equal(summary.recent.ok, true);
  assert.equal(summary.sync.ok, true);
  await exec("DELETE FROM emergency_incidents WHERE id = 'bad-status'; DELETE FROM victims_casualties WHERE id = 'bad-triage';");
  const clean = await loadDashboardSummary();
  assert.equal(clean.incidents.ok && clean.victims.ok, true, "back to normal once the records are gone");
});

test("links: every dashboard item leads to an existing screen with the right filter", () => {
  assert.deepEqual(victimsHref("1"), { pathname: "/victims", params: { at: "1" } });
  assert.deepEqual(victimsHref("2", "URGENT"), { pathname: "/victims", params: { priority: "URGENT", at: "2" } });
  assert.deepEqual(incidentsHref("3"), { pathname: "/incidents", params: { at: "3" } });
  assert.deepEqual(incidentsHref("4", "IN_PROGRESS"), { pathname: "/incidents", params: { status: "IN_PROGRESS", at: "4" } });
  assert.equal(inventoryHref, "/inventory");
  assert.equal(syncHref, "/sync");
  assert.deepEqual(recentHref("INCIDENT", "i1"), { pathname: "/incidents/[id]", params: { id: "i1" } });
  assert.deepEqual(recentHref("VICTIM", "v1"), { pathname: "/victims/[id]", params: { id: "v1" } });
  assert.deepEqual(recentHref("SUPPLY", "s1"), { pathname: "/inventory/[id]", params: { id: "s1" } });
  // the screens those routes point to exist
  for (const file of ["victims/index.tsx", "victims/[id]/index.tsx", "incidents/index.tsx", "incidents/[id]/index.tsx", "inventory/index.tsx", "inventory/[id]/index.tsx", "sync/index.tsx"]) {
    assert.ok(existsSync(`src/app/${file}`), `${file} exists`);
  }
  // the two list screens read the filter parameters the links send
  assert.match(readFileSync("src/app/victims/index.tsx", "utf8"), /params\.priority/);
  assert.match(readFileSync("src/app/incidents/index.tsx", "utf8"), /params\.status/);
});

test("offline: the dashboard code reads only the local database and uses no network", () => {
  const files = ["src/data/dashboardRepository.ts", "src/app/index.tsx", "src/components/dashboard/DashboardParts.tsx", ...readdirSync("src/dashboard").map((f) => `src/dashboard/${f}`)];
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    assert.ok(!/\bfetch\s*\(|XMLHttpRequest|WebSocket|axios|expo-network|NetInfo|https?:\/\//.test(text), `${file} makes no network calls`);
  }
  // no polling: the dashboard has no timer, it reads again when it comes back into view
  const screen = readFileSync("src/app/index.tsx", "utf8");
  assert.ok(!/setInterval|setTimeout/.test(screen), "no polling");
  assert.match(screen, /useFocusEffect/);
});
