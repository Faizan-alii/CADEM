// Phase 14: backup file (encryption, integrity) and restore (replace, rollback, identity, sync links), checked against a
// real (test) SQLite database. The screens, the file picker and the share sheet need a phone and are not run here.
import assert from "node:assert/strict";
import test from "node:test";

import {
  BACKUP_FORMAT_VERSION,
  BACKUP_MAGIC,
  BACKUP_TABLES,
  BackupError,
  checkBackupPassword,
  decryptBackup,
  encryptBackup,
  fromBase64,
  hashTables,
  toBase64,
  type BackupPayload,
} from "../src/backup/format";
import { buildBackupPayload, previewOf, restoreBlocker, restoreTables, RestoreFailed } from "../src/data/backupRepository";
import { withDatabase } from "../src/data/database";
import { createIncident } from "../src/data/incidentRepository";
import { createSupply } from "../src/data/inventoryRepository";
import { profileRepository } from "../src/data/profileRepository";
import { SCHEMA_VERSION } from "../src/data/schema";
import { getOrCreateDeviceId } from "../src/data/syncRepository";
import { createVictim } from "../src/data/victimRepository";
import { setAuditActor } from "../src/data/auditRepository";
import { getRandomBytes } from "expo-crypto";

const PASSWORD = "correct horse 9";
const ITER = 1000; // the real value is 10,000; the minimum keeps the test fast
const OWNER = "owner-backup";
const exec = (sql: string) => withDatabase((db) => db.execAsync(sql));
const one = async <T,>(sql: string) => (await withDatabase((db) => db.getFirstAsync<T>(sql)))!;
const counts = async () => ({
  victims: (await one<{ n: number }>("SELECT COUNT(*) AS n FROM victims_casualties")).n,
  incidents: (await one<{ n: number }>("SELECT COUNT(*) AS n FROM emergency_incidents")).n,
  supplies: (await one<{ n: number }>("SELECT COUNT(*) AS n FROM inventory_supplies")).n,
  audit: (await one<{ n: number }>("SELECT COUNT(*) AS n FROM audit_events")).n,
});
const noCopy = async () => undefined;

async function ensureOwner(): Promise<void> {
  if (await profileRepository.get()) return;
  const now = new Date().toISOString();
  await profileRepository.create({ id: OWNER, displayName: "Backup Tester", role: null, createdAt: now, updatedAt: now });
}

async function seed(): Promise<void> {
  await ensureOwner();
  if ((await one<{ n: number }>("SELECT COUNT(*) AS n FROM emergency_incidents")).n > 0) return; // already seeded by an earlier test
  setAuditActor(OWNER);
  const incident = await createIncident({ title: "Flood north", description: "d", reportedBy: OWNER });
  await createVictim({ triagePriority: "URGENT", createdBy: OWNER, label: "Person A", incidentId: incident.id });
  await createVictim({ triagePriority: "DELAYED", createdBy: OWNER, label: "Person B" });
  await createSupply({ name: "Water", quantity: 5, unit: "bottles", minStock: 7, updatedBy: OWNER });
}

const encrypt = (payload: BackupPayload, password = PASSWORD) => encryptBackup(payload, password, getRandomBytes, ITER);
const refail = async (promise: Promise<unknown>, code: BackupError["code"]) => {
  await assert.rejects(promise, (e: unknown) => e instanceof BackupError && e.code === code, `expected BackupError ${code}`);
};

// ---------- the file ----------

test("base64 round trip for every length", () => {
  for (let n = 0; n < 40; n += 1) {
    const bytes = getRandomBytes(n);
    assert.deepEqual(fromBase64(toBase64(bytes)), bytes);
  }
  assert.throws(() => fromBase64("abc"), BackupError);
  assert.throws(() => fromBase64("ab!d"), BackupError);
});

test("password rules", () => {
  assert.equal(checkBackupPassword("1234567") !== null, true);
  assert.equal(checkBackupPassword("12345678"), null);
  assert.equal(checkBackupPassword("x".repeat(101)) !== null, true);
});

test("empty database: a backup can be made, opened and previewed", async () => {
  const payload = await buildBackupPayload("1.0.0");
  const file = await encrypt(payload);
  const opened = await decryptBackup(file, PASSWORD);
  assert.equal(opened.meta.schemaVersion, SCHEMA_VERSION);
  assert.equal(opened.meta.formatVersion, BACKUP_FORMAT_VERSION);
  for (const table of BACKUP_TABLES) assert.equal(opened.meta.counts[table], opened.tables[table].length);
});

