import { withDatabase, withTransaction } from "./database";
import { DataError, toDataError } from "./errors";
import { newId, nowUtc } from "./ids";
import {
  SYNC_RECORD_TYPES,
  recordKey,
  type SyncRecordDataMap,
  type SyncRecordType,
} from "../sync/records";

// Data access for device-to-device synchronization. Every statement uses parameters; nothing that
// came from another device is ever part of the SQL text.

type Row = Record<string, string | number | null>;

const SELECTS: Record<SyncRecordType, string> = {
  RESCUER: "SELECT id, display_name, role, created_at, updated_at FROM users_rescuers ORDER BY id",
  INCIDENT:
    "SELECT id, title, description, status, reported_by, created_at, updated_at, closed_at FROM emergency_incidents ORDER BY id",
  VICTIM:
    "SELECT id, incident_id, label, age_years, area, triage_priority, status, notes, created_by, created_at, updated_at FROM victims_casualties ORDER BY id",
  SUPPLY: "SELECT id, name, quantity, unit, min_stock, updated_by, updated_at FROM inventory_supplies ORDER BY id",
};

const TABLES: Record<SyncRecordType, string> = {
  RESCUER: "users_rescuers",
  INCIDENT: "emergency_incidents",
  VICTIM: "victims_casualties",
  SUPPLY: "inventory_supplies",
};

function toRecord<T extends SyncRecordType>(type: T, row: Row): SyncRecordDataMap[T] {
  const text = (key: string) => row[key] as string;
  const optional = (key: string) => (row[key] ?? null) as string | null;
  switch (type) {
    case "RESCUER":
      return { id: text("id"), displayName: text("display_name"), role: optional("role"), createdAt: text("created_at"), updatedAt: text("updated_at") } as SyncRecordDataMap[T];
    case "INCIDENT":
      return {
        id: text("id"), title: text("title"), description: optional("description"), status: text("status"),
        reportedBy: text("reported_by"), createdAt: text("created_at"), updatedAt: text("updated_at"), closedAt: optional("closed_at"),
      } as SyncRecordDataMap[T];
    case "VICTIM":
      return {
        id: text("id"), incidentId: optional("incident_id"), label: optional("label"), ageYears: (row.age_years ?? null) as number | null, area: optional("area"),
        triagePriority: text("triage_priority"), status: text("status"), notes: optional("notes"), createdBy: text("created_by"),
        createdAt: text("created_at"), updatedAt: text("updated_at"),
      } as SyncRecordDataMap[T];
    case "SUPPLY":
      return {
        id: text("id"), name: text("name"), quantity: row.quantity as number, unit: text("unit"), minStock: row.min_stock as number,
        updatedBy: optional("updated_by"), updatedAt: text("updated_at"),
      } as SyncRecordDataMap[T];
  }
}

// This device's id for synchronization. Created once; never changes.
export async function getOrCreateDeviceId(): Promise<string> {
  try {
    return await withTransaction(async (db) => {
      const row = await db.getFirstAsync<{ device_id: string }>("SELECT device_id FROM sync_device WHERE slot = 1");
      if (row) return row.device_id;
      const deviceId = newId();
      await db.runAsync("INSERT INTO sync_device (slot, device_id, created_at) VALUES (1, ?, ?)", deviceId, nowUtc());
      return deviceId;
    });
  } catch (error) {
    throw toDataError(error);
  }
}

export async function readLocalRecords<T extends SyncRecordType>(type: T): Promise<SyncRecordDataMap[T][]> {
  try {
    const rows = await withDatabase((db) => db.getAllAsync<Row>(SELECTS[type]));
    return rows.map((row) => toRecord(type, row));
  } catch (error) {
    throw toDataError(error);
  }
}

// Hash of each record at the last successful sync with this peer, keyed by "TYPE:id".
export async function readBaselines(peerDeviceId: string): Promise<Map<string, string>> {
  try {
    const rows = await withDatabase((db) =>
      db.getAllAsync<{ record_type: string; record_id: string; content_hash: string }>(
        "SELECT record_type, record_id, content_hash FROM sync_baseline WHERE peer_device_id = ?",
        peerDeviceId,
      ),
    );
    return new Map(rows.map((row) => [`${row.record_type}:${row.record_id}`, row.content_hash]));
  } catch (error) {
    throw toDataError(error);
  }
}

export type SyncWrite = { [T in SyncRecordType]: { type: T; data: SyncRecordDataMap[T]; hash: string } }[SyncRecordType];
export type ConflictWrite = {
  type: SyncRecordType;
  id: string;
  reason: string;
  incomingJson: string;
  incomingHash: string;
  localHash: string | null;
};
export type ChangeSet = {
  inserts: SyncWrite[];
  updates: SyncWrite[];
  // Records that now match the peer's version (new, updated or already identical).
  baselines: { type: SyncRecordType; id: string; hash: string }[];
  conflicts: ConflictWrite[];
};

