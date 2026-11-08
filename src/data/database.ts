import * as SQLite from "expo-sqlite";

import { DataError, toDataError } from "./errors";
import { DATABASE_NAME, MIGRATIONS, SCHEMA_VERSION } from "./schema";

type Database = SQLite.SQLiteDatabase;

let databasePromise: Promise<Database> | null = null;

// Opens the local database once, turns on foreign keys, brings the schema up to date and runs
// integrity checks. A failed attempt is not cached, so a retry can succeed. Never destructive.
export function getDatabase(): Promise<Database> {
  if (!databasePromise) {
    databasePromise = openAndMigrate().catch((error: unknown) => {
      databasePromise = null;
      throw error;
    });
  }
  return databasePromise;
}

async function openAndMigrate(): Promise<Database> {
  let db: Database;
  try {
    db = await SQLite.openDatabaseAsync(DATABASE_NAME);
    // Foreign keys are off by default in SQLite and must be switched on for every connection.
    await db.execAsync("PRAGMA foreign_keys = ON");
    const setting = await db.getFirstAsync<{ foreign_keys: number }>("PRAGMA foreign_keys");
    if (setting?.foreign_keys !== 1) {
      throw new Error("Foreign key enforcement is not active.");
    }
  } catch (error) {
    throw error instanceof DataError ? error : new DataError("open", "Could not open the database.", { cause: error });
  }

  await migrate(db);
  await runIntegrityChecks(db);
  await optimize(db);
  return db;
}

async function migrate(db: Database): Promise<void> {
  const row = await db.getFirstAsync<{ user_version: number }>("PRAGMA user_version");
  const current = row?.user_version ?? 0;

  if (current > SCHEMA_VERSION) {
    throw new DataError(
      "migration",
      `Database version ${current} is newer than this app supports (${SCHEMA_VERSION}).`,
    );
  }

  for (let version = current; version < SCHEMA_VERSION; version += 1) {
    const migration = MIGRATIONS[version];
    try {
      // Same connection, so foreign keys stay enforced. Nothing else can use the database yet:
      // getDatabase() has not returned. If any statement fails, everything is rolled back.
      await db.withTransactionAsync(async () => {
        await db.execAsync(migration.sql);
        await db.execAsync(`PRAGMA user_version = ${version + 1}`);
      });
    } catch (error) {
      throw new DataError("migration", `Migration to version ${version + 1} failed (${migration.description}).`, {
        cause: error,
      });
    }
  }
}

// Lets SQLite refresh its statistics about the tables, so it picks the best index for each query. Reads the tables (at
// most about 400 rows per index thanks to analysis_limit) and writes only SQLite's own statistics table; never the
// records. Not needed for correctness, so a failure here never stops the app.
async function optimize(db: Database): Promise<void> {
  try {
    await db.execAsync("PRAGMA analysis_limit = 400; PRAGMA optimize = 0x10002;");
  } catch {
    // Older SQLite without these options: the app works the same, only without refreshed statistics.
  }
}

// Reads only. Fails if SQLite reports damage or if a row points at a missing parent record.
export async function runIntegrityChecks(db: Database): Promise<void> {
  try {
    const quick = await db.getAllAsync<{ quick_check: string }>("PRAGMA quick_check");
    if (quick.length !== 1 || quick[0].quick_check !== "ok") {
      throw new DataError("integrity", "SQLite quick_check reported a problem.");
    }
    const broken = await db.getAllAsync<{ table: string }>("PRAGMA foreign_key_check");
    if (broken.length > 0) {
      throw new DataError("integrity", `foreign_key_check found ${broken.length} broken reference(s).`);
    }
  } catch (error) {
    throw toDataError(error, "integrity");
  }
}

// ---- Serialized access ----
// Every repository call goes through these two functions. They run one at a time, so a
// transaction on the shared connection can never be joined by an unrelated query.
// Do not call withDatabase/withTransaction from inside their own callbacks (it would wait for itself);
// use the `db` argument instead.

let queueTail: Promise<unknown> = Promise.resolve();

export function withDatabase<T>(work: (db: Database) => Promise<T>): Promise<T> {
  const run = queueTail.then(async () => work(await getDatabase()));
  queueTail = run.catch(() => undefined);
  return run;
}

export function withTransaction<T>(work: (db: Database) => Promise<T>): Promise<T> {
  return withDatabase(async (db) => {
    let result: T | undefined;
    await db.withTransactionAsync(async () => {
      result = await work(db);
    });
    return result as T;
  });
}

// Small status for display and checks.
export async function getDatabaseStatus(): Promise<{ schemaVersion: number; foreignKeysEnabled: boolean }> {
  return withDatabase(async (db) => {
    const version = await db.getFirstAsync<{ user_version: number }>("PRAGMA user_version");
    const keys = await db.getFirstAsync<{ foreign_keys: number }>("PRAGMA foreign_keys");
    return { schemaVersion: version?.user_version ?? 0, foreignKeysEnabled: keys?.foreign_keys === 1 };
  });
}

// ---- Safety copy before a synchronization ----

export const BACKUP_DATABASE_NAME = "cadem-before-sync.db";

// Copies the whole live database into a second SQLite file (replacing the previous safety copy) with
// SQLite's own backup function. Called before a sync import changes anything. If it fails, the sync is not started.
export async function createDatabaseBackup(): Promise<void> {
  return copyDatabaseTo(BACKUP_DATABASE_NAME);
}

// The copy kept before a backup is restored, so the data the phone had can still be recovered if anything looks wrong.
export const RESTORE_SAFETY_DATABASE_NAME = "cadem-before-restore.db";
export async function createRestoreSafetyCopy(): Promise<void> {
  return copyDatabaseTo(RESTORE_SAFETY_DATABASE_NAME);
}

async function copyDatabaseTo(name: string): Promise<void> {
  try {
    await withDatabase(async (db) => {
      const target = await SQLite.openDatabaseAsync(name);
      try {
        await SQLite.backupDatabaseAsync({ sourceDatabase: db, destDatabase: target });
      } finally {
        await target.closeAsync();
      }
    });
  } catch (error) {
    throw toDataError(error);
  }
}
