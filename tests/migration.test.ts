import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

import { getDatabase, getDatabaseStatus, withDatabase } from "../src/data/database";
import { DataError } from "../src/data/errors";
import { createIncident } from "../src/data/incidentRepository";
import { profileRepository } from "../src/data/profileRepository";
import { MIGRATIONS, SCHEMA_VERSION } from "../src/data/schema";

// Migration 1 shipped in Phase 03. If this hash changes, a shipped migration was edited.
const MIGRATION_1_SHA256 = "3b3c2b9d70720abb67284c7744667cd2264a6bff809f50ad1139a3bd76b0df05";
const PHASE = process.env.PHASE ?? "guard";
const FILE = process.env.TEST_DB_FILE ?? "";
const PROFILE = {
  id: "11111111-2222-4333-8444-555555555555",
  displayName: "Test Rescuer",
  role: "Medic",
  createdAt: "2026-10-11T08:00:00.123Z",
  updatedAt: "2026-10-11T09:30:00.456Z",
};

// Builds a database exactly as Phase 03 left it: schema version 1 and (optionally) one profile.
function seedPhase03(profile: { id: string; displayName: string; role: string | null; createdAt: string; updatedAt: string } | null) {
  const engine = new DatabaseSync(FILE);
  engine.exec(MIGRATIONS[0].sql);
  engine.exec("PRAGMA user_version = 1");
  if (profile) {
    engine
      .prepare("INSERT INTO local_profile (slot, id, display_name, role, created_at, updated_at) VALUES (1, ?, ?, ?, ?, ?)")
      .run(profile.id, profile.displayName, profile.role, profile.createdAt, profile.updatedAt);
  }
  engine.close();
}
function inspect<T>(sql: string): T[] {
  const engine = new DatabaseSync(FILE);
  const result = engine.prepare(sql).all().map((r) => ({ ...r }) as T);
  engine.close();
  return result;
}

