import { withDatabase, withTransaction } from "./database";
import { toDataError } from "./errors";
import { newId, nowUtc } from "./ids";
import { HIGH_PRIORITY_TRIAGE } from "./models";

// Emergency alerts. An alert is never typed in and never stored as text: the CONDITIONS are worked out from the real
// records (victim triage, stock levels, sync history and conflicts) every time `refreshAlerts` runs. The alert_states table
// only remembers one thing per condition EPISODE: whether the user acknowledged or dismissed it, and when it ended.
//
//  - A condition that holds and has no open episode starts a new ACTIVE episode.
//  - A condition that still holds keeps its episode (no duplicate, however often the screen refreshes).
//  - A condition that stopped holding ends its episode as RESOLVED (kept as history). If it returns, a NEW episode starts.
//  - Acknowledging or dismissing only changes the alert's own row. It never touches a victim, a supply or a sync record.

export const ALERT_TYPES = ["VICTIM_HIGH_PRIORITY", "LOW_STOCK", "OUT_OF_STOCK", "SYNC_FAILED", "SYNC_UNFINISHED", "SYNC_CONFLICT"] as const;
export type AlertType = (typeof ALERT_TYPES)[number];
export type AlertEntity = "VICTIM" | "SUPPLY" | "SYNC_RUN" | "SYNC_CONFLICT";
export type AlertState = "ACTIVE" | "ACKNOWLEDGED" | "DISMISSED" | "RESOLVED";

// A run that stays SYNCING longer than this did not end properly (same rule as the dashboard).
export const STALE_SYNC_MS = 10 * 60 * 1000;
const CONDITION_CAP = 5000;
const FAILED_RUN_CAP = 20;

export type Condition = { key: string; type: AlertType; entityType: AlertEntity; entityId: string; detail: string | null };

type VictimConditionRow = { id: string; triage_priority: string };
type SupplyConditionRow = { id: string; quantity: number; min_stock: number };
type RunConditionRow = { id: string; status: string; error_code: string | null };
type ConflictConditionRow = { id: string; record_type: string; record_id: string };

// What is true right now, read from the existing tables. Missing quantity or minimum values are skipped, never guessed.
export async function readConditions(db: import("expo-sqlite").SQLiteDatabase, now: Date = new Date()): Promise<Condition[]> {
  const conditions: Condition[] = [];

  const marks = HIGH_PRIORITY_TRIAGE.map(() => "?").join(", ");
  const victims = await db.getAllAsync<VictimConditionRow>(
    `SELECT id, triage_priority FROM victims_casualties WHERE triage_priority IN (${marks}) ORDER BY id LIMIT ${CONDITION_CAP}`,
    ...HIGH_PRIORITY_TRIAGE,
  );
  for (const v of victims) {
    conditions.push({ key: `VICTIM:${v.id}`, type: "VICTIM_HIGH_PRIORITY", entityType: "VICTIM", entityId: v.id, detail: v.triage_priority });
  }

  // Same rule as isLowStock in models.ts: at or below the minimum. Nothing left is its own, more serious condition.
  const supplies = await db.getAllAsync<SupplyConditionRow>(
    `SELECT id, quantity, min_stock FROM inventory_supplies
     WHERE quantity IS NOT NULL AND min_stock IS NOT NULL AND quantity <= min_stock ORDER BY id LIMIT ${CONDITION_CAP}`,
  );
  for (const s of supplies) {
    const out = s.quantity <= 0;
    conditions.push({
      key: `SUPPLY:${s.id}:${out ? "OUT" : "LOW"}`,
      type: out ? "OUT_OF_STOCK" : "LOW_STOCK",
      entityType: "SUPPLY",
      entityId: s.id,
      detail: `${s.quantity}/${s.min_stock}`,
    });
  }

  // A failed or unfinished attempt stays a problem until a LATER attempt succeeds. A running attempt is not a failure.
  const lastSuccess = await db.getFirstAsync<{ t: string | null }>("SELECT MAX(started_at) AS t FROM sync_history WHERE status = 'SYNCED'");
  const staleCutoff = new Date(now.getTime() - STALE_SYNC_MS).toISOString();
  const runs = await db.getAllAsync<RunConditionRow>(
    `SELECT id, status, error_code FROM sync_history
     WHERE (status = 'SYNC_FAILED' OR (status = 'SYNCING' AND started_at < ?))
       AND (? IS NULL OR started_at > ?)
     ORDER BY started_at DESC LIMIT ${FAILED_RUN_CAP}`,
    staleCutoff,
    lastSuccess?.t ?? null,
    lastSuccess?.t ?? null,
  );
  for (const r of runs) {
    conditions.push({
      key: `SYNC_RUN:${r.id}`,
      type: r.status === "SYNC_FAILED" ? "SYNC_FAILED" : "SYNC_UNFINISHED",
      entityType: "SYNC_RUN",
      entityId: r.id,
      detail: r.error_code,
    });
  }

  const conflicts = await db.getAllAsync<ConflictConditionRow>(
    `SELECT id, record_type, record_id FROM sync_conflicts WHERE status = 'OPEN' ORDER BY detected_at DESC LIMIT 200`,
  );
  for (const c of conflicts) {
    conditions.push({ key: `SYNC_CONFLICT:${c.id}`, type: "SYNC_CONFLICT", entityType: "SYNC_CONFLICT", entityId: c.id, detail: `${c.record_type}|${c.record_id}` });
  }
  return conditions;
}

