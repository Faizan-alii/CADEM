import type { SQLiteDatabase } from "expo-sqlite";

import { withDatabase } from "./database";
import { ensureDeviceId } from "./deviceId";
import { DataError, toDataError } from "./errors";
import { newId, nowUtc } from "./ids";

// The audit trail: a history of important changes (who, what, which device, when). Events are written inside the same
// transaction as the change itself, so a change that fails leaves no event behind. The table refuses UPDATE and DELETE
// (triggers in migration 5). This is NOT tamper-proof: someone with direct access to the database file can still change it.
//
// What is stored: field names for every changed field, and the old and new VALUE only for fields that are not personal
// (triage, status, incident link, stock quantities). Names, notes, areas, ages, titles and descriptions are never stored.

export const AUDIT_ENTITIES = ["VICTIM", "INCIDENT", "SUPPLY"] as const;
export type AuditEntity = (typeof AUDIT_ENTITIES)[number];
export const AUDIT_ACTIONS = ["CREATED", "UPDATED", "TRIAGE_CHANGED", "STATUS_CHANGED", "INCIDENT_LINK_CHANGED", "QUANTITY_CHANGED"] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export type AuditValue = string | number | null;
// { from, to }: both values are shown. { to }: a new record. { changed: true }: the field was edited, its value is not kept.
export type AuditChange = { from?: AuditValue; to?: AuditValue; changed?: true };
export type AuditChanges = Record<string, AuditChange>;

const VALUE_FIELDS: Record<AuditEntity, readonly string[]> = {
  VICTIM: ["triage_priority", "status", "incident_id"],
  INCIDENT: ["status"],
  SUPPLY: ["quantity", "min_stock"],
};

// ---- Who did it ----
// The unlocked profile. The app sets it when the user unlocks and clears it when the app locks. When nobody is set the
// event is stored without an actor; it never guesses one.
let currentActor: string | null = null;
export function setAuditActor(rescuerId: string | null): void {
  currentActor = rescuerId;
}

// ---- Writing (called from the repositories, inside their transaction) ----

type Fields = Record<string, AuditValue>;

export function diffFields(entity: AuditEntity, before: Fields, after: Fields): AuditChanges {
  const changes: AuditChanges = {};
  for (const key of Object.keys(after)) {
    if (before[key] === after[key]) continue;
    changes[key] = VALUE_FIELDS[entity].includes(key) ? { from: before[key] ?? null, to: after[key] ?? null } : { changed: true };
  }
  return changes;
}

// One action name per change, so the list can say "Triage changed" instead of a generic "Updated".
export function actionFor(entity: AuditEntity, keys: string[]): AuditAction {
  if (keys.length === 1) {
    const key = keys[0];
    if (entity === "VICTIM" && key === "triage_priority") return "TRIAGE_CHANGED";
    if (entity === "VICTIM" && key === "status") return "STATUS_CHANGED";
    if (entity === "VICTIM" && key === "incident_id") return "INCIDENT_LINK_CHANGED";
    if (entity === "INCIDENT" && key === "status") return "STATUS_CHANGED";
    if (entity === "SUPPLY" && key === "quantity") return "QUANTITY_CHANGED";
  }
  return "UPDATED";
}

async function insertEvent(db: SQLiteDatabase, entity: AuditEntity, entityId: string, action: AuditAction, changes: AuditChanges): Promise<void> {
  const deviceId = await ensureDeviceId(db);
  await db.runAsync(
    `INSERT INTO audit_events (id, entity_type, entity_id, action, changes_json, actor_id, device_id, origin, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'LOCAL', ?)`,
    newId(),
    entity,
    entityId,
    action,
    JSON.stringify(changes),
    currentActor,
    deviceId,
    nowUtc(),
  );
}

// A new record. Only the non-personal starting values are kept.
export async function recordCreated(db: SQLiteDatabase, entity: AuditEntity, entityId: string, fields: Fields): Promise<void> {
  const changes: AuditChanges = {};
  for (const key of VALUE_FIELDS[entity]) {
    if (key in fields) changes[key] = { to: fields[key] ?? null };
  }
  await insertEvent(db, entity, entityId, "CREATED", changes);
}