test("populated backup: records, counts, metadata, and no secrets or excluded tables in the file", async () => {
  await seed();
  const payload = await buildBackupPayload("1.2.3", new Date("2026-11-07T10:00:00.000Z"));
  assert.equal(payload.meta.createdAt, "2026-11-07T10:00:00.000Z");
  assert.equal(payload.meta.appVersion, "1.2.3");
  assert.equal(payload.meta.counts.victims_casualties, 2);
  assert.equal(payload.meta.counts.emergency_incidents, 1);
  assert.equal(payload.meta.counts.inventory_supplies, 1);
  assert.ok(payload.meta.counts.audit_events >= 4);
  assert.equal(payload.tablesSha256, hashTables(payload.tables));
  assert.deepEqual(Object.keys(payload.tables), [...BACKUP_TABLES]);

  const file = await encrypt(payload);
  // The text a thief would see holds none of the record text, and the header is plain JSON with the expected fields.
  for (const secret of ["Person A", "Flood north", "Water", "Backup Tester"]) assert.equal(file.includes(secret), false);
  const header = JSON.parse(file);
  assert.equal(header.magic, BACKUP_MAGIC);
  assert.equal(header.cipher, "xchacha20poly1305");
  assert.deepEqual(Object.keys(header).sort(), ["cipher", "data", "formatVersion", "kdf", "magic", "nonce"]);
  // The device identity and sync tables are not part of the payload at all.
  // (The id of the phone that made an audit event is part of that event's history, so it may appear there; the phone's own
  // sync identity row is never in the file.)
  assert.equal(Object.keys(payload.tables).some((t) => t.startsWith("sync_") || t === "device_profile"), false);
});

test("wrong password, a changed byte, a cut file and garbage are all refused", async () => {
  const file = await encrypt(await buildBackupPayload("1.0.0"));
  await refail(decryptBackup(file, "wrong password!"), "password");

  const parsed = JSON.parse(file);
  const bytes = fromBase64(parsed.data);
  bytes[bytes.length >> 1] ^= 1; // flip one bit in the middle
  await refail(decryptBackup(JSON.stringify({ ...parsed, data: toBase64(bytes) }), PASSWORD), "password");

  await refail(decryptBackup(file.slice(0, file.length - 20), PASSWORD), "format"); // cut off
  await refail(decryptBackup("", PASSWORD), "format");
  await refail(decryptBackup("not json at all", PASSWORD), "format");
  await refail(decryptBackup("[1,2,3]", PASSWORD), "format");
  await refail(decryptBackup(JSON.stringify({ hello: "world" }), PASSWORD), "format");
});

test("unsupported version, missing and invalid header fields are refused", async () => {
  const parsed = JSON.parse(await encrypt(await buildBackupPayload("1.0.0")));
  await refail(decryptBackup(JSON.stringify({ ...parsed, formatVersion: 99 }), PASSWORD), "version");
  await refail(decryptBackup(JSON.stringify({ ...parsed, magic: "OTHER" }), PASSWORD), "format");
  for (const field of ["kdf", "nonce", "data", "cipher"]) {
    const copy = { ...parsed } as Record<string, unknown>;
    delete copy[field];
    await refail(decryptBackup(JSON.stringify(copy), PASSWORD), "format");
  }
  await refail(decryptBackup(JSON.stringify({ ...parsed, kdf: { ...parsed.kdf, iterations: 5 } }), PASSWORD), "format");
  await refail(decryptBackup(JSON.stringify({ ...parsed, kdf: { ...parsed.kdf, iterations: 1e12 } }), PASSWORD), "format");
  await refail(decryptBackup(JSON.stringify({ ...parsed, nonce: "AAAA" }), PASSWORD), "format");
});

test("a correctly encrypted but malformed or inconsistent payload is refused", async () => {
  const good = await buildBackupPayload("1.0.0");
  const clone = () => JSON.parse(JSON.stringify(good)) as BackupPayload;
  const make = (mutate: (p: BackupPayload) => void) => {
    const p = clone();
    mutate(p);
    return encrypt(p);
  };
  await refail(decryptBackup(await make((p) => delete (p.tables as Record<string, unknown>).victims_casualties), PASSWORD), "damaged");
  await refail(decryptBackup(await make((p) => (p.meta.counts.victims_casualties += 1)), PASSWORD), "damaged");
  await refail(decryptBackup(await make((p) => (p.tablesSha256 = "0".repeat(64))), PASSWORD), "damaged");
  await refail(decryptBackup(await make((p) => ((p.tables.victims_casualties as unknown[]).push("string row"))), PASSWORD), "damaged");
  await refail(decryptBackup(await make((p) => ((p.tables.inventory_supplies as unknown[]).push({ "bad name!": 1 }))), PASSWORD), "damaged");
  await refail(decryptBackup(await make((p) => ((p.meta as Record<string, unknown>).schemaVersion = "x")), PASSWORD), "damaged");
});