async function insertRecord(db: import("expo-sqlite").SQLiteDatabase, write: SyncWrite): Promise<void> {
  switch (write.type) {
    case "RESCUER": {
      const d = write.data;
      await db.runAsync("INSERT INTO users_rescuers (id, display_name, role, created_at, updated_at) VALUES (?, ?, ?, ?, ?)", d.id, d.displayName, d.role, d.createdAt, d.updatedAt);
      return;
    }
    case "INCIDENT": {
      const d = write.data;
      await db.runAsync(
        "INSERT INTO emergency_incidents (id, title, description, status, reported_by, created_at, updated_at, closed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        d.id, d.title, d.description, d.status, d.reportedBy, d.createdAt, d.updatedAt, d.closedAt,
      );
      return;
    }
    case "VICTIM": {
      const d = write.data;
      await db.runAsync(
        "INSERT INTO victims_casualties (id, incident_id, label, age_years, area, triage_priority, status, notes, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        d.id, d.incidentId, d.label, d.ageYears, d.area, d.triagePriority, d.status, d.notes, d.createdBy, d.createdAt, d.updatedAt,
      );
      return;
    }
    case "SUPPLY": {
      const d = write.data;
      await db.runAsync(
        "INSERT INTO inventory_supplies (id, name, quantity, unit, min_stock, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        d.id, d.name, d.quantity, d.unit, d.minStock, d.updatedBy, d.updatedAt,
      );
      return;
    }
  }
}

async function updateRecord(db: import("expo-sqlite").SQLiteDatabase, write: SyncWrite): Promise<void> {
  let changes = 0;
  switch (write.type) {
    case "RESCUER": {
      const d = write.data;
      changes = (await db.runAsync("UPDATE users_rescuers SET display_name = ?, role = ?, created_at = ?, updated_at = ? WHERE id = ?", d.displayName, d.role, d.createdAt, d.updatedAt, d.id)).changes;
      break;
    }
    case "INCIDENT": {
      const d = write.data;
      changes = (await db.runAsync(
        "UPDATE emergency_incidents SET title = ?, description = ?, status = ?, reported_by = ?, created_at = ?, updated_at = ?, closed_at = ? WHERE id = ?",
        d.title, d.description, d.status, d.reportedBy, d.createdAt, d.updatedAt, d.closedAt, d.id,
      )).changes;
      break;
    }
    case "VICTIM": {
      const d = write.data;
      changes = (await db.runAsync(
        "UPDATE victims_casualties SET incident_id = ?, label = ?, age_years = ?, area = ?, triage_priority = ?, status = ?, notes = ?, created_by = ?, created_at = ?, updated_at = ? WHERE id = ?",
        d.incidentId, d.label, d.ageYears, d.area, d.triagePriority, d.status, d.notes, d.createdBy, d.createdAt, d.updatedAt, d.id,
      )).changes;
      break;
    }
    case "SUPPLY": {
      const d = write.data;
      changes = (await db.runAsync(
        "UPDATE inventory_supplies SET name = ?, quantity = ?, unit = ?, min_stock = ?, updated_by = ?, updated_at = ? WHERE id = ?",
        d.name, d.quantity, d.unit, d.minStock, d.updatedBy, d.updatedAt, d.id,
      )).changes;
      break;
    }
  }
  if (changes !== 1) throw new DataError("not-found", "A record to update no longer exists.");
}

