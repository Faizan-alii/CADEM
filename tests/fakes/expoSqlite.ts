// Test stand-in for expo-sqlite, backed by Node's built-in SQLite engine (node:sqlite).
// Like Android, it starts every connection with foreign keys OFF, so the app's own
// "PRAGMA foreign_keys = ON" is what the tests exercise.
import { DatabaseSync, type SQLInputValue } from "node:sqlite";

type Params = SQLInputValue[];

export type FakeDatabase = {
  execAsync(sql: string): Promise<void>;
  getFirstAsync<T>(sql: string, ...params: Params): Promise<T | null>;
  getAllAsync<T>(sql: string, ...params: Params): Promise<T[]>;
  runAsync(sql: string, ...params: Params): Promise<{ changes: number; lastInsertRowId: number }>;
  withTransactionAsync(task: () => Promise<void>): Promise<void>;
};

export async function openDatabaseAsync(_name: string): Promise<FakeDatabase> {
  const engine = new DatabaseSync(process.env.TEST_DB_FILE ?? ":memory:", { enableForeignKeyConstraints: false });
  const db: FakeDatabase = {
    async execAsync(sql) {
      engine.exec(sql);
    },
    async getFirstAsync<T>(sql: string, ...params: Params) {
      const row = engine.prepare(sql).get(...params);
      return row === undefined ? null : ({ ...row } as T);
    },
    async getAllAsync<T>(sql: string, ...params: Params) {
      return engine.prepare(sql).all(...params).map((row) => ({ ...row }) as T);
    },
    async runAsync(sql, ...params) {
      const result = engine.prepare(sql).run(...params);
      return { changes: Number(result.changes), lastInsertRowId: Number(result.lastInsertRowid) };
    },
    async withTransactionAsync(task) {
      engine.exec("BEGIN");
      try {
        await task();
        engine.exec("COMMIT");
      } catch (error) {
        engine.exec("ROLLBACK");
        throw error;
      }
    },
  };
  return db;
}
