import type { SQLiteDatabase } from "expo-sqlite";

import { newId, nowUtc } from "./ids";

// This device's id (the one used by synchronization). Created on first use and never changed. It takes the open `db`
// of a running transaction, so audit events can ask for it without waiting for the database queue again.
export async function ensureDeviceId(db: SQLiteDatabase): Promise<string> {
  const row = await db.getFirstAsync<{ device_id: string }>("SELECT device_id FROM sync_device WHERE slot = 1");
  if (row) return row.device_id;
  const deviceId = newId();
  await db.runAsync("INSERT INTO sync_device (slot, device_id, created_at) VALUES (1, ?, ?)", deviceId, nowUtc());
  return deviceId;
}
