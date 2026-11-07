import { recordChange, recordCreated } from "./auditRepository";
import { withDatabase, withTransaction } from "./database";
import { DataError, toDataError } from "./errors";
import { newId, nowUtc } from "./ids";
import {
  INCIDENT_LIMITS,
  INCIDENT_STATUSES,
  type Incident,
  type IncidentCounts,
  type IncidentStatus,
  type IncidentSummary,
  isIncidentStatus,
} from "./models";
import {
  SEARCH_MAX,
  clampLimit,
  likePattern,
  optionalText,
  requireId,
  requireOneOf,
  requireText,
} from "./validation";

type IncidentRow = {
  id: string;
  title: string;
  description: string | null;
  status: string;
  reported_by: string;
  created_at: string;
  updated_at: string;
  closed_at: string | null;
};

const COLUMNS = "id, title, description, status, reported_by, created_at, updated_at, closed_at";
const TITLE_MAX = INCIDENT_LIMITS.titleMax;
const DESCRIPTION_MAX = INCIDENT_LIMITS.descriptionMax;

function toIncident(row: IncidentRow): Incident {
  if (!isIncidentStatus(row.status)) {
    throw new DataError("invalid-data", "Incident row has an unknown status.");
  }
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    status: row.status,
    reportedBy: row.reported_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    closedAt: row.closed_at,
  };
}

export type NewIncident = { title: string; description?: string | null; reportedBy: string };
export type IncidentChanges = { title?: string; description?: string | null; status?: IncidentStatus };

export async function createIncident(input: NewIncident): Promise<Incident> {
  try {
    const title = requireText(input.title, "Title", TITLE_MAX);
    const description = optionalText(input.description, "Description", DESCRIPTION_MAX);
    const reportedBy = requireId(input.reportedBy, "Reporting rescuer");
    const id = newId();
    const now = nowUtc();
    await withTransaction(async (db) => {
      await db.runAsync(
        `INSERT INTO emergency_incidents (${COLUMNS}) VALUES (?, ?, ?, 'OPEN', ?, ?, ?, NULL)`,
        id,
        title,
        description,
        reportedBy,
        now,
        now,
      );
      await recordCreated(db, "INCIDENT", id, { status: "OPEN" });
    });
    return { id, title, description, status: "OPEN", reportedBy, createdAt: now, updatedAt: now, closedAt: null };
  } catch (error) {
    throw toDataError(error);
  }
}

export async function getIncident(id: string): Promise<Incident | null> {
  try {
    const row = await withDatabase((db) =>
      db.getFirstAsync<IncidentRow>(`SELECT ${COLUMNS} FROM emergency_incidents WHERE id = ?`, id),
    );
    return row ? toIncident(row) : null;
  } catch (error) {
    throw toDataError(error);
  }
}

export type IncidentListOptions = {
  status?: IncidentStatus;
  // Partial, case-insensitive (ASCII letters) match on the title or the description.
  search?: string;
  // "newest" (default): most recently created first.
  // "active-first": Open and In progress before Closed, then most recently updated first.
  orderBy?: "newest" | "active-first";
  limit?: number; // default 100, maximum 500
};

type IncidentSummaryRow = IncidentRow & { victim_count: number };

// Each incident comes with its linked-victim count, counted by the database.
export async function listIncidents(options: IncidentListOptions = {}): Promise<IncidentSummary[]> {
  try {
    const limit = clampLimit(options.limit);
    const status = options.status === undefined ? null : requireOneOf(options.status, INCIDENT_STATUSES, "Status");
    const term = (options.search ?? "").trim().slice(0, SEARCH_MAX);
    const pattern = term.length > 0 ? likePattern(term) : null;
    const orderBy = requireOneOf(options.orderBy ?? "newest", ["newest", "active-first"] as const, "Order");
    const order =
      orderBy === "active-first"
        ? "CASE i.status WHEN 'CLOSED' THEN 1 ELSE 0 END, i.updated_at DESC, i.id"
        : "i.created_at DESC, i.id";
    const rows = await withDatabase((db) =>
      db.getAllAsync<IncidentSummaryRow>(
        `SELECT i.id, i.title, i.description, i.status, i.reported_by, i.created_at, i.updated_at, i.closed_at,
                (SELECT COUNT(*) FROM victims_casualties v WHERE v.incident_id = i.id) AS victim_count
         FROM emergency_incidents i
         WHERE (? IS NULL OR i.status = ?)
           AND (? IS NULL OR i.title LIKE ? ESCAPE '\\' OR i.description LIKE ? ESCAPE '\\')
         ORDER BY ${order} LIMIT ?`,
        status,
        status,
        pattern,
        pattern,
        pattern,
        limit,
      ),
    );
    return rows.map((row) => ({ ...toIncident(row), victimCount: row.victim_count }));
  } catch (error) {
    throw toDataError(error);
  }
}

// Real totals from the database: all incidents and one count per status.
export async function countIncidentsByStatus(): Promise<IncidentCounts> {
  try {
    const rows = await withDatabase((db) =>
      db.getAllAsync<{ status: string; n: number }>("SELECT status, COUNT(*) AS n FROM emergency_incidents GROUP BY status"),
    );
    const counts: IncidentCounts = { total: 0, OPEN: 0, IN_PROGRESS: 0, CLOSED: 0 };
    for (const row of rows) {
      if (!isIncidentStatus(row.status)) throw new DataError("invalid-data", "Incident row has an unknown status.");
      counts[row.status] = row.n;
      counts.total += row.n;
    }
    return counts;
  } catch (error) {
    throw toDataError(error);
  }
}

// Changing status to CLOSED sets closed_at; moving it back to OPEN or IN_PROGRESS clears it.
export async function updateIncident(id: string, changes: IncidentChanges): Promise<Incident> {
  try {
    return await withTransaction(async (db) => {
      const row = await db.getFirstAsync<IncidentRow>(`SELECT ${COLUMNS} FROM emergency_incidents WHERE id = ?`, id);
      if (!row) throw new DataError("not-found", "Incident not found.");
      const current = toIncident(row);

      const title = changes.title === undefined ? current.title : requireText(changes.title, "Title", TITLE_MAX);
      const description =
        changes.description === undefined
          ? current.description
          : optionalText(changes.description, "Description", DESCRIPTION_MAX);
      const status =
        changes.status === undefined ? current.status : requireOneOf(changes.status, INCIDENT_STATUSES, "Status");
      const now = nowUtc();
      const closedAt = status === "CLOSED" ? (current.status === "CLOSED" ? current.closedAt : now) : null;

      await db.runAsync(
        `UPDATE emergency_incidents SET title = ?, description = ?, status = ?, closed_at = ?, updated_at = ? WHERE id = ?`,
        title,
        description,
        status,
        closedAt,
        now,
        id,
      );
      await recordChange(
        db,
        "INCIDENT",
        id,
        { title: current.title, description: current.description, status: current.status },
        { title, description, status },
      );
      return { ...current, title, description, status, closedAt, updatedAt: now };
    });
  } catch (error) {
    throw toDataError(error);
  }
}

// For test clean-up only; no screen calls this. Refused while victims still reference the incident.
export async function deleteIncident(id: string): Promise<boolean> {
  try {
    const result = await withDatabase((db) => db.runAsync("DELETE FROM emergency_incidents WHERE id = ?", id));
    return result.changes === 1;
  } catch (error) {
    throw toDataError(error);
  }
}
