import { withDatabase } from "./database";
import { toDataError } from "./errors";
import { type DateRange, rangeClause } from "./rangeClause";

// Read-only queries behind the reports. They only SELECT, always with parameters, and return just the columns a report
// shows. Personal text is never selected: no victim name or label, notes, area or age; no audit old/new values.

export const REPORT_ROW_LIMIT = 5000;
const cap = (limit: number | undefined) => Math.max(1, Math.min(REPORT_ROW_LIMIT, Math.trunc(limit ?? REPORT_ROW_LIMIT)));

export type CountByKey = { key: string; count: number };

async function countBy(sql: string, params: (string | number)[]): Promise<CountByKey[]> {
  const rows = await withDatabase((db) => db.getAllAsync<{ k: string; n: number }>(sql, ...params));
  return rows.map((r) => ({ key: r.k, count: r.n }));
}

// ---- Incidents ----

export type IncidentReportRow = { id: string; title: string; status: string; createdAt: string; updatedAt: string; closedAt: string | null; victimCount: number };
export type IncidentReportData = { rows: IncidentReportRow[]; total: number; byStatus: CountByKey[]; linkedVictims: number };

export async function readIncidentReport(range: DateRange | null, limit?: number): Promise<IncidentReportData> {
  try {
    const where = rangeClause(["i.created_at", "i.updated_at"], range);
    const [rows, total, byStatus, linked] = await Promise.all([
      withDatabase((db) =>
        db.getAllAsync<{ id: string; title: string; status: string; created_at: string; updated_at: string; closed_at: string | null; victim_count: number }>(
          `SELECT i.id, i.title, i.status, i.created_at, i.updated_at, i.closed_at,
                  (SELECT COUNT(*) FROM victims_casualties v WHERE v.incident_id = i.id) AS victim_count
             FROM emergency_incidents i WHERE ${where.sql} ORDER BY i.updated_at DESC, i.id LIMIT ?`,
          ...where.params,
          cap(limit),
        ),
      ),
      withDatabase((db) => db.getFirstAsync<{ n: number }>(`SELECT COUNT(*) AS n FROM emergency_incidents i WHERE ${where.sql}`, ...where.params)),
      countBy(`SELECT i.status AS k, COUNT(*) AS n FROM emergency_incidents i WHERE ${where.sql} GROUP BY i.status ORDER BY i.status`, where.params),
      // A victim belongs to at most one incident, so this counts every linked victim once.
      withDatabase((db) =>
        db.getFirstAsync<{ n: number }>(
          `SELECT COUNT(*) AS n FROM victims_casualties v WHERE v.incident_id IN (SELECT i.id FROM emergency_incidents i WHERE ${where.sql})`,
          ...where.params,
        ),
      ),
    ]);
    return {
      rows: rows.map((r) => ({ id: r.id, title: r.title, status: r.status, createdAt: r.created_at, updatedAt: r.updated_at, closedAt: r.closed_at, victimCount: r.victim_count })),
      total: total?.n ?? 0,
      byStatus,
      linkedVictims: linked?.n ?? 0,
    };
  } catch (error) {
    throw toDataError(error);
  }
}

// ---- Victims (no names, notes, areas or ages) ----

export type VictimReportRow = { id: string; triage: string; status: string; incidentId: string | null; incidentTitle: string | null; createdAt: string; updatedAt: string };
export type VictimReportData = { rows: VictimReportRow[]; total: number; byTriage: CountByKey[]; assigned: number };

