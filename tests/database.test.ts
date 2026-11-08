import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { getDatabase, getDatabaseStatus, runIntegrityChecks, withDatabase, withTransaction } from "../src/data/database";
import { DataError } from "../src/data/errors";
import { createIncident, deleteIncident, getIncident, listIncidents, updateIncident } from "../src/data/incidentRepository";
import { createSupply, deleteSupply, getSupply, listSupplies, updateSupply } from "../src/data/inventoryRepository";
import { profileRepository } from "../src/data/profileRepository";
import { SCHEMA_VERSION } from "../src/data/schema";
import { createVictim, deleteVictim, getVictim, listVictims, updateVictim } from "../src/data/victimRepository";

const PHASE = process.env.PHASE ?? "all";
const TABLES = ["users_rescuers", "device_profile", "emergency_incidents", "victims_casualties", "inventory_supplies", "local_profile"];
const stamp = (offsetMs = 0) => new Date(Date.now() + offsetMs).toISOString();
const run = (sql: string, ...params: (string | number | null)[]) => withDatabase((db) => db.runAsync(sql, ...params));
const rows = <T>(sql: string, ...params: (string | number | null)[]) => withDatabase((db) => db.getAllAsync<T>(sql, ...params));
const count = async (table: string) => (await rows<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`))[0].n;
async function rescuer(id: string) {
  await run("INSERT INTO users_rescuers (id, display_name, role, created_at, updated_at) VALUES (?, 'Test Rescuer', NULL, ?, ?)", id, stamp(), stamp());
}
const insertIncident = (id: string, status = "OPEN", closedAt: string | null = null, reportedBy = "r1") =>
  run("INSERT INTO emergency_incidents (id, title, description, status, reported_by, created_at, updated_at, closed_at) VALUES (?, 'Flood', NULL, ?, ?, ?, ?, ?)", id, status, reportedBy, stamp(), stamp(), closedAt);
const insertVictim = (id: string, over: Partial<{ incident: string | null; age: number | null; triage: string; status: string; notes: string | null; by: string; label: string | null }> = {}) =>
  run(
    "INSERT INTO victims_casualties (id, incident_id, label, age_years, triage_priority, status, notes, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    id, over.incident ?? null, over.label ?? null, over.age ?? null, over.triage ?? "URGENT", over.status ?? "REGISTERED", over.notes ?? null, over.by ?? "r1", stamp(), stamp(),
  );
const insertSupply = (id: string, name: string, quantity: number, unit = "box", minStock = 0) =>
  run("INSERT INTO inventory_supplies (id, name, quantity, unit, min_stock, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, NULL, ?)", id, name, quantity, unit, minStock, stamp());
const rejects = (promise: Promise<unknown>, pattern: RegExp) => assert.rejects(promise, (e: unknown) => pattern.test((e as Error).message));
const rejectsCode = (promise: Promise<unknown>, code: string) =>
  assert.rejects(promise, (e: unknown) => e instanceof DataError && e.code === code);

if (PHASE === "all") {
  test("init: fresh database has the current version, all tables, indexes and foreign keys ON", async () => {
    await getDatabase();
    const status = await getDatabaseStatus();
    assert.equal(status.schemaVersion, SCHEMA_VERSION);
    assert.equal(SCHEMA_VERSION, 8);
    assert.equal(status.foreignKeysEnabled, true);
    const names = (await rows<{ name: string }>("SELECT name FROM sqlite_master")).map((r) => r.name);
    for (const table of TABLES) assert.ok(names.includes(table), `missing table ${table}`);
    for (const index of ["uq_inventory_name_unit", "idx_incidents_status", "idx_victims_incident", "idx_victims_triage_status"]) {
      assert.ok(names.includes(index), `missing index ${index}`);
    }
  });

  test("init: running it again keeps the same connection and never erases records", async () => {
    await rescuer("r-init");
    const first = await getDatabase();
    const second = await getDatabase();
    assert.equal(first, second);
    assert.equal((await rows("SELECT id FROM users_rescuers WHERE id = 'r-init'")).length, 1);
    await runIntegrityChecks(first);
  });

  test("constraints: primary keys, required values, enums and ranges", async () => {
    await rescuer("r1");
    await rejects(rescuer("r1"), /UNIQUE|PRIMARY/i);
    await rejects(run("INSERT INTO users_rescuers (id, display_name, role, created_at, updated_at) VALUES ('', 'X', NULL, ?, ?)", stamp(), stamp()), /CHECK/i);
    await rejects(run("INSERT INTO users_rescuers (id, display_name, role, created_at, updated_at) VALUES ('r-blank', '   ', NULL, ?, ?)", stamp(), stamp()), /CHECK/i);
    await rejects(run("INSERT INTO users_rescuers (id, display_name, role, created_at, updated_at) VALUES ('r-time', 'X', NULL, 'yesterday', ?)", stamp()), /CHECK/i);
    await rejects(run("INSERT INTO users_rescuers (id, display_name, role, created_at, updated_at) VALUES ('r-null', NULL, NULL, ?, ?)", stamp(), stamp()), /NOT NULL/i);
    await insertIncident("i1");
    await rejects(insertIncident("i1"), /UNIQUE|PRIMARY/i);
    await rejects(insertIncident("i-bad", "WRONG"), /CHECK/i);
    await rejects(insertIncident("i-closed-no-time", "CLOSED", null), /CHECK/i);
    await rejects(insertIncident("i-open-with-time", "OPEN", stamp()), /CHECK/i);
    await insertIncident("i-closed", "CLOSED", stamp());
    await rejects(run("INSERT INTO emergency_incidents (id, title, status, reported_by, created_at, updated_at) VALUES ('i-title', ' ', 'OPEN', 'r1', ?, ?)", stamp(), stamp()), /CHECK/i);
    await insertVictim("v1");
    await rejects(insertVictim("v1"), /UNIQUE|PRIMARY/i);
    await rejects(insertVictim("v-triage", { triage: "CRITICAL" }), /CHECK/i);
    await rejects(insertVictim("v-status", { status: "LOST" }), /CHECK/i);
    await rejects(insertVictim("v-age", { age: 200 }), /CHECK/i);
    await rejects(insertVictim("v-age2", { age: -1 }), /CHECK/i);
    await rejects(insertVictim("v-notes", { notes: "x".repeat(501) }), /CHECK/i);
    await rejects(insertVictim("v-label", { label: "  " }), /CHECK/i);
    await rejects(insertVictim("v-dead", { triage: "DECEASED", status: "IN_CARE" }), /CHECK/i);
    await insertVictim("v-dead-ok", { triage: "DECEASED", status: "CLOSED" });
    await rejects(insertVictim("v-missing-care", { triage: "MISSING", status: "IN_CARE" }), /CHECK/i);
    await rejects(insertVictim("v-missing-moved", { triage: "MISSING", status: "TRANSFERRED" }), /CHECK/i);
    await insertVictim("v-missing-ok", { triage: "MISSING", status: "REGISTERED" });
    await insertVictim("v-missing-closed", { triage: "MISSING", status: "CLOSED" });
    await insertSupply("s1", "Bandages", 10);
    await rejects(insertSupply("s-neg", "Gauze", -1), /CHECK/i);
    await rejects(insertSupply("s-min", "Gauze", 1, "box", -5), /CHECK/i);
    await rejects(insertSupply("s-unit", "Gauze", 1, " "), /CHECK/i);
    await rejects(insertSupply("s-dup", "BANDAGES", 5, "BOX"), /UNIQUE/i); // same name and unit, any letter case
    await insertSupply("s-other-unit", "Bandages", 5, "roll");
  });

  test("foreign keys: real relationships are enforced, optional ones are optional, nothing cascades", async () => {
    await rejects(insertIncident("i-orphan", "OPEN", null, "no-such-rescuer"), /FOREIGN KEY/i);
    await rejects(insertVictim("v-orphan-incident", { incident: "no-such-incident" }), /FOREIGN KEY/i);
    await rejects(insertVictim("v-orphan-rescuer", { by: "no-such-rescuer" }), /FOREIGN KEY/i);
    await rejects(run("INSERT INTO inventory_supplies (id, name, quantity, unit, min_stock, updated_by, updated_at) VALUES ('s-fk', 'Water', 1, 'bottle', 0, 'ghost', ?)", stamp()), /FOREIGN KEY/i);
    await insertVictim("v-unassigned", { incident: null }); // a victim without an incident is allowed
    await insertVictim("v-assigned", { incident: "i1" });
    await rejects(run("DELETE FROM emergency_incidents WHERE id = 'i1'"), /FOREIGN KEY/i); // RESTRICT, no cascade
    await rejects(run("DELETE FROM users_rescuers WHERE id = 'r1'"), /FOREIGN KEY/i);
    assert.equal((await rows("SELECT id FROM victims_casualties WHERE id = 'v-assigned'")).length, 1);
    await run("DELETE FROM victims_casualties WHERE id = 'v-assigned'");
    await run("DELETE FROM victims_casualties WHERE id = 'v-unassigned'");
  });

  test("repositories: incidents create, read, list, update, close, reopen, delete", async () => {
    const created = await createIncident({ title: "  Bridge collapse  ", description: " Two vehicles ", reportedBy: "r1" });
    assert.equal(created.title, "Bridge collapse");
    assert.equal(created.status, "OPEN");
    assert.equal(created.closedAt, null);
    assert.match(created.createdAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    assert.deepEqual(await getIncident(created.id), created);
    assert.equal(await getIncident("nope"), null);
    await new Promise((r) => setTimeout(r, 5));
    const working = await updateIncident(created.id, { status: "IN_PROGRESS", description: null });
    assert.equal(working.status, "IN_PROGRESS");
    assert.equal(working.description, null);
    assert.notEqual(working.updatedAt, created.updatedAt);
    assert.equal(working.createdAt, created.createdAt);
    const closed = await updateIncident(created.id, { status: "CLOSED" });
    assert.ok(closed.closedAt);
    const reopened = await updateIncident(created.id, { status: "OPEN" });
    assert.equal(reopened.closedAt, null);
    assert.ok((await listIncidents({ status: "OPEN" })).some((i) => i.id === created.id));
    assert.equal((await listIncidents({ status: "CLOSED", limit: 5 })).every((i) => i.status === "CLOSED"), true);
    await rejectsCode(createIncident({ title: "  ", reportedBy: "r1" }), "invalid-input");
    await rejectsCode(createIncident({ title: "x".repeat(121), reportedBy: "r1" }), "invalid-input");
    await rejectsCode(createIncident({ title: "Ok", reportedBy: "ghost" }), "foreign-key");
    await rejectsCode(updateIncident("nope", { title: "x" }), "not-found");
    await rejectsCode(updateIncident(created.id, { status: "WRONG" as never }), "invalid-input");
    await rejectsCode(listIncidents({ limit: 0 }), "invalid-input");
    assert.equal(await deleteIncident(created.id), true);
    assert.equal(await deleteIncident(created.id), false);
  });

  test("repositories: victims with triage separate from status, optional incident, DECEASED rule", async () => {
    const incident = await createIncident({ title: "Earthquake", reportedBy: "r1" });
    const v = await createVictim({ incidentId: incident.id, label: "Unknown male", ageYears: 40, triagePriority: "IMMEDIATE", notes: "Leg injury", createdBy: "r1" });
    assert.equal(v.status, "REGISTERED");
    assert.deepEqual(await getVictim(v.id), v);
    const loose = await createVictim({ triagePriority: "DELAYED", createdBy: "r1" });
    assert.equal(loose.incidentId, null);
    assert.equal(loose.label, null);
    assert.equal((await listVictims({ incidentId: incident.id })).length, 1);
    assert.ok((await listVictims({ triagePriority: "DELAYED" })).some((x) => x.id === loose.id));
    await new Promise((r) => setTimeout(r, 5));
    const moved = await updateVictim(v.id, { status: "IN_CARE", triagePriority: "URGENT" });
    assert.equal(moved.status, "IN_CARE");
    assert.equal(moved.triagePriority, "URGENT");
    assert.notEqual(moved.updatedAt, v.updatedAt);
    assert.equal(moved.createdAt, v.createdAt);
    assert.equal(moved.createdBy, "r1");
    await rejectsCode(updateVictim(v.id, { triagePriority: "DECEASED" }), "invalid-input"); // still IN_CARE
    const dead = await updateVictim(v.id, { triagePriority: "DECEASED", status: "CLOSED" });
    assert.equal(dead.triagePriority, "DECEASED");
    assert.equal((await updateVictim(v.id, { notes: null, ageYears: null })).notes, null);
    await rejectsCode(createVictim({ triagePriority: "CRITICAL" as never, createdBy: "r1" }), "invalid-input");
    await rejectsCode(createVictim({ triagePriority: "URGENT", ageYears: 12.5, createdBy: "r1" }), "invalid-input");
    await rejectsCode(createVictim({ triagePriority: "URGENT", notes: "x".repeat(501), createdBy: "r1" }), "invalid-input");
    await rejectsCode(createVictim({ triagePriority: "URGENT", createdBy: "ghost" }), "foreign-key");
    await rejectsCode(createVictim({ triagePriority: "URGENT", incidentId: "ghost", createdBy: "r1" }), "not-found"); // checked before the insert
    await rejectsCode(updateVictim("nope", { notes: "x" }), "not-found");
    await rejectsCode(deleteIncident(incident.id), "foreign-key"); // a victim still points at it
    assert.equal(await deleteVictim(v.id), true);
    assert.equal(await deleteVictim(loose.id), true);
    assert.equal(await deleteIncident(incident.id), true);
  });

  test("repositories: inventory whole-number quantities, unique name and unit, updates", async () => {
    const s = await createSupply({ name: "  Saline  ", quantity: 12, unit: "bag", minStock: 4, updatedBy: "r1" });
    assert.equal(s.name, "Saline");
    assert.deepEqual(await getSupply(s.id), s);
    await rejectsCode(createSupply({ name: "saline", quantity: 1, unit: "BAG" }), "unique");
    await rejectsCode(createSupply({ name: "Oxygen", quantity: -1, unit: "tank" }), "invalid-input");
    await rejectsCode(createSupply({ name: "Oxygen", quantity: 1.5, unit: "tank" }), "invalid-input");
    await rejectsCode(createSupply({ name: "Oxygen", quantity: 1, unit: "tank", minStock: -1 }), "invalid-input");
    await rejectsCode(createSupply({ name: "Oxygen", quantity: 1, unit: "tank", updatedBy: "ghost" }), "foreign-key");
    await new Promise((r) => setTimeout(r, 5));
    const updated = await updateSupply(s.id, { quantity: 0 });
    assert.equal(updated.quantity, 0);
    assert.notEqual(updated.updatedAt, s.updatedAt);
    await rejectsCode(updateSupply(s.id, { quantity: -3 }), "invalid-input");
    assert.equal((await getSupply(s.id))?.quantity, 0);
    await rejectsCode(updateSupply("nope", { quantity: 1 }), "not-found");
    assert.ok((await listSupplies()).some((x) => x.id === s.id));
    assert.equal(await deleteSupply(s.id), true);
  });

  test("safety: text with SQL in it is stored as plain text and nothing is dropped", async () => {
    const evil = "x'); DROP TABLE emergency_incidents; --";
    const incident = await createIncident({ title: evil, reportedBy: "r1" });
    assert.equal((await getIncident(incident.id))?.title, evil);
    assert.equal(await count("emergency_incidents") >= 1, true);
    await deleteIncident(incident.id);
  });

  test("transactions: a failed step rolls back every step", async () => {
    const before = await count("users_rescuers");
    await assert.rejects(
      withTransaction(async (db) => {
        await db.runAsync("INSERT INTO users_rescuers (id, display_name, role, created_at, updated_at) VALUES ('r-tx', 'Tx', NULL, ?, ?)", stamp(), stamp());
        throw new Error("simulated failure after the first write");
      }),
    );
    assert.equal(await count("users_rescuers"), before);
    // profile creation writes two tables; a second device profile must leave nothing behind
    const base = { role: null, createdAt: stamp(), updatedAt: stamp() };
    await profileRepository.create({ id: "p1", displayName: "First", ...base });
    const rescuersBefore = await count("users_rescuers");
    await rejectsCode(profileRepository.create({ id: "p2", displayName: "Second", ...base }), "unique");
    assert.equal(await count("users_rescuers"), rescuersBefore);
    assert.equal((await profileRepository.get())?.id, "p1");
    const changed = await profileRepository.update("p1", { displayName: "First Edited", role: "Medic", updatedAt: stamp(5) });
    assert.equal(changed.id, "p1");
    assert.equal(changed.createdAt, base.createdAt);
    await rejectsCode(profileRepository.update("p-other", { displayName: "x", role: null, updatedAt: stamp() }), "not-found");
  });

  test("concurrency: many simultaneous calls are queued and all succeed", async () => {
    const names = Array.from({ length: 25 }, (_, i) => `Item ${i}`);
    const results = await Promise.all([
      ...names.map((name) => createSupply({ name, quantity: 1, unit: "box" })),
      listSupplies(),
      listIncidents(),
    ]);
    assert.equal(results.slice(0, 25).every((r) => (r as { id?: string }).id), true);
    assert.equal((await listSupplies({ limit: 500 })).filter((s) => s.name.startsWith("Item ")).length, 25);
  });

  test("integrity check reports a broken reference", async () => {
    const db = await getDatabase();
    await db.execAsync("PRAGMA foreign_keys = OFF");
    await db.runAsync("INSERT INTO emergency_incidents (id, title, status, reported_by, created_at, updated_at) VALUES ('i-broken', 'Broken', 'OPEN', 'ghost', ?, ?)", stamp(), stamp());
    await db.execAsync("PRAGMA foreign_keys = ON");
    await rejectsCode(runIntegrityChecks(db), "integrity");
    await db.runAsync("DELETE FROM emergency_incidents WHERE id = 'i-broken'");
    await runIntegrityChecks(db);
  });

  test("offline: the data layer has no network code", () => {
    const dir = join(__dirname, "..", "src", "data");
    for (const file of readdirSync(dir)) {
      const text = readFileSync(join(dir, file), "utf8");
      assert.doesNotMatch(text, /fetch\(|XMLHttpRequest|WebSocket|https?:\/\//, `network code in ${file}`);
    }
  });
}

if (PHASE === "write") {
  test("restart: write records", async () => {
    await profileRepository.create({ id: "persist-p", displayName: "Persist", role: null, createdAt: stamp(), updatedAt: stamp() });
    const incident = await createIncident({ title: "Persisted incident", reportedBy: "persist-p" });
    await createVictim({ incidentId: incident.id, triagePriority: "URGENT", createdBy: "persist-p" });
    await createSupply({ name: "Persisted supply", quantity: 7, unit: "box", updatedBy: "persist-p" });
    const names = (await rows<{ name: string }>("SELECT name FROM sqlite_master")).map((r) => r.name).sort();
    console.log("SCHEMA_OBJECTS=" + JSON.stringify(names));
  });
}
if (PHASE === "read") {
  test("restart: a new process finds the records, the same version and no duplicate schema objects", async () => {
    assert.equal((await profileRepository.get())?.id, "persist-p");
    assert.equal((await listIncidents()).length, 1);
    assert.equal((await listVictims()).length, 1);
    assert.equal((await listSupplies())[0].quantity, 7);
    assert.equal((await getDatabaseStatus()).schemaVersion, SCHEMA_VERSION);
    const names = (await rows<{ name: string }>("SELECT name FROM sqlite_master")).map((r) => r.name).sort();
    assert.equal(JSON.stringify(names), process.env.EXPECTED_OBJECTS);
    assert.equal(new Set(names).size, names.length);
  });
}