export type RefreshResult = { created: { id: string; type: AlertType }[]; resolved: number };

// Brings the stored episodes in line with the real conditions. One transaction, so two refreshes can never leave a
// half-done state (the unique index uq_alert_open also refuses a second open episode for one condition).
export async function refreshAlerts(now: Date = new Date()): Promise<RefreshResult> {
  try {
    return await withTransaction(async (db) => {
      const conditions = await readConditions(db, now);
      const open = await db.getAllAsync<{ id: string; alert_key: string; alert_type: string; detail: string | null }>(
        "SELECT id, alert_key, alert_type, detail FROM alert_states WHERE state <> 'RESOLVED'",
      );
      const openByKey = new Map(open.map((row) => [row.alert_key, row]));
      const seen = new Set<string>();
      const stamp = now.toISOString();
      const result: RefreshResult = { created: [], resolved: 0 };

      for (const condition of conditions) {
        seen.add(condition.key);
        const existing = openByKey.get(condition.key);
        if (existing) {
          if (existing.alert_type !== condition.type || existing.detail !== condition.detail) {
            await db.runAsync("UPDATE alert_states SET alert_type = ?, detail = ? WHERE id = ?", condition.type, condition.detail, existing.id);
          }
          continue;
        }
        const id = newId();
        await db.runAsync(
          `INSERT INTO alert_states (id, alert_key, alert_type, entity_type, entity_id, state, detail, created_at)
           VALUES (?, ?, ?, ?, ?, 'ACTIVE', ?, ?)`,
          id,
          condition.key,
          condition.type,
          condition.entityType,
          condition.entityId,
          condition.detail,
          stamp,
        );
        result.created.push({ id, type: condition.type });
      }

      for (const row of open) {
        if (seen.has(row.alert_key)) continue;
        await db.runAsync("UPDATE alert_states SET state = 'RESOLVED', resolved_at = ? WHERE id = ?", stamp, row.id);
        result.resolved += 1;
      }
      return result;
    });
  } catch (error) {
    throw toDataError(error);
  }
}

// ---- What the user can do with an alert (these change the alert's own row only) ----

export async function acknowledgeAlert(id: string): Promise<boolean> {
  try {
    const result = await withDatabase((db) =>
      db.runAsync("UPDATE alert_states SET state = 'ACKNOWLEDGED', acknowledged_at = ? WHERE id = ? AND state = 'ACTIVE'", nowUtc(), id),
    );
    return result.changes === 1;
  } catch (error) {
    throw toDataError(error);
  }
}

// Hides the alert from the active views. The condition itself is untouched, and no new alert is raised for it while it lasts.
export async function dismissAlert(id: string): Promise<boolean> {
  try {
    const result = await withDatabase((db) =>
      db.runAsync(
        "UPDATE alert_states SET state = 'DISMISSED', dismissed_at = ? WHERE id = ? AND state IN ('ACTIVE', 'ACKNOWLEDGED')",
        nowUtc(),
        id,
      ),
    );
    return result.changes === 1;
  } catch (error) {
    throw toDataError(error);
  }
}

// ---- Notifications bookkeeping: a notification is sent at most once per episode ----

export async function listUnnotifiedActive(): Promise<{ id: string; type: AlertType }[]> {
  try {
    const rows = await withDatabase((db) =>
      db.getAllAsync<{ id: string; alert_type: string }>(
        "SELECT id, alert_type FROM alert_states WHERE state = 'ACTIVE' AND notified_at IS NULL ORDER BY created_at, id",
      ),
    );
    return rows.map((r) => ({ id: r.id, type: r.alert_type as AlertType }));
  } catch (error) {
    throw toDataError(error);
  }
}

export async function markNotified(ids: string[]): Promise<void> {
  try {
    const stamp = nowUtc();
    await withTransaction(async (db) => {
      for (const id of ids) await db.runAsync("UPDATE alert_states SET notified_at = ? WHERE id = ? AND notified_at IS NULL", stamp, id);
    });
  } catch (error) {
    throw toDataError(error);
  }
}

// When notifications are switched on, alerts that already exist are not announced: only new ones are.
export async function markAllOpenNotified(): Promise<void> {
  try {
    await withDatabase((db) =>
      db.runAsync("UPDATE alert_states SET notified_at = ? WHERE state <> 'RESOLVED' AND notified_at IS NULL", nowUtc()),
    );
  } catch (error) {
    throw toDataError(error);
  }
}