// A changed record. Writes nothing when no field really changed (no noise).
export async function recordChange(db: SQLiteDatabase, entity: AuditEntity, entityId: string, before: Fields, after: Fields): Promise<void> {
  const changes = diffFields(entity, before, after);
  const keys = Object.keys(changes);
  if (keys.length === 0) return;
  await insertEvent(db, entity, entityId, actionFor(entity, keys), changes);
}

// ---- Reading ----

export type AuditEventRow = {
  id: string;
  entityType: AuditEntity;
  entityId: string;
  action: AuditAction;
  changes: AuditChanges;
  actorId: string | null;
  actorName: string | null;
  deviceId: string;
  origin: "LOCAL" | "IMPORTED";
  createdAt: string;
};

type RawEvent = {
  id: string;
  entity_type: string;
  entity_id: string;
  action: string;
  changes_json: string;
  actor_id: string | null;
  actor_name: string | null;
  device_id: string;
  origin: string;
  created_at: string;
};

function parseChanges(json: string): AuditChanges {
  try {
    const parsed: unknown = JSON.parse(json);
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) return parsed as AuditChanges;
  } catch {
    // An unreadable value is shown as "no details" instead of breaking the list.
  }
  return {};
}

function toEvent(raw: RawEvent): AuditEventRow {
  return {
    id: raw.id,
    entityType: raw.entity_type as AuditEntity,
    entityId: raw.entity_id,
    action: raw.action as AuditAction,
    changes: parseChanges(raw.changes_json),
    actorId: raw.actor_id,
    actorName: raw.actor_name,
    deviceId: raw.device_id,
    origin: raw.origin === "IMPORTED" ? "IMPORTED" : "LOCAL",
    createdAt: raw.created_at,
  };
}

const EVENT_SELECT = `SELECT a.id, a.entity_type, a.entity_id, a.action, a.changes_json, a.actor_id, u.display_name AS actor_name,
       a.device_id, a.origin, a.created_at
  FROM audit_events a LEFT JOIN users_rescuers u ON u.id = a.actor_id`;

export async function listAuditEvents(options: { entityType?: AuditEntity; entityId?: string; limit?: number } = {}): Promise<AuditEventRow[]> {
  try {
    const limit = Math.max(1, Math.min(500, Math.trunc(options.limit ?? 100)));
    const rows = await withDatabase((db) =>
      db.getAllAsync<RawEvent>(
        `${EVENT_SELECT}
         WHERE (? IS NULL OR a.entity_type = ?) AND (? IS NULL OR a.entity_id = ?)
         ORDER BY a.created_at DESC, a.id LIMIT ?`,
        options.entityType ?? null,
        options.entityType ?? null,
        options.entityId ?? null,
        options.entityId ?? null,
        limit,
      ),
    );
    return rows.map(toEvent);
  } catch (error) {
    throw toDataError(error);
  }
}

// ---- The history screen: audit events plus what the Phase 08 sync tables already record ----

export type HistoryItem =
  | { kind: "AUDIT"; at: string; event: AuditEventRow }
  | { kind: "SYNC_RUN"; at: string; id: string; status: "SYNCED" | "SYNC_FAILED"; peerDeviceId: string; errorCode: string | null }
  | { kind: "SYNC_CONFLICT"; at: string; id: string; recordType: string; recordId: string; status: string; peerDeviceId: string };

export type AuditHistory = { items: HistoryItem[]; localDeviceId: string | null };

