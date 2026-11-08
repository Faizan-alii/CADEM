import { withDatabase } from "./database";
import { toDataError } from "./errors";
import { type DateRange, rangeClause } from "./rangeClause";

// Read-only summary queries for the Emergency Overview dashboard. They only count and list; nothing is written.
// Incident and victim counts come from the existing countIncidentsByStatus / countVictimsByPriority.

// ---- Inventory ----

export type StockCounts = {
  total: number;
  // quantity is at or below the minimum stock: the same rule as isLowStock in models.ts. Includes out-of-stock items.
  low: number;
  // nothing left (quantity 0 or less). Always also counted in `low`.
  out: number;
  // total - low
  ok: number;
};

// One query for all supplies. A missing or invalid quantity or minimum is counted as low/out, never as available.
// `range` (reports only) limits the count to supplies changed inside that date range; the dashboard passes nothing.
export async function countSupplyStock(range: DateRange | null = null): Promise<StockCounts> {
  try {
    const where = rangeClause(["updated_at"], range);
    const row = await withDatabase((db) =>
      db.getFirstAsync<{ total: number; low: number | null; out: number | null }>(
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN quantity IS NULL OR min_stock IS NULL OR quantity <= min_stock THEN 1 ELSE 0 END) AS low,
                SUM(CASE WHEN quantity IS NULL OR quantity <= 0 THEN 1 ELSE 0 END) AS out
         FROM inventory_supplies WHERE ${where.sql}`,
        ...where.params,
      ),
    );
    const total = row?.total ?? 0;
    const low = row?.low ?? 0;
    const out = row?.out ?? 0;
    return { total, low, out, ok: total - low };
  } catch (error) {
    throw toDataError(error);
  }
}

// ---- Recent activity ----

export type RecentKind = "INCIDENT" | "VICTIM" | "SUPPLY";
export type RecentRecord = {
  kind: RecentKind;
  id: string;
  // Incident: the title. Victim: the triage priority (never the name). Supply: the supply name.
  detail: string;
  createdAt: string;
  updatedAt: string;
};

const TIMESTAMP_PATTERN = "????-??-??T??:??:??.???Z";

// The most recently created or updated incidents, victims and supplies, newest first. Rows whose update time is not a
// valid timestamp are left out. Supplies have no creation time, so it equals the update time.
export async function listRecentRecords(limit: number): Promise<RecentRecord[]> {
  try {
    const rows = await withDatabase((db) =>
      db.getAllAsync<{ kind: string; id: string; detail: string; created_at: string; updated_at: string }>(
        // Each table gives its own newest rows first (read in order through its updated_at index), then the three short
        // lists are merged. The result is the same as sorting all records together, without reading every record.
        `SELECT kind, id, detail, created_at, updated_at FROM (
           SELECT * FROM (SELECT 'INCIDENT' AS kind, id, title AS detail, created_at, updated_at FROM emergency_incidents
                          WHERE updated_at GLOB '${TIMESTAMP_PATTERN}' ORDER BY updated_at DESC, id LIMIT ?1)
           UNION ALL
           SELECT * FROM (SELECT 'VICTIM', id, triage_priority, created_at, updated_at FROM victims_casualties
                          WHERE updated_at GLOB '${TIMESTAMP_PATTERN}' ORDER BY updated_at DESC, id LIMIT ?1)
           UNION ALL
           SELECT * FROM (SELECT 'SUPPLY', id, name, updated_at, updated_at FROM inventory_supplies
                          WHERE updated_at GLOB '${TIMESTAMP_PATTERN}' ORDER BY updated_at DESC, id LIMIT ?1)
         )
         ORDER BY updated_at DESC, id
         LIMIT ?1`,
        Math.max(1, Math.min(50, Math.trunc(limit))),
      ),
    );
    return rows.map((row) => ({
      kind: row.kind as RecentKind,
      id: row.id,
      detail: row.detail,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  } catch (error) {
    throw toDataError(error);
  }
}

// ---- Synchronization ----

export type SyncSummary = {
  // finish time of the newest run that ended as SYNCED, or null if there never was one
  lastSyncedAt: string | null;
  // the newest run of any kind, or null if there never was one
  lastRun: { status: string; errorCode: string | null; startedAt: string; finishedAt: string | null } | null;
  openConflicts: number;
};

// What the existing Phase 08 tables record about synchronization. Pending (not yet synced) changes are not tracked.
export async function getSyncSummary(): Promise<SyncSummary> {
  try {
    return await withDatabase(async (db) => {
      const last = await db.getFirstAsync<{ finished_at: string }>(
        "SELECT finished_at FROM sync_history WHERE status = 'SYNCED' AND finished_at IS NOT NULL ORDER BY finished_at DESC LIMIT 1",
      );
      const run = await db.getFirstAsync<{ status: string; error_code: string | null; started_at: string; finished_at: string | null }>(
        "SELECT status, error_code, started_at, finished_at FROM sync_history ORDER BY started_at DESC LIMIT 1",
      );
      const conflicts = await db.getFirstAsync<{ n: number }>("SELECT COUNT(*) AS n FROM sync_conflicts WHERE status = 'OPEN'");
      return {
        lastSyncedAt: last?.finished_at ?? null,
        lastRun: run ? { status: run.status, errorCode: run.error_code, startedAt: run.started_at, finishedAt: run.finished_at } : null,
        openConflicts: conflicts?.n ?? 0,
      };
    });
  } catch (error) {
    throw toDataError(error);
  }
}
