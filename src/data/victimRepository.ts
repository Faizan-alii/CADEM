import { withDatabase, withTransaction } from "./database";
import { DataError, toDataError } from "./errors";
import { newId, nowUtc } from "./ids";
import {
  TRIAGE_PRIORITIES,
  VICTIM_STATUSES,
  type TriagePriority,
  type Victim,
  type VictimStatus,
  isTriagePriority,
  isVictimStatus,
} from "./models";
import {
  clampLimit,
  optionalText,
  optionalWholeNumber,
  requireId,
  requireOneOf,
} from "./validation";

type VictimRow = {
  id: string;
  incident_id: string | null;
  label: string | null;
  age_years: number | null;
  triage_priority: string;
  status: string;
  notes: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
};

const COLUMNS =
  "id, incident_id, label, age_years, triage_priority, status, notes, created_by, created_at, updated_at";
const LABEL_MAX = 80;
const NOTES_MAX = 500;

function toVictim(row: VictimRow): Victim {
  if (!isTriagePriority(row.triage_priority) || !isVictimStatus(row.status)) {
    throw new DataError("invalid-data", "Victim row has an unknown triage priority or status.");
  }
  return {
    id: row.id,
    incidentId: row.incident_id,
    label: row.label,
    ageYears: row.age_years,
    triagePriority: row.triage_priority,
    status: row.status,
    notes: row.notes,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// DECEASED is a final classification, not a level of severity: such a record is never "in care".
function checkTriageAndStatus(triage: TriagePriority, status: VictimStatus): void {
  if (triage === "DECEASED" && status === "IN_CARE") {
    throw new DataError("invalid-input", "A DECEASED record cannot be IN_CARE.");
  }
}

export type NewVictim = {
  incidentId?: string | null;
  label?: string | null;
  ageYears?: number | null;
  triagePriority: TriagePriority;
  status?: VictimStatus;
  notes?: string | null;
  createdBy: string;
};
export type VictimChanges = Partial<Omit<NewVictim, "createdBy">>;

export async function createVictim(input: NewVictim): Promise<Victim> {
  try {
    const triage = requireOneOf(input.triagePriority, TRIAGE_PRIORITIES, "Triage priority");
    const status = input.status === undefined ? "REGISTERED" : requireOneOf(input.status, VICTIM_STATUSES, "Status");
    checkTriageAndStatus(triage, status);
    const victim: Victim = {
      id: newId(),
      incidentId: input.incidentId ?? null,
      label: optionalText(input.label, "Label", LABEL_MAX),
      ageYears: optionalWholeNumber(input.ageYears, "Age", 0, 120),
      triagePriority: triage,
      status,
      notes: optionalText(input.notes, "Notes", NOTES_MAX),
      createdBy: requireId(input.createdBy, "Creating rescuer"),
      createdAt: nowUtc(),
      updatedAt: "",
    };
    victim.updatedAt = victim.createdAt;
    await withDatabase((db) =>
      db.runAsync(
        `INSERT INTO victims_casualties (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        victim.id,
        victim.incidentId,
        victim.label,
        victim.ageYears,
        victim.triagePriority,
        victim.status,
        victim.notes,
        victim.createdBy,
        victim.createdAt,
        victim.updatedAt,
      ),
    );
    return victim;
  } catch (error) {
    throw toDataError(error);
  }
}

export async function getVictim(id: string): Promise<Victim | null> {
  try {
    const row = await withDatabase((db) =>
      db.getFirstAsync<VictimRow>(`SELECT ${COLUMNS} FROM victims_casualties WHERE id = ?`, id),
    );
    return row ? toVictim(row) : null;
  } catch (error) {
    throw toDataError(error);
  }
}

// Newest first. Default limit 100, maximum 500.
export async function listVictims(
  options: { incidentId?: string; triagePriority?: TriagePriority; limit?: number } = {},
): Promise<Victim[]> {
  try {
    const limit = clampLimit(options.limit);
    const incidentId = options.incidentId ?? null;
    const triage =
      options.triagePriority === undefined
        ? null
        : requireOneOf(options.triagePriority, TRIAGE_PRIORITIES, "Triage priority");
    const rows = await withDatabase((db) =>
      db.getAllAsync<VictimRow>(
        `SELECT ${COLUMNS} FROM victims_casualties
         WHERE (? IS NULL OR incident_id = ?) AND (? IS NULL OR triage_priority = ?)
         ORDER BY created_at DESC, id LIMIT ?`,
        incidentId,
        incidentId,
        triage,
        triage,
        limit,
      ),
    );
    return rows.map(toVictim);
  } catch (error) {
    throw toDataError(error);
  }
}

// Pass null to clear incidentId, label, ageYears or notes; leave a field out to keep it.
export async function updateVictim(id: string, changes: VictimChanges): Promise<Victim> {
  try {
    return await withTransaction(async (db) => {
      const row = await db.getFirstAsync<VictimRow>(`SELECT ${COLUMNS} FROM victims_casualties WHERE id = ?`, id);
      if (!row) throw new DataError("not-found", "Victim record not found.");
      const current = toVictim(row);

      const next: Victim = {
        ...current,
        incidentId: changes.incidentId === undefined ? current.incidentId : changes.incidentId,
        label: changes.label === undefined ? current.label : optionalText(changes.label, "Label", LABEL_MAX),
        ageYears:
          changes.ageYears === undefined ? current.ageYears : optionalWholeNumber(changes.ageYears, "Age", 0, 120),
        triagePriority:
          changes.triagePriority === undefined
            ? current.triagePriority
            : requireOneOf(changes.triagePriority, TRIAGE_PRIORITIES, "Triage priority"),
        status: changes.status === undefined ? current.status : requireOneOf(changes.status, VICTIM_STATUSES, "Status"),
        notes: changes.notes === undefined ? current.notes : optionalText(changes.notes, "Notes", NOTES_MAX),
        updatedAt: nowUtc(),
      };
      checkTriageAndStatus(next.triagePriority, next.status);

      await db.runAsync(
        `UPDATE victims_casualties
         SET incident_id = ?, label = ?, age_years = ?, triage_priority = ?, status = ?, notes = ?, updated_at = ?
         WHERE id = ?`,
        next.incidentId,
        next.label,
        next.ageYears,
        next.triagePriority,
        next.status,
        next.notes,
        next.updatedAt,
        id,
      );
      return next;
    });
  } catch (error) {
    throw toDataError(error);
  }
}

// For test clean-up only; no screen calls this.
export async function deleteVictim(id: string): Promise<boolean> {
  try {
    const result = await withDatabase((db) => db.runAsync("DELETE FROM victims_casualties WHERE id = ?", id));
    return result.changes === 1;
  } catch (error) {
    throw toDataError(error);
  }
}