// Newest first. Sync runs and conflicts are read from sync_history and sync_conflicts (nothing is copied or invented);
// a run that is still in progress has no result yet and is left out.
export async function listAuditHistory(limit = 100): Promise<AuditHistory> {
  try {
    const cap = Math.max(1, Math.min(500, Math.trunc(limit)));
    return await withDatabase(async (db) => {
      const events = await db.getAllAsync<RawEvent>(`${EVENT_SELECT} ORDER BY a.created_at DESC, a.id LIMIT ?`, cap);
      const runs = await db.getAllAsync<{ id: string; status: string; peer_device_id: string; error_code: string | null; finished_at: string }>(
        "SELECT id, status, peer_device_id, error_code, finished_at FROM sync_history WHERE status IN ('SYNCED', 'SYNC_FAILED') AND finished_at IS NOT NULL ORDER BY finished_at DESC LIMIT ?",
        cap,
      );
      const conflicts = await db.getAllAsync<{ id: string; record_type: string; record_id: string; status: string; peer_device_id: string; detected_at: string }>(
        "SELECT id, record_type, record_id, status, peer_device_id, detected_at FROM sync_conflicts ORDER BY detected_at DESC LIMIT ?",
        cap,
      );
      const device = await db.getFirstAsync<{ device_id: string }>("SELECT device_id FROM sync_device WHERE slot = 1");
      const items: HistoryItem[] = [
        ...events.map((raw): HistoryItem => ({ kind: "AUDIT", at: raw.created_at, event: toEvent(raw) })),
        ...runs.map((run): HistoryItem => ({ kind: "SYNC_RUN", at: run.finished_at, id: run.id, status: run.status as "SYNCED" | "SYNC_FAILED", peerDeviceId: run.peer_device_id, errorCode: run.error_code })),
        ...conflicts.map((c): HistoryItem => ({ kind: "SYNC_CONFLICT", at: c.detected_at, id: c.id, recordType: c.record_type, recordId: c.record_id, status: c.status, peerDeviceId: c.peer_device_id })),
      ];
      items.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
      return { items: items.slice(0, cap), localDeviceId: device?.device_id ?? null };
    });
  } catch (error) {
    throw toDataError(error);
  }
}

// ---- Receiving events from another device ----
// Not used by the sync protocol yet (see docs/SECURITY_NOTES.md). It is the safe way to take events in once it is: an
// event keeps its own id, its source device, its actor and its time, is marked IMPORTED, and an event that is already
// here (same id) is skipped, so receiving the same event twice never creates a copy. Bad events are rejected, not stored.

export type IncomingAuditEvent = {
  id: string;
  entityType: string;
  entityId: string;
  action: string;
  changes: unknown;
  actorId: string | null;
  deviceId: string;
  createdAt: string;
};

const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

function validIncoming(event: IncomingAuditEvent): string | null {
  const text = (value: unknown, max: number) => typeof value === "string" && value.length > 0 && value.length <= max;
  if (!text(event.id, 100) || !text(event.entityId, 100) || !text(event.deviceId, 100)) return null;
  if (!(AUDIT_ENTITIES as readonly string[]).includes(event.entityType)) return null;
  if (!(AUDIT_ACTIONS as readonly string[]).includes(event.action)) return null;
  if (event.actorId !== null && !text(event.actorId, 100)) return null;
  if (typeof event.createdAt !== "string" || !TIMESTAMP.test(event.createdAt)) return null;
  if (typeof event.changes !== "object" || event.changes === null || Array.isArray(event.changes)) return null;
  const json = JSON.stringify(event.changes);
  return json.length <= 2000 ? json : null;
}

export async function importAuditEvents(events: IncomingAuditEvent[]): Promise<{ inserted: number; duplicates: number; rejected: number }> {
  try {
    return await withDatabase(async (db) => {
      const result = { inserted: 0, duplicates: 0, rejected: 0 };
      await db.withTransactionAsync(async () => {
        for (const event of events) {
          const json = validIncoming(event);
          if (json === null) {
            result.rejected += 1;
            continue;
          }
          const written = await db.runAsync(
            `INSERT OR IGNORE INTO audit_events (id, entity_type, entity_id, action, changes_json, actor_id, device_id, origin, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'IMPORTED', ?)`,
            event.id,
            event.entityType,
            event.entityId,
            event.action,
            json,
            event.actorId,
            event.deviceId,
            event.createdAt,
          );
          if (written.changes === 1) result.inserted += 1;
          else result.duplicates += 1;
        }
      });
      return result;
    });
  } catch (error) {
    throw error instanceof DataError ? error : toDataError(error);
  }
}