// ---- Reading ----

export type AlertContext = {
  supplyName: string | null;
  unit: string | null;
  quantity: number | null;
  minStock: number | null;
  currentTriage: string | null;
  incidentId: string | null;
  incidentTitle: string | null;
  peerDeviceId: string | null;
  runStartedAt: string | null;
  runErrorCode: string | null;
  conflictRecordType: string | null;
  conflictRecordId: string | null;
};

export type AlertItem = {
  id: string;
  type: AlertType;
  entityType: AlertEntity;
  entityId: string;
  state: AlertState;
  detail: string | null;
  createdAt: string;
  acknowledgedAt: string | null;
  dismissedAt: string | null;
  resolvedAt: string | null;
  context: AlertContext;
};

export type AlertGroup = "ACTIVE" | "ACKNOWLEDGED" | "HISTORY";
const GROUP_STATES: Record<AlertGroup, readonly AlertState[]> = {
  ACTIVE: ["ACTIVE"],
  ACKNOWLEDGED: ["ACKNOWLEDGED"],
  HISTORY: ["RESOLVED", "DISMISSED"],
};

type RawAlert = {
  id: string;
  alert_type: string;
  entity_type: string;
  entity_id: string;
  state: string;
  detail: string | null;
  created_at: string;
  acknowledged_at: string | null;
  dismissed_at: string | null;
  resolved_at: string | null;
  supply_name: string | null;
  unit: string | null;
  quantity: number | null;
  min_stock: number | null;
  current_triage: string | null;
  incident_id: string | null;
  incident_title: string | null;
  peer_device_id: string | null;
  run_started_at: string | null;
  run_error: string | null;
  conflict_type: string | null;
  conflict_record: string | null;
};

// The extra columns come from the live records, so an alert shows the real name and numbers. Only non-personal fields
// are read: never a victim's name, notes, age or area.
export async function listAlerts(group: AlertGroup, limit = 100): Promise<AlertItem[]> {
  try {
    const states = GROUP_STATES[group];
    const marks = states.map(() => "?").join(", ");
    const rows = await withDatabase((db) =>
      db.getAllAsync<RawAlert>(
        `SELECT a.id, a.alert_type, a.entity_type, a.entity_id, a.state, a.detail, a.created_at, a.acknowledged_at, a.dismissed_at, a.resolved_at,
                s.name AS supply_name, s.unit AS unit, s.quantity AS quantity, s.min_stock AS min_stock,
                v.triage_priority AS current_triage, v.incident_id AS incident_id, i.title AS incident_title,
                h.peer_device_id AS peer_device_id, h.started_at AS run_started_at, h.error_code AS run_error,
                c.record_type AS conflict_type, c.record_id AS conflict_record
           FROM alert_states a
           LEFT JOIN inventory_supplies s ON a.entity_type = 'SUPPLY' AND s.id = a.entity_id
           LEFT JOIN victims_casualties v ON a.entity_type = 'VICTIM' AND v.id = a.entity_id
           LEFT JOIN emergency_incidents i ON i.id = v.incident_id
           LEFT JOIN sync_history h ON a.entity_type = 'SYNC_RUN' AND h.id = a.entity_id
           LEFT JOIN sync_conflicts c ON a.entity_type = 'SYNC_CONFLICT' AND c.id = a.entity_id
          WHERE a.state IN (${marks})
          ORDER BY COALESCE(a.resolved_at, a.dismissed_at, a.created_at) DESC, a.id
          LIMIT ?`,
        ...states,
        Math.max(1, Math.min(500, Math.trunc(limit))),
      ),
    );
    return rows.map((r) => ({
      id: r.id,
      type: r.alert_type as AlertType,
      entityType: r.entity_type as AlertEntity,
      entityId: r.entity_id,
      state: r.state as AlertState,
      detail: r.detail,
      createdAt: r.created_at,
      acknowledgedAt: r.acknowledged_at,
      dismissedAt: r.dismissed_at,
      resolvedAt: r.resolved_at,
      context: {
        supplyName: r.supply_name,
        unit: r.unit,
        quantity: r.quantity,
        minStock: r.min_stock,
        currentTriage: r.current_triage,
        incidentId: r.incident_id,
        incidentTitle: r.incident_title,
        peerDeviceId: r.peer_device_id,
        runStartedAt: r.run_started_at,
        runErrorCode: r.run_error,
        conflictRecordType: r.conflict_type,
        conflictRecordId: r.conflict_record,
      },
    }));
  } catch (error) {
    throw toDataError(error);
  }
}

export async function countActiveAlerts(): Promise<number> {
  try {
    const row = await withDatabase((db) => db.getFirstAsync<{ n: number }>("SELECT COUNT(*) AS n FROM alert_states WHERE state = 'ACTIVE'"));
    return row?.n ?? 0;
  } catch (error) {
    throw toDataError(error);
  }
}
