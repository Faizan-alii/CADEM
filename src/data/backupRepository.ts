import {
  BACKUP_FORMAT_VERSION,
  BACKUP_TABLES,
  hashTables,
  type BackupPayload,
  type BackupTable,
  type BackupTables,
  type Row,
} from "../backup/format";
import { toDataError } from "./errors";
import { withDatabase, withTransaction } from "./database";
import { SCHEMA_VERSION } from "./schema";

// Reading the data for a backup and putting a backup back. The file format, encryption and password live in
// src/backup/format.ts; this file only talks to the database.
//
// RESTORE IS A FULL REPLACEMENT of the records listed in BACKUP_TABLES. It happens in ONE transaction: if anything fails
// (a row the database refuses, a broken reference, a count that does not match) the whole transaction is rolled back and
// the phone keeps exactly the data it had. No merge by name or partial guess is attempted.

export type BackupPreview = { schemaVersion: number; createdAt: string; appVersion: string; counts: Record<BackupTable, number> };

export async function readBackupTables(): Promise<BackupTables> {
  try {
    // One read transaction, so the backup is a consistent picture even if records change while it is being made.
    return await withTransaction(async (db) => {
      const tables = {} as BackupTables;
      for (const table of BACKUP_TABLES) {
        tables[table] = await db.getAllAsync<Row>(`SELECT * FROM ${table} ORDER BY rowid`);
      }
      return tables;
    });
  } catch (error) {
    throw toDataError(error);
  }
}

export async function buildBackupPayload(appVersion: string, now: Date = new Date()): Promise<BackupPayload> {
  const tables = await readBackupTables();
  const counts = {} as Record<BackupTable, number>;
  for (const table of BACKUP_TABLES) counts[table] = tables[table].length;
  return {
    meta: { formatVersion: BACKUP_FORMAT_VERSION, schemaVersion: SCHEMA_VERSION, appVersion, createdAt: now.toISOString(), counts },
    tables,
    tablesSha256: hashTables(tables),
  };
}

// Why a backup cannot be restored here (null = it can). A different database version is refused on purpose: columns may
// differ, and guessing would risk a half-correct restore.
export function restoreBlocker(payload: BackupPayload): string | null {
  if (payload.meta.schemaVersion > SCHEMA_VERSION) {
    return "This backup comes from a newer version of CADEM. Update CADEM on this phone first.";
  }
  if (payload.meta.schemaVersion < SCHEMA_VERSION) {
    return "This backup comes from an older version of CADEM that this version cannot restore. Make a new backup with the older app, or sync the records instead.";
  }
  return null;
}

export function previewOf(payload: BackupPayload): BackupPreview {
  return { schemaVersion: payload.meta.schemaVersion, createdAt: payload.meta.createdAt, appVersion: payload.meta.appVersion, counts: payload.meta.counts };
}

export class RestoreFailed extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "RestoreFailed";
  }
}

type Column = { name: string };

// Puts the backup in place of the local records. `makeSafetyCopy` runs FIRST (a full copy of the current database into
// a second file); if it fails nothing is changed. The owner of this phone (device_profile) is never touched, so the
// logged-in person still exists afterwards. The phone keeps its own device identity (sync_device is not in a backup),
// and the agreements with other phones (sync_baseline) are cleared, so the next sync compares records again instead of
// trusting agreements that no longer match the restored data.
export async function restoreTables(payload: BackupPayload, makeSafetyCopy: () => Promise<void>): Promise<void> {
  const blocker = restoreBlocker(payload);
  if (blocker) throw new RestoreFailed(blocker);

  try {
    await makeSafetyCopy();
  } catch (error) {
    throw new RestoreFailed("Could not save a safety copy of the current data, so nothing was changed.", { cause: error });
  }

  try {
    await withTransaction(async (db) => {
      // 1. Only columns the table really has may be written (a backup cannot smuggle in anything else).
      const columns = {} as Record<BackupTable, Set<string>>;
      for (const table of BACKUP_TABLES) {
        const info = await db.getAllAsync<Column>(`PRAGMA table_info(${table})`);
        columns[table] = new Set(info.map((c) => c.name));
        for (const row of payload.tables[table]) {
          for (const name of Object.keys(row)) {
            if (!columns[table].has(name)) throw new RestoreFailed("The backup contains a field this version does not know.");
          }
        }
      }

      // 2. Remove the current records, children before parents. The audit history is append-only (triggers refuse
      // delete), so its triggers are taken out and put back exactly as they were, inside this same transaction.
      const triggers = await db.getAllAsync<{ name: string; sql: string }>(
        "SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'audit_events'",
      );
      for (const trigger of triggers) await db.execAsync(`DROP TRIGGER ${trigger.name}`);
      await db.execAsync("DELETE FROM audit_events");
      await db.execAsync("DELETE FROM victims_casualties");
      await db.execAsync("DELETE FROM emergency_incidents");
      await db.execAsync("DELETE FROM inventory_supplies");
      // The owner of this phone stays; every other rescuer is replaced by the backup's.
      await db.execAsync("DELETE FROM users_rescuers WHERE id NOT IN (SELECT rescuer_id FROM device_profile)");
      await db.execAsync("DELETE FROM sync_baseline");
      // The audit rows are replaced, so "uploaded up to row N" would point at the wrong rows. Start again; the cloud
      // ignores events it already has (same id), so nothing is duplicated.
      await db.execAsync("UPDATE cloud_link SET audit_uploaded_rowid = 0");

      // 3. Put the backup in, parents first. The database's own CHECK rules and foreign keys judge every row.
      for (const table of BACKUP_TABLES) {
        for (const row of payload.tables[table]) {
          const names = Object.keys(row);
          const verb = table === "users_rescuers" ? "INSERT OR IGNORE" : "INSERT";
          await db.runAsync(
            `${verb} INTO ${table} (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")})`,
            ...names.map((name) => row[name]),
          );
        }
      }
      for (const trigger of triggers) await db.execAsync(trigger.sql);

      // 4. Check the result before it is allowed to stay.
      const broken = await db.getAllAsync("PRAGMA foreign_key_check");
      if (broken.length > 0) throw new RestoreFailed("The backup has records that point to missing records.");
      for (const table of BACKUP_TABLES) {
        if (table === "users_rescuers") continue; // the owner row may already exist, so the count can differ legitimately
        const row = await db.getFirstAsync<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`);
        if (row?.n !== payload.tables[table].length) throw new RestoreFailed("The restored record counts do not match the backup.");
      }
    });
  } catch (error) {
    if (error instanceof RestoreFailed) throw error;
    // The database refused a record (for example a value outside the allowed range). Everything was rolled back.
    throw new RestoreFailed("The backup contains records this version cannot accept. Your current data was not changed.", { cause: error });
  }

  // 5. Final health check on the live database (read only).
  try {
    await withDatabase(async (db) => {
      const quick = await db.getAllAsync<{ quick_check: string }>("PRAGMA quick_check");
      if (quick.length !== 1 || quick[0].quick_check !== "ok") throw new Error("quick_check");
    });
  } catch (error) {
    throw new RestoreFailed("The restored data did not pass the final check. Use the safety copy to recover.", { cause: error });
  }
}