if (PHASE === "guard") {
  test("shipped migration 1 is unchanged", () => {
    assert.equal(createHash("sha256").update(MIGRATIONS[0].sql).digest("hex"), MIGRATION_1_SHA256);
  });
}
// A database exactly as Phase 08 left it (version 3) with victims of every triage priority and a link to an incident.
const V3_RESCUER = "rescuer-v3-0001";
const V3_TIME = "2026-05-01T10:00:00.000Z";
if (PHASE === "seed-v3") {
  test("seed: version 3 database with victims", () => {
    const engine = new DatabaseSync(FILE);
    for (const migration of MIGRATIONS.slice(0, 3)) engine.exec(migration.sql);
    engine.exec("PRAGMA user_version = 3");
    engine.prepare("INSERT INTO users_rescuers (id, display_name, role, created_at, updated_at) VALUES (?, 'Old Medic', NULL, ?, ?)").run(V3_RESCUER, V3_TIME, V3_TIME);
    engine.prepare("INSERT INTO emergency_incidents (id, title, description, status, reported_by, created_at, updated_at, closed_at) VALUES ('inc-v3', 'Old incident', NULL, 'OPEN', ?, ?, ?, NULL)").run(V3_RESCUER, V3_TIME, V3_TIME);
    const insert = engine.prepare("INSERT INTO victims_casualties (id, incident_id, label, age_years, triage_priority, status, notes, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
    insert.run("vic-v3-1", "inc-v3", "Old Immediate", 40, "IMMEDIATE", "IN_CARE", "note one", V3_RESCUER, V3_TIME, V3_TIME);
    insert.run("vic-v3-2", null, "Old Urgent", null, "URGENT", "REGISTERED", null, V3_RESCUER, V3_TIME, V3_TIME);
    insert.run("vic-v3-3", null, "Old Delayed", 7, "DELAYED", "TRANSFERRED", "x", V3_RESCUER, V3_TIME, V3_TIME);
    insert.run("vic-v3-4", "inc-v3", null, null, "DECEASED", "CLOSED", null, V3_RESCUER, V3_TIME, V3_TIME);
    engine.close();
  });
}
if (PHASE === "migrate-v3") {
  test("migration 3 to 4 keeps every victim and its link, adds area and MISSING, and keeps the rules", async () => {
    const before = inspect<Record<string, unknown>>("SELECT * FROM victims_casualties ORDER BY id");
    assert.equal(before.length, 4);
    assert.equal((await getDatabaseStatus()).schemaVersion, SCHEMA_VERSION);
    assert.equal((await getDatabaseStatus()).foreignKeysEnabled, true);
    const after = inspect<Record<string, unknown>>("SELECT * FROM victims_casualties ORDER BY id");
    assert.equal(after.length, 4, "no victim was lost");
    // Migration 5 (audit trail) only adds an empty, append-only table; the old victims got no invented history.
    assert.equal(inspect<{ n: number }>("SELECT COUNT(*) AS n FROM audit_events")[0].n, 0);
    assert.equal(inspect("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'audit_events_no_%'").length, 2);
    // Migration 6 (alerts) also only adds an empty table with its one-open-episode index; no alert is invented for old records.
    assert.equal(inspect<{ n: number }>("SELECT COUNT(*) AS n FROM alert_states")[0].n, 0);
    assert.equal(inspect("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'uq_alert_open'").length, 1);
    // Migration 7 (cloud link) only adds an empty table: an old phone is not linked to any cloud account.
    assert.equal(inspect<{ n: number }>("SELECT COUNT(*) AS n FROM cloud_link")[0].n, 0);
    for (let i = 0; i < before.length; i += 1) {
      assert.deepEqual({ ...after[i], area: undefined }, { ...before[i], area: undefined }, `victim ${String(before[i].id)} is unchanged`);
      assert.strictEqual(after[i].area, null, "existing victims have no area");
    }
    const idx = inspect<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'victims_casualties' AND name LIKE 'idx_%'").map((r) => r.name).sort();
    assert.deepEqual(idx, ["idx_victims_created", "idx_victims_incident", "idx_victims_triage_status", "idx_victims_updated"]);
    assert.equal(inspect("SELECT name FROM sqlite_master WHERE name = 'victims_casualties_new'").length, 0, "no temporary table is left");
    assert.equal(inspect("PRAGMA foreign_key_check").length, 0);
    assert.equal(inspect("SELECT id FROM emergency_incidents").length, 1, "other tables are untouched");

    // the new rules work on the migrated table, through the normal repository
    const { createVictim, getVictim, updateVictim } = await import("../src/data/victimRepository");
    const missing = await createVictim({ label: "New missing", area: "Camp 1", triagePriority: "MISSING", incidentId: "inc-v3", createdBy: V3_RESCUER });
    assert.equal((await getVictim(missing.id))?.area, "Camp 1");
    await assert.rejects(createVictim({ label: "bad", triagePriority: "MISSING", status: "IN_CARE", createdBy: V3_RESCUER }), (e: unknown) => e instanceof DataError && e.code === "invalid-input");
    await assert.rejects(withDatabase((db) => db.runAsync("UPDATE victims_casualties SET triage_priority = 'MISSING' WHERE id = 'vic-v3-1'")), /CHECK/i); // still IN_CARE
    const found = await updateVictim("vic-v3-1", { area: "Gate 3" });
    assert.equal(found.triagePriority, "IMMEDIATE");
    assert.equal(found.incidentId, "inc-v3");
    // a deceased record still cannot be in care, as before
    await assert.rejects(updateVictim("vic-v3-4", { status: "IN_CARE" }), (e: unknown) => e instanceof DataError && e.code === "invalid-input");
  });
}
if (PHASE === "seed-profile") test("seed: Phase 03 database with a profile", () => seedPhase03(PROFILE));
if (PHASE === "seed-empty") test("seed: Phase 03 database without a profile", () => seedPhase03(null));
if (PHASE === "seed-bad") {
  test("seed: Phase 03 database whose profile has a malformed timestamp", () =>
    seedPhase03({ ...PROFILE, createdAt: "t1", updatedAt: "t1" }));
}

if (PHASE === "migrate-profile") {
  test("migration 1 to 2 keeps the profile: same id, name, role and timestamps", async () => {
    assert.deepEqual(await profileRepository.get(), PROFILE);
    assert.equal((await getDatabaseStatus()).schemaVersion, SCHEMA_VERSION);
    assert.equal((await getDatabaseStatus()).foreignKeysEnabled, true);
    const rescuers = await withDatabase((db) => db.getAllAsync<{ id: string }>("SELECT id FROM users_rescuers"));
    assert.deepEqual(rescuers.map((r) => r.id), [PROFILE.id]);
    const link = await withDatabase((db) => db.getAllAsync<{ rescuer_id: string }>("SELECT rescuer_id FROM device_profile"));
    assert.deepEqual(link.map((r) => r.rescuer_id), [PROFILE.id]);
    // the old table is kept untouched, so nothing can be lost
    const legacy = await withDatabase((db) => db.getAllAsync<{ id: string }>("SELECT id FROM local_profile"));
    assert.deepEqual(legacy.map((r) => r.id), [PROFILE.id]);
    // the migrated profile works as an owner of new records
    const incident = await createIncident({ title: "After migration", reportedBy: PROFILE.id });
    assert.equal(incident.reportedBy, PROFILE.id);
    // still only one profile, and a second one is refused
    await assert.rejects(
      profileRepository.create({ id: "other", displayName: "Other", role: null, createdAt: PROFILE.createdAt, updatedAt: PROFILE.createdAt }),
      (e: unknown) => e instanceof DataError && e.code === "unique",
    );
  });
}
if (PHASE === "migrate-again") {
  test("opening the migrated database again changes nothing", async () => {
    assert.deepEqual(await profileRepository.get(), PROFILE);
    assert.equal((await getDatabaseStatus()).schemaVersion, SCHEMA_VERSION);
    const names = await withDatabase((db) => db.getAllAsync<{ name: string }>("SELECT name FROM sqlite_master"));
    assert.equal(new Set(names.map((n) => n.name)).size, names.length);
    assert.equal((await withDatabase((db) => db.getAllAsync("SELECT id FROM users_rescuers"))).length, 1);
    assert.equal((await withDatabase((db) => db.getAllAsync("SELECT id FROM emergency_incidents"))).length, 1);
  });
}
if (PHASE === "migrate-empty") {
  test("migration with no profile copies nothing and the app still starts at setup", async () => {
    assert.equal(await profileRepository.get(), null);
    assert.equal((await getDatabaseStatus()).schemaVersion, SCHEMA_VERSION);
    assert.equal((await withDatabase((db) => db.getAllAsync("SELECT id FROM users_rescuers"))).length, 0);
  });
}
if (PHASE === "migrate-bad") {
  test("a failing migration is rolled back completely, reported clearly, and not cached", async () => {
    const attempt = () => getDatabase();
    for (let i = 0; i < 2; i += 1) {
      await assert.rejects(attempt(), (e: unknown) => e instanceof DataError && e.code === "migration");
    }
    assert.equal(inspect<{ user_version: number }>("PRAGMA user_version")[0].user_version, 1);
    assert.equal(inspect("SELECT id FROM local_profile").length, 1);
    assert.equal(inspect("SELECT name FROM sqlite_master WHERE name IN ('users_rescuers', 'device_profile', 'victims_casualties')").length, 0);
  });
}
