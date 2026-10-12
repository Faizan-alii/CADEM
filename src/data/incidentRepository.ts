import { withDatabase, withTransaction } from "./database";
import { DataError, toDataError } from "./errors";
import { newId, nowUtc } from "./ids";
import { INCIDENT_STATUSES, type Incident, type IncidentStatus, isIncidentStatus } from "./models";
import {
  clampLimit,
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
const TITLE_MAX = 120;
const DESCRIPTION_MAX = 2000;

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
    await withDatabase((db) =>
      db.runAsync(
        `INSERT INTO emergency_incidents (${COLUMNS}) VALUES (?, ?, ?, 'OPEN', ?, ?, ?, NULL)`,
        id,
        title,
        description,
        reportedBy,
        now,
        now,
      ),
    );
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

// Newest first. Default limit 100, maximum 500.
export async function listIncidents(options: { status?: IncidentStatus; limit?: number } = {}): Promise<Incident[]> {
  try {
    const limit = clampLimit(options.limit);
    const status = options.status === undefined ? null : requireOneOf(options.status, INCIDENT_STATUSES, "Status");
    const rows = await withDatabase((db) =>
      db.getAllAsync<IncidentRow>(
        `SELECT ${COLUMNS} FROM emergency_incidents
         WHERE (? IS NULL OR status = ?)
         ORDER BY created_at DESC, id LIMIT ?`,
        status,
        status,
        limit,
      ),
    );
    return rows.map(toIncident);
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
