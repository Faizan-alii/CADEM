import { toDataError } from "./errors";
import { withDatabase, withTransaction } from "./database";
import { nowUtc } from "./ids";
import { SYNC_RECORD_TYPES, type SyncRecordType } from "../sync/records";

// The phone's side of the cloud link: which cloud account and workspace it belongs to, how far it has read, and the
// local pieces the cloud sync needs. Records, pending changes and conflicts use the EXISTING sync tables with the cloud
// as one more peer (see src/cloud/engine.ts); only the link itself needs a table (migration 7).

export const cloudPeerId = (workspaceId: string) => `cloud:${workspaceId}`;

export type CloudLink = {
  userId: string;
  workspaceId: string;
  recordsCursor: number;
  auditCursor: number;
  auditUploadedRowid: number;
  linkedAt: string;
  lastSyncedAt: string | null;
  lastError: string | null;
};

type LinkRow = {
  user_id: string;
  workspace_id: string;
  records_cursor: number;
  audit_cursor: number;
  audit_uploaded_rowid: number;
  linked_at: string;
  last_synced_at: string | null;
  last_error: string | null;
};

const toLink = (row: LinkRow): CloudLink => ({
  userId: row.user_id,
  workspaceId: row.workspace_id,
  recordsCursor: row.records_cursor,
  auditCursor: row.audit_cursor,
  auditUploadedRowid: row.audit_uploaded_rowid,
  linkedAt: row.linked_at,
  lastSyncedAt: row.last_synced_at,
  lastError: row.last_error,
});

export async function getCloudLink(): Promise<CloudLink | null> {
  try {
    const row = await withDatabase((db) => db.getFirstAsync<LinkRow>("SELECT * FROM cloud_link WHERE slot = 1"));
    return row ? toLink(row) : null;
  } catch (error) {
    throw toDataError(error);
  }
}

// Links this phone to a cloud account. Never replaces an existing link: to change account the person unlinks first.
export async function createCloudLink(userId: string, workspaceId: string, now: string = nowUtc()): Promise<CloudLink> {
  try {
    await withDatabase((db) => db.runAsync("INSERT INTO cloud_link (slot, user_id, workspace_id, linked_at) VALUES (1, ?, ?, ?)", userId, workspaceId, now));
    return (await getCloudLink())!;
  } catch (error) {
    throw toDataError(error);
  }
}

// Removes the link and what this phone remembered about the cloud (the agreed versions). The records on the phone, the
// conflicts waiting for review and the audit history are NOT touched, and nothing is deleted in the cloud.
export async function clearCloudLink(): Promise<void> {
  try {
    await withTransaction(async (db) => {
      const link = await db.getFirstAsync<{ workspace_id: string }>("SELECT workspace_id FROM cloud_link WHERE slot = 1");
      if (link) await db.runAsync("DELETE FROM sync_baseline WHERE peer_device_id = ?", cloudPeerId(link.workspace_id));
      await db.runAsync("DELETE FROM cloud_link WHERE slot = 1");
    });
  } catch (error) {
    throw toDataError(error);
  }
}

export async function setRecordsCursor(cursor: number): Promise<void> {
  await withDatabase((db) => db.runAsync("UPDATE cloud_link SET records_cursor = ? WHERE slot = 1 AND records_cursor <= ?", cursor, cursor)).catch((e) => {
    throw toDataError(e);
  });
}
export async function setAuditCursor(cursor: number): Promise<void> {
  await withDatabase((db) => db.runAsync("UPDATE cloud_link SET audit_cursor = ? WHERE slot = 1 AND audit_cursor <= ?", cursor, cursor)).catch((e) => {
    throw toDataError(e);
  });
}
export async function setAuditUploaded(rowid: number): Promise<void> {
  await withDatabase((db) => db.runAsync("UPDATE cloud_link SET audit_uploaded_rowid = ? WHERE slot = 1", rowid)).catch((e) => {
    throw toDataError(e);
  });
}
export async function markCloudSynced(now: string = nowUtc()): Promise<void> {
  await withDatabase((db) => db.runAsync("UPDATE cloud_link SET last_synced_at = ?, last_error = NULL WHERE slot = 1", now)).catch((e) => {
    throw toDataError(e);
  });
}
// A short, non-sensitive reason (never a token, a record or a server response body).
export async function setCloudError(text: string | null): Promise<void> {
  await withDatabase((db) => db.runAsync("UPDATE cloud_link SET last_error = ? WHERE slot = 1", text === null ? null : text.slice(0, 200))).catch((e) => {
    throw toDataError(e);
  });
}