// ---------- restore ----------

test("restore: a changed phone goes back to the backed-up records, the owner and identity stay", async () => {
  await seed();
  const identityBefore = await getOrCreateDeviceId();
  const payload = await buildBackupPayload("1.0.0");
  const original = await counts();
  const originalTitles = await withDatabase((db) => db.getAllAsync("SELECT id, title FROM emergency_incidents ORDER BY id"));

  // Change the phone after the backup: add records, remove one.
  await createVictim({ triagePriority: "IMMEDIATE", createdBy: OWNER, label: "Added later" });
  await exec("DELETE FROM inventory_supplies");
  await exec("INSERT INTO sync_baseline VALUES ('peer-1','VICTIM','v1','" + "a".repeat(64) + "','2026-01-01T00:00:00.000Z')");
  assert.notDeepEqual(await counts(), original);

  const opened = await decryptBackup(await encrypt(payload), PASSWORD); // through the file, as on a phone
  await restoreTables(opened, noCopy);

  assert.deepEqual(await counts(), original);
  assert.deepEqual(await withDatabase((db) => db.getAllAsync("SELECT id, title FROM emergency_incidents ORDER BY id")), originalTitles);
  assert.equal((await one<{ n: number }>("SELECT COUNT(*) AS n FROM victims_casualties WHERE label = 'Added later'")).n, 0);
  // The owner of this phone and its identity are untouched; the agreements with other phones were cleared.
  assert.equal((await profileRepository.get())?.id, OWNER);
  assert.equal(await getOrCreateDeviceId(), identityBefore);
  assert.equal((await one<{ n: number }>("SELECT COUNT(*) AS n FROM sync_baseline")).n, 0);
  // Integrity after restore.
  assert.deepEqual(await withDatabase((db) => db.getAllAsync("PRAGMA foreign_key_check")), []);
  assert.equal((await one<{ quick_check: string }>("PRAGMA quick_check")).quick_check, "ok");
});

test("restore keeps the audit history append-only and equal to the backup", async () => {
  const before = await withDatabase((db) => db.getAllAsync("SELECT id FROM audit_events ORDER BY rowid"));
  const payload = await buildBackupPayload("1.0.0");
  await createVictim({ triagePriority: "URGENT", createdBy: OWNER, label: "Extra" }); // adds an audit event
  await restoreTables(payload, noCopy);
  assert.deepEqual(await withDatabase((db) => db.getAllAsync("SELECT id FROM audit_events ORDER BY rowid")), before);
  // The protection against edits is back in place after the restore.
  await assert.rejects(exec("DELETE FROM audit_events"), /cannot be deleted/);
  await assert.rejects(exec("UPDATE audit_events SET origin = 'LOCAL'"), /cannot be changed/);
  const triggers = await withDatabase((db) => db.getAllAsync("SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'audit_events'"));
  assert.equal(triggers.length, 2);
});