// Writes the whole change set in ONE transaction: all of it or none of it. Before the commit the
// foreign keys of the whole database are checked and the written rows are counted; a problem throws,
// which rolls everything back. Existing rows that are not in the change set are never touched, and
// nothing is ever deleted.
export async function applySyncChanges(peerDeviceId: string, changes: ChangeSet, now: string = nowUtc()): Promise<void> {
  try {
    await withTransaction(async (db) => {
      for (const write of changes.inserts) await insertRecord(db, write);
      for (const write of changes.updates) await updateRecord(db, write);
      for (const base of changes.baselines) {
        await db.runAsync(
          `INSERT INTO sync_baseline (peer_device_id, record_type, record_id, content_hash, synced_at) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT (peer_device_id, record_type, record_id) DO UPDATE SET content_hash = excluded.content_hash, synced_at = excluded.synced_at`,
          peerDeviceId, base.type, base.id, base.hash, now,
        );
        // Both phones now hold this exact version, so an open conflict about it is over.
        await db.runAsync(
          "UPDATE sync_conflicts SET status = 'RESOLVED' WHERE peer_device_id = ? AND record_type = ? AND record_id = ? AND status = 'OPEN'",
          peerDeviceId, base.type, base.id,
        );
      }
      for (const conflict of changes.conflicts) {
        await db.runAsync(
          `INSERT OR IGNORE INTO sync_conflicts
             (id, peer_device_id, record_type, record_id, reason, incoming_json, incoming_hash, local_hash, detected_at, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN')`,
          newId(), peerDeviceId, conflict.type, conflict.id, conflict.reason, conflict.incomingJson, conflict.incomingHash, conflict.localHash, now,
        );
      }

      const broken = await db.getAllAsync<{ table: string }>("PRAGMA foreign_key_check");
      if (broken.length > 0) throw new DataError("integrity", `foreign_key_check found ${broken.length} broken reference(s).`);
      for (const type of SYNC_RECORD_TYPES) {
        const written = [...changes.inserts, ...changes.updates].filter((write) => write.type === type);
        for (const write of written) {
          const row = await db.getFirstAsync<{ id: string }>(`SELECT id FROM ${TABLES[type]} WHERE id = ?`, write.data.id);
          if (!row) throw new DataError("integrity", "A written record is missing after the import.");
        }
      }
    });
  } catch (error) {
    throw toDataError(error);
  }
}

// ---- History (one row per run on the receiving device) ----

export type SyncCounts = { inserted: number; updated: number; unchanged: number; keptLocal: number; conflicts: number; failed: number };

export async function startSyncRun(peerDeviceId: string): Promise<string> {
  try {
    const id = newId();
    await withDatabase((db) =>
      db.runAsync("INSERT INTO sync_history (id, peer_device_id, status, started_at) VALUES (?, ?, 'SYNCING', ?)", id, peerDeviceId, nowUtc()),
    );
    return id;
  } catch (error) {
    throw toDataError(error);
  }
}

export async function finishSyncRun(id: string, status: "SYNCED" | "SYNC_FAILED", errorCode: string | null, counts: SyncCounts): Promise<void> {
  try {
    await withDatabase((db) =>
      db.runAsync(
        `UPDATE sync_history SET status = ?, error_code = ?, finished_at = ?, inserted_count = ?, updated_count = ?,
           unchanged_count = ?, kept_local_count = ?, conflict_count = ?, failed_count = ? WHERE id = ? AND status = 'SYNCING'`,
        status, errorCode, nowUtc(), counts.inserted, counts.updated, counts.unchanged, counts.keptLocal, counts.conflicts, counts.failed, id,
      ),
    );
  } catch (error) {
    throw toDataError(error);
  }
}

// A run that was still SYNCING when the app stopped did not finish. It is marked failed, never successful.
export async function failStaleSyncRuns(): Promise<number> {
  try {
    const result = await withDatabase((db) =>
      db.runAsync("UPDATE sync_history SET status = 'SYNC_FAILED', error_code = 'interrupted', finished_at = ? WHERE status = 'SYNCING'", nowUtc()),
    );
    return result.changes;
  } catch (error) {
    throw toDataError(error);
  }
}

export type SyncRun = { id: string; peerDeviceId: string; status: string; errorCode: string | null } & SyncCounts;

export async function getSyncRun(id: string): Promise<SyncRun | null> {
  try {
    const row = await withDatabase((db) => db.getFirstAsync<Row>("SELECT * FROM sync_history WHERE id = ?", id));
    if (!row) return null;
    return {
      id: row.id as string, peerDeviceId: row.peer_device_id as string, status: row.status as string, errorCode: (row.error_code ?? null) as string | null,
      inserted: row.inserted_count as number, updated: row.updated_count as number, unchanged: row.unchanged_count as number,
      keptLocal: row.kept_local_count as number, conflicts: row.conflict_count as number, failed: row.failed_count as number,
    };
  } catch (error) {
    throw toDataError(error);
  }
}

export type OpenConflict = { id: string; type: SyncRecordType; recordId: string; reason: string; incomingJson: string; detectedAt: string };

export async function listOpenConflicts(): Promise<OpenConflict[]> {
  try {
    const rows = await withDatabase((db) =>
      db.getAllAsync<Row>("SELECT id, record_type, record_id, reason, incoming_json, detected_at FROM sync_conflicts WHERE status = 'OPEN' ORDER BY detected_at DESC, id LIMIT 200"),
    );
    return rows.map((row) => ({
      id: row.id as string, type: row.record_type as SyncRecordType, recordId: row.record_id as string,
      reason: row.reason as string, incomingJson: row.incoming_json as string, detectedAt: row.detected_at as string,
    }));
  } catch (error) {
    throw toDataError(error);
  }
}


