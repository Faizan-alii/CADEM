import * as SQLite from "expo-sqlite";

import { DATABASE_NAME, MIGRATIONS, SCHEMA_VERSION } from "./schema";

let databasePromise: Promise<SQLite.SQLiteDatabase> | null = null;

// Opens the local database once and brings its schema up to date.
// A failed attempt is not cached, so a retry can succeed.
export function getDatabase(): Promise<SQLite.SQLiteDatabase> {
  if (!databasePromise) {
    databasePromise = openAndMigrate().catch((error: unknown) => {
      databasePromise = null;
      throw error;
    });
  }
  return databasePromise;
}

async function openAndMigrate(): Promise<SQLite.SQLiteDatabase> {
  const db = await SQLite.openDatabaseAsync(DATABASE_NAME);
  const row = await db.getFirstAsync<{ user_version: number }>("PRAGMA user_version");
  const current = row?.user_version ?? 0;

  if (current > SCHEMA_VERSION) {
    throw new Error("The local database was created by a newer version of CADEM.");
  }

  for (let version = current; version < SCHEMA_VERSION; version += 1) {
    await db.withExclusiveTransactionAsync(async (txn) => {
      await txn.execAsync(MIGRATIONS[version]);
      await txn.execAsync(`PRAGMA user_version = ${version + 1}`);
    });
  }
  return db;
}