export type LocalCounts = { rescuers: number; incidents: number; victims: number; supplies: number; auditEvents: number };

export async function readLocalCounts(): Promise<LocalCounts> {
  try {
    return await withDatabase(async (db) => {
      const n = async (sql: string) => (await db.getFirstAsync<{ n: number }>(sql))?.n ?? 0;
      return {
        rescuers: await n("SELECT COUNT(*) AS n FROM users_rescuers"),
        incidents: await n("SELECT COUNT(*) AS n FROM emergency_incidents"),
        victims: await n("SELECT COUNT(*) AS n FROM victims_casualties"),
        supplies: await n("SELECT COUNT(*) AS n FROM inventory_supplies"),
        auditEvents: await n("SELECT COUNT(*) AS n FROM audit_events"),
      };
    });
  } catch (error) {
    throw toDataError(error);
  }
}

// Audit events made on this phone that the cloud has not been sent yet (oldest first). The history is append-only, so
// its row numbers only grow, which makes "everything after row N" a safe marker. Events that came FROM elsewhere
// (IMPORTED) are never sent back.
export type LocalAuditRow = {
  rowid: number;
  id: string;
  entityType: string;
  entityId: string;
  action: string;
  changesJson: string;
  actorId: string | null;
  deviceId: string;
  createdAt: string;
};

export async function readAuditToUpload(afterRowid: number, limit: number): Promise<LocalAuditRow[]> {
  try {
    const rows = await withDatabase((db) =>
      db.getAllAsync<{
        rowid: number;
        id: string;
        entity_type: string;
        entity_id: string;
        action: string;
        changes_json: string;
        actor_id: string | null;
        device_id: string;
        created_at: string;
      }>(
        "SELECT rowid, id, entity_type, entity_id, action, changes_json, actor_id, device_id, created_at FROM audit_events WHERE rowid > ? AND origin = 'LOCAL' ORDER BY rowid LIMIT ?",
        afterRowid,
        limit,
      ),
    );
    return rows.map((r) => ({
      rowid: r.rowid,
      id: r.id,
      entityType: r.entity_type,
      entityId: r.entity_id,
      action: r.action,
      changesJson: r.changes_json,
      actorId: r.actor_id,
      deviceId: r.device_id,
      createdAt: r.created_at,
    }));
  } catch (error) {
    throw toDataError(error);
  }
}

// How many records differ from what the cloud last agreed on (a record never synced counts too). This is the
// "pending changes" number, worked out from the records themselves, so it survives any restart.
export async function readCloudBaselines(workspaceId: string): Promise<Map<string, string>> {
  try {
    const rows = await withDatabase((db) =>
      db.getAllAsync<{ record_type: string; record_id: string; content_hash: string }>(
        "SELECT record_type, record_id, content_hash FROM sync_baseline WHERE peer_device_id = ?",
        cloudPeerId(workspaceId),
      ),
    );
    return new Map(rows.map((r) => [`${r.record_type}:${r.record_id}`, r.content_hash]));
  } catch (error) {
    throw toDataError(error);
  }
}

export const ORDERED_TYPES: readonly SyncRecordType[] = SYNC_RECORD_TYPES;

// Records waiting for a person's choice because both this phone and the cloud changed them.
export async function countOpenCloudConflicts(workspaceId: string): Promise<number> {
  try {
    const row = await withDatabase((db) =>
      db.getFirstAsync<{ n: number }>("SELECT COUNT(*) AS n FROM sync_conflicts WHERE status = 'OPEN' AND peer_device_id = ?", cloudPeerId(workspaceId)),
    );
    return row?.n ?? 0;
  } catch (error) {
    throw toDataError(error);
  }
}