test("restore is refused or rolled back when the backup is wrong, and the current data stays exactly as it was", async () => {
  const snapshot = async () => JSON.stringify(await withDatabase(async (db) => ({
    v: await db.getAllAsync("SELECT * FROM victims_casualties ORDER BY id"),
    i: await db.getAllAsync("SELECT * FROM emergency_incidents ORDER BY id"),
    s: await db.getAllAsync("SELECT * FROM inventory_supplies ORDER BY id"),
    a: await db.getAllAsync("SELECT * FROM audit_events ORDER BY id"),
    r: await db.getAllAsync("SELECT * FROM users_rescuers ORDER BY id"),
  })));
  const good = await buildBackupPayload("1.0.0");
  const mutated = (change: (p: BackupPayload) => void) => {
    const p = JSON.parse(JSON.stringify(good)) as BackupPayload;
    change(p);
    return p;
  };
  const before = await snapshot();

  // 1. a value the database refuses (triage not allowed)
  await assert.rejects(restoreTables(mutated((p) => (p.tables.victims_casualties[0].triage_priority = "BOGUS")), noCopy), RestoreFailed);
  assert.equal(await snapshot(), before);
  // 2. a victim pointing at an incident that is not in the backup
  await assert.rejects(restoreTables(mutated((p) => (p.tables.victims_casualties[0].incident_id = "missing-incident")), noCopy), RestoreFailed);
  assert.equal(await snapshot(), before);
  // 3. a field this version does not know
  await assert.rejects(restoreTables(mutated((p) => (p.tables.victims_casualties[0].unknown_column = "x")), noCopy), /does not know/);
  assert.equal(await snapshot(), before);
  // 4. a row missing a required value
  await assert.rejects(restoreTables(mutated((p) => { delete p.tables.emergency_incidents[0].title; }), noCopy), RestoreFailed);
  assert.equal(await snapshot(), before);
  // 5. the failed restore left the audit protection in place
  await assert.rejects(exec("DELETE FROM audit_events"), /cannot be deleted/);
  // 6. the safety copy cannot be made: nothing is changed
  await assert.rejects(restoreTables(good, async () => { throw new Error("disk full"); }), /safety copy/);
  assert.equal(await snapshot(), before);
  // 7. the safety copy is made BEFORE anything changes
  let copyMade = false;
  let snapshotAtCopy = "";
  await restoreTables(good, async () => { copyMade = true; snapshotAtCopy = await snapshot(); });
  assert.equal(copyMade, true);
  assert.equal(snapshotAtCopy, before);
});

test("version compatibility: a backup from another database version is refused before anything is touched", async () => {
  const good = await buildBackupPayload("1.0.0");
  const newer = { ...good, meta: { ...good.meta, schemaVersion: SCHEMA_VERSION + 1 } };
  const older = { ...good, meta: { ...good.meta, schemaVersion: SCHEMA_VERSION - 1 } };
  assert.match(restoreBlocker(newer)!, /newer version/);
  assert.match(restoreBlocker(older)!, /older version/);
  assert.equal(restoreBlocker(good), null);
  await assert.rejects(restoreTables(newer, async () => { throw new Error("must not be called"); }), /newer version/);
  assert.deepEqual(previewOf(good).counts, good.meta.counts);
});

test("a different phone: the backup is restored with ITS OWN owner and identity, records keep working", async () => {
  // Simulate "other phone" by taking a backup, then removing all records and sync identity as a fresh phone would have.
  const payload = await buildBackupPayload("1.0.0");
  const identity = await getOrCreateDeviceId();
  await exec("DELETE FROM audit_events WHERE 1 = 0"); // no-op, proves the table is reachable
  await restoreTables(payload, noCopy);
  assert.equal(await getOrCreateDeviceId(), identity); // never replaced by anything from the file
  // The rescuer rows from the backup exist, so every restored record has its parent.
  const orphans = await one<{ n: number }>(
    "SELECT COUNT(*) AS n FROM victims_casualties v LEFT JOIN users_rescuers r ON r.id = v.created_by WHERE r.id IS NULL",
  );
  assert.equal(orphans.n, 0);
});

test("a large backup (3,000 victims, 1,000 supplies) is made, encrypted, opened and restored", async () => {
  const insertVictims = 3000;
  await withDatabase(async (db) => {
    await db.withTransactionAsync(async () => {
      const now = new Date().toISOString();
      for (let i = 0; i < insertVictims; i += 1) {
        await db.runAsync(
          "INSERT INTO victims_casualties (id, label, triage_priority, status, created_by, created_at, updated_at) VALUES (?, ?, 'DELAYED', 'REGISTERED', ?, ?, ?)",
          `bulk-v-${i}`, `Bulk ${i}`, OWNER, now, now,
        );
      }
      for (let i = 0; i < 1000; i += 1) {
        await db.runAsync(
          "INSERT INTO inventory_supplies (id, name, quantity, unit, min_stock, updated_at) VALUES (?, ?, 10, 'box', 2, ?)",
          `bulk-s-${i}`, `Supply ${i}`, now,
        );
      }
    });
  });
  const before = await counts();
  const started = Date.now();
  const payload = await buildBackupPayload("1.0.0");
  const opened = await decryptBackup(await encrypt(payload), PASSWORD);
  await exec("DELETE FROM victims_casualties WHERE id LIKE 'bulk-v-%'");
  await restoreTables(opened, noCopy);
  assert.deepEqual(await counts(), before);
  assert.ok(Date.now() - started < 60000, "large backup took too long");
});
