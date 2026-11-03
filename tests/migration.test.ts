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