export async function readVictimReport(range: DateRange | null, limit?: number): Promise<VictimReportData> {
  try {
    const where = rangeClause(["v.created_at", "v.updated_at"], range);
    const [rows, totals, byTriage] = await Promise.all([
      withDatabase((db) =>
        db.getAllAsync<{ id: string; triage_priority: string; status: string; incident_id: string | null; title: string | null; created_at: string; updated_at: string }>(
          `SELECT v.id, v.triage_priority, v.status, v.incident_id, i.title, v.created_at, v.updated_at
             FROM victims_casualties v LEFT JOIN emergency_incidents i ON i.id = v.incident_id
            WHERE ${where.sql} ORDER BY v.updated_at DESC, v.id LIMIT ?`,
          ...where.params,
          cap(limit),
        ),
      ),
      withDatabase((db) =>
        db.getFirstAsync<{ n: number; assigned: number | null }>(
          `SELECT COUNT(*) AS n, SUM(CASE WHEN v.incident_id IS NOT NULL THEN 1 ELSE 0 END) AS assigned FROM victims_casualties v WHERE ${where.sql}`,
          ...where.params,
        ),
      ),
      countBy(`SELECT v.triage_priority AS k, COUNT(*) AS n FROM victims_casualties v WHERE ${where.sql} GROUP BY v.triage_priority`, where.params),
    ]);
    return {
      rows: rows.map((r) => ({ id: r.id, triage: r.triage_priority, status: r.status, incidentId: r.incident_id, incidentTitle: r.title, createdAt: r.created_at, updatedAt: r.updated_at })),
      total: totals?.n ?? 0,
      byTriage,
      assigned: totals?.assigned ?? 0,
    };
  } catch (error) {
    throw toDataError(error);
  }
}

// ---- Inventory ----

export type InventoryReportRow = { id: string; name: string; unit: string; quantity: number; minStock: number; updatedAt: string };
export type UnitTotal = { unit: string; items: number; quantity: number };
export type InventoryReportData = { rows: InventoryReportRow[]; unitTotals: UnitTotal[] };

export async function readInventoryReport(range: DateRange | null, limit?: number): Promise<InventoryReportData> {
  try {
    const where = rangeClause(["s.updated_at"], range);
    const [rows, units] = await Promise.all([
      withDatabase((db) =>
        db.getAllAsync<{ id: string; name: string; unit: string; quantity: number; min_stock: number; updated_at: string }>(
          `SELECT s.id, s.name, s.unit, s.quantity, s.min_stock, s.updated_at FROM inventory_supplies s
            WHERE ${where.sql} ORDER BY s.name COLLATE NOCASE, s.id LIMIT ?`,
          ...where.params,
          cap(limit),
        ),
      ),
      // Quantities are only ever added up WITHIN one unit, never across units.
      withDatabase((db) =>
        db.getAllAsync<{ unit: string; items: number; quantity: number }>(
          `SELECT MIN(s.unit) AS unit, COUNT(*) AS items, SUM(s.quantity) AS quantity FROM inventory_supplies s
            WHERE ${where.sql} GROUP BY s.unit COLLATE NOCASE ORDER BY MIN(s.unit) COLLATE NOCASE`,
          ...where.params,
        ),
      ),
    ]);
    return {
      rows: rows.map((r) => ({ id: r.id, name: r.name, unit: r.unit, quantity: r.quantity, minStock: r.min_stock, updatedAt: r.updated_at })),
      unitTotals: units.map((u) => ({ unit: u.unit, items: u.items, quantity: u.quantity })),
    };
  } catch (error) {
    throw toDataError(error);
  }
}

// ---- Synchronization (the Phase 08 history tables) ----

export type SyncReportRow = {
  id: string;
  peerDeviceId: string;
  status: string;
  errorCode: string | null;
  startedAt: string;
  finishedAt: string | null;
  inserted: number;
  updated: number;
  unchanged: number;
  keptLocal: number;
  conflicts: number;
  failed: number;
};
export type SyncReportData = { rows: SyncReportRow[]; total: number; byStatus: CountByKey[]; completedTotals: { inserted: number; updated: number; unchanged: number; keptLocal: number; conflicts: number }; openConflicts: number; conflictsDetected: number };