// ---- Conflict review ----

export type ConflictDetail = {
  id: string;
  peerDeviceId: string;
  type: SyncRecordType;
  recordId: string;
  reason: string;
  incomingJson: string;
  incomingHash: string;
  status: string;
};

export async function getConflict(id: string): Promise<ConflictDetail | null> {
  try {
    const row = await withDatabase((db) =>
      db.getFirstAsync<Row>(
        "SELECT id, peer_device_id, record_type, record_id, reason, incoming_json, incoming_hash, status FROM sync_conflicts WHERE id = ?",
        id,
      ),
    );
    if (!row) return null;
    return {
      id: row.id as string, peerDeviceId: row.peer_device_id as string, type: row.record_type as SyncRecordType,
      recordId: row.record_id as string, reason: row.reason as string, incomingJson: row.incoming_json as string,
      incomingHash: row.incoming_hash as string, status: row.status as string,
    };
  } catch (error) {
    throw toDataError(error);
  }
}

// This phone's current version of one record, or null.
export async function readLocalRecord<T extends SyncRecordType>(type: T, id: string): Promise<SyncRecordDataMap[T] | null> {
  try {
    const row = await withDatabase((db) => db.getFirstAsync<Row>(SELECTS[type].replace(" ORDER BY id", " WHERE id = ?"), id));
    return row ? toRecord(type, row) : null;
  } catch (error) {
    throw toDataError(error);
  }
}

// "Keep mine": the local record stays as it is. The other phone's version counts as seen, so the next sync
// sees "only this phone changed it" (and the other phone is told to take this version) instead of a new conflict.
export async function resolveConflictKeepMine(id: string, now: string = nowUtc()): Promise<void> {
  try {
    await withTransaction(async (db) => {
      const row = await db.getFirstAsync<Row>("SELECT peer_device_id, record_type, record_id, incoming_hash FROM sync_conflicts WHERE id = ? AND status = 'OPEN'", id);
      if (!row) throw new DataError("not-found", "Conflict not found or already resolved.");
      const exists = await db.getFirstAsync<{ id: string }>(`SELECT id FROM ${TABLES[row.record_type as SyncRecordType]} WHERE id = ?`, row.record_id as string);
      if (exists) {
        await db.runAsync(
          `INSERT INTO sync_baseline (peer_device_id, record_type, record_id, content_hash, synced_at) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT (peer_device_id, record_type, record_id) DO UPDATE SET content_hash = excluded.content_hash, synced_at = excluded.synced_at`,
          row.peer_device_id as string, row.record_type as string, row.record_id as string, row.incoming_hash as string, now,
        );
      }
      await db.runAsync("UPDATE sync_conflicts SET status = 'RESOLVED' WHERE id = ?", id);
    });
  } catch (error) {
    throw toDataError(error);
  }
}

// "Use theirs": the stored incoming version is written over the local record (or inserted when there is none) in one
// transaction, the baseline moves to it, and the foreign keys are checked before the commit. A failure changes nothing.
export async function resolveConflictUseIncoming(id: string, write: SyncWrite, now: string = nowUtc()): Promise<void> {
  try {
    await withTransaction(async (db) => {
      const row = await db.getFirstAsync<Row>("SELECT peer_device_id, record_type, record_id, incoming_hash FROM sync_conflicts WHERE id = ? AND status = 'OPEN'", id);
      if (!row) throw new DataError("not-found", "Conflict not found or already resolved.");
      if (write.type !== row.record_type || write.data.id !== row.record_id || write.hash !== row.incoming_hash) {
        throw new DataError("invalid-input", "The stored version does not match the conflict.");
      }
      const exists = await db.getFirstAsync<{ id: string }>(`SELECT id FROM ${TABLES[write.type]} WHERE id = ?`, write.data.id);
      if (exists) await updateRecord(db, write);
      else await insertRecord(db, write);
      await db.runAsync(
        `INSERT INTO sync_baseline (peer_device_id, record_type, record_id, content_hash, synced_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (peer_device_id, record_type, record_id) DO UPDATE SET content_hash = excluded.content_hash, synced_at = excluded.synced_at`,
        row.peer_device_id as string, write.type, write.data.id, write.hash, now,
      );
      await db.runAsync("UPDATE sync_conflicts SET status = 'RESOLVED' WHERE id = ?", id);
      const broken = await db.getAllAsync<{ table: string }>("PRAGMA foreign_key_check");
      if (broken.length > 0) throw new DataError("integrity", "foreign_key_check found a broken reference.");
    });
  } catch (error) {
    throw toDataError(error);
  }
}