export async function readSyncReport(range: DateRange | null, limit?: number): Promise<SyncReportData> {
  try {
    const where = rangeClause(["h.started_at"], range);
    const conflictWhere = rangeClause(["c.detected_at"], range);
    const [rows, total, byStatus, sums, open, detected] = await Promise.all([
      withDatabase((db) =>
        db.getAllAsync<{
          id: string; peer_device_id: string; status: string; error_code: string | null; started_at: string; finished_at: string | null;
          inserted_count: number; updated_count: number; unchanged_count: number; kept_local_count: number; conflict_count: number; failed_count: number;
        }>(
          `SELECT h.id, h.peer_device_id, h.status, h.error_code, h.started_at, h.finished_at, h.inserted_count, h.updated_count,
                  h.unchanged_count, h.kept_local_count, h.conflict_count, h.failed_count
             FROM sync_history h WHERE ${where.sql} ORDER BY h.started_at DESC, h.id LIMIT ?`,
          ...where.params,
          cap(limit),
        ),
      ),
      withDatabase((db) => db.getFirstAsync<{ n: number }>(`SELECT COUNT(*) AS n FROM sync_history h WHERE ${where.sql}`, ...where.params)),
      countBy(`SELECT h.status AS k, COUNT(*) AS n FROM sync_history h WHERE ${where.sql} GROUP BY h.status ORDER BY h.status`, where.params),
      // Record counts are added up for COMPLETED runs only; a failed or unfinished run may have counted only part of its work.
      withDatabase((db) =>
        db.getFirstAsync<{ i: number | null; u: number | null; n: number | null; k: number | null; c: number | null }>(
          `SELECT SUM(h.inserted_count) AS i, SUM(h.updated_count) AS u, SUM(h.unchanged_count) AS n, SUM(h.kept_local_count) AS k, SUM(h.conflict_count) AS c
             FROM sync_history h WHERE h.status = 'SYNCED' AND ${where.sql}`,
          ...where.params,
        ),
      ),
      withDatabase((db) => db.getFirstAsync<{ n: number }>("SELECT COUNT(*) AS n FROM sync_conflicts WHERE status = 'OPEN'")),
      withDatabase((db) => db.getFirstAsync<{ n: number }>(`SELECT COUNT(*) AS n FROM sync_conflicts c WHERE ${conflictWhere.sql}`, ...conflictWhere.params)),
    ]);
    return {
      rows: rows.map((r) => ({
        id: r.id, peerDeviceId: r.peer_device_id, status: r.status, errorCode: r.error_code, startedAt: r.started_at, finishedAt: r.finished_at,
        inserted: r.inserted_count, updated: r.updated_count, unchanged: r.unchanged_count, keptLocal: r.kept_local_count, conflicts: r.conflict_count, failed: r.failed_count,
      })),
      total: total?.n ?? 0,
      byStatus,
      completedTotals: { inserted: sums?.i ?? 0, updated: sums?.u ?? 0, unchanged: sums?.n ?? 0, keptLocal: sums?.k ?? 0, conflicts: sums?.c ?? 0 },
      openConflicts: open?.n ?? 0,
      conflictsDetected: detected?.n ?? 0,
    };
  } catch (error) {
    throw toDataError(error);
  }
}

// ---- Audit (who/what/when/where only: the stored old and new values are NOT read) ----

export type AuditReportRow = { id: string; createdAt: string; action: string; entityType: string; entityId: string; deviceId: string; actorId: string | null; origin: string };
export type AuditReportData = { rows: AuditReportRow[]; total: number; byAction: CountByKey[] };

export async function readAuditReport(range: DateRange | null, limit?: number): Promise<AuditReportData> {
  try {
    const where = rangeClause(["a.created_at"], range);
    const [rows, total, byAction] = await Promise.all([
      withDatabase((db) =>
        db.getAllAsync<{ id: string; created_at: string; action: string; entity_type: string; entity_id: string; device_id: string; actor_id: string | null; origin: string }>(
          `SELECT a.id, a.created_at, a.action, a.entity_type, a.entity_id, a.device_id, a.actor_id, a.origin
             FROM audit_events a WHERE ${where.sql} ORDER BY a.created_at DESC, a.id LIMIT ?`,
          ...where.params,
          cap(limit),
        ),
      ),
      withDatabase((db) => db.getFirstAsync<{ n: number }>(`SELECT COUNT(*) AS n FROM audit_events a WHERE ${where.sql}`, ...where.params)),
      countBy(`SELECT a.action AS k, COUNT(*) AS n FROM audit_events a WHERE ${where.sql} GROUP BY a.action ORDER BY a.action`, where.params),
    ]);
    return {
      rows: rows.map((r) => ({ id: r.id, createdAt: r.created_at, action: r.action, entityType: r.entity_type, entityId: r.entity_id, deviceId: r.device_id, actorId: r.actor_id, origin: r.origin })),
      total: total?.n ?? 0,
      byAction,
    };
  } catch (error) {
    throw toDataError(error);
  }
}
