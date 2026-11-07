import { recordChange, recordCreated } from "./auditRepository";
import { withDatabase, withTransaction } from "./database";
import { DataError, toDataError } from "./errors";
import { newId, nowUtc } from "./ids";
import {
  TRIAGE_PRIORITIES,
  VICTIM_LIMITS,
  VICTIM_STATUSES,
  type TriagePriority,
  type Victim,
  type VictimCounts,
  type VictimStatus,
  isTriagePriority,
  isVictimStatus,
} from "./models";
import {
  SEARCH_MAX,
  clampLimit,
  likePattern,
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
  area: string | null;
  triage_priority: string;
  status: string;
  notes: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
};

const COLUMNS =
  "id, incident_id, label, age_years, area, triage_priority, status, notes, created_by, created_at, updated_at";
const LABEL_MAX = VICTIM_LIMITS.labelMax;
const NOTES_MAX = VICTIM_LIMITS.notesMax;
const AGE_MAX = VICTIM_LIMITS.ageMax;
const AREA_MAX = VICTIM_LIMITS.areaMax;

// The fields the audit trail looks at (see auditRepository.ts: only non-personal values are ever stored).
function auditFields(v: Victim): Record<string, string | number | null> {
  return { label: v.label, age_years: v.ageYears, area: v.area, notes: v.notes, triage_priority: v.triagePriority, status: v.status, incident_id: v.incidentId };
}

function toVictim(row: VictimRow): Victim {
  if (!isTriagePriority(row.triage_priority) || !isVictimStatus(row.status)) {
    throw new DataError("invalid-data", "Victim row has an unknown triage priority or status.");
  }
  return {
    id: row.id,
    incidentId: row.incident_id,
    label: row.label,
    ageYears: row.age_years,
    area: row.area,
    triagePriority: row.triage_priority,
    status: row.status,
    notes: row.notes,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// DECEASED is a final classification, not a level of severity: such a record is never "in care".
// MISSING means the person has not been found, so the record cannot be in care or transferred either; when the person is
// found, the triage priority is changed to their real category.
function checkTriageAndStatus(triage: TriagePriority, status: VictimStatus): void {
  if (triage === "DECEASED" && status === "IN_CARE") {
    throw new DataError("invalid-input", "A DECEASED record cannot be IN_CARE.");
  }
  if (triage === "MISSING" && (status === "IN_CARE" || status === "TRANSFERRED")) {
    throw new DataError("invalid-input", "A MISSING record cannot be IN_CARE or TRANSFERRED.");
  }
}

export type NewVictim = {
  incidentId?: string | null;
  label?: string | null;
  ageYears?: number | null;
  area?: string | null;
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
      ageYears: optionalWholeNumber(input.ageYears, "Age", 0, AGE_MAX),
      area: optionalText(input.area, "Area", AREA_MAX),
      triagePriority: triage,
      status,
      notes: optionalText(input.notes, "Notes", NOTES_MAX),
      createdBy: requireId(input.createdBy, "Creating rescuer"),
      createdAt: nowUtc(),
      updatedAt: "",
    };
    victim.updatedAt = victim.createdAt;
    // The check and the insert share one transaction, so the incident cannot vanish in between.
    await withTransaction(async (db) => {
      if (victim.incidentId !== null) {
        const incident = await db.getFirstAsync<{ id: string }>(
          "SELECT id FROM emergency_incidents WHERE id = ?",
          victim.incidentId,
        );
        if (!incident) throw new DataError("not-found", "Incident not found.");
      }
      await db.runAsync(
        `INSERT INTO victims_casualties (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        victim.id,
        victim.incidentId,
        victim.label,
        victim.ageYears,
        victim.area,
        victim.triagePriority,
        victim.status,
        victim.notes,
        victim.createdBy,
        victim.createdAt,
        victim.updatedAt,
      );
      await recordCreated(db, "VICTIM", victim.id, auditFields(victim));
    });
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

export type VictimListOptions = {
  incidentId?: string;
  // true: only victims that are not linked to any incident.
  unlinked?: boolean;
  triagePriority?: TriagePriority;
  // Partial, case-insensitive (ASCII) match on the display name or label. Spaces at both ends are ignored.
  search?: string;
  // "newest" (default): most recently created first.
  // "priority": IMMEDIATE, URGENT, DELAYED, MISSING, DECEASED, then most recently updated first.
  orderBy?: "newest" | "priority";
  limit?: number; // default 100, maximum 500
};

export async function listVictims(options: VictimListOptions = {}): Promise<Victim[]> {
  try {
    const limit = clampLimit(options.limit);
    const incidentId = options.incidentId ?? null;
    const unlinked = options.unlinked === true ? 1 : 0;
    const triage =
      options.triagePriority === undefined
        ? null
        : requireOneOf(options.triagePriority, TRIAGE_PRIORITIES, "Triage priority");
    const term = (options.search ?? "").trim().slice(0, SEARCH_MAX);
    const pattern = term.length > 0 ? likePattern(term) : null;
    const orderBy = requireOneOf(options.orderBy ?? "newest", ["newest", "priority"] as const, "Order");
    const order =
      orderBy === "priority"
        ? `CASE triage_priority WHEN 'IMMEDIATE' THEN 0 WHEN 'URGENT' THEN 1 WHEN 'DELAYED' THEN 2 WHEN 'MISSING' THEN 3 ELSE 4 END, updated_at DESC, id`
        : "created_at DESC, id";
    const rows = await withDatabase((db) =>
      db.getAllAsync<VictimRow>(
        `SELECT ${COLUMNS} FROM victims_casualties
         WHERE (? IS NULL OR incident_id = ?)
           AND (? = 0 OR incident_id IS NULL)
           AND (? IS NULL OR triage_priority = ?)
           AND (? IS NULL OR label LIKE ? ESCAPE '\\')
         ORDER BY ${order} LIMIT ?`,
        incidentId,
        incidentId,
        unlinked,
        triage,
        triage,
        pattern,
        pattern,
        limit,
      ),
    );
    return rows.map(toVictim);
  } catch (error) {
    throw toDataError(error);
  }
}

// Real totals from the database: all victims and one count per triage priority.
export async function countVictimsByPriority(): Promise<VictimCounts> {
  try {
    const rows = await withDatabase((db) =>
      db.getAllAsync<{ triage_priority: string; n: number }>(
        "SELECT triage_priority, COUNT(*) AS n FROM victims_casualties GROUP BY triage_priority",
      ),
    );
    const counts: VictimCounts = { total: 0, IMMEDIATE: 0, URGENT: 0, DELAYED: 0, MISSING: 0, DECEASED: 0 };
    for (const row of rows) {
      if (!isTriagePriority(row.triage_priority)) {
        throw new DataError("invalid-data", "Victim row has an unknown triage priority.");
      }
      counts[row.triage_priority] = row.n;
      counts.total += row.n;
    }
    return counts;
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
          changes.ageYears === undefined ? current.ageYears : optionalWholeNumber(changes.ageYears, "Age", 0, AGE_MAX),
        area: changes.area === undefined ? current.area : optionalText(changes.area, "Area", AREA_MAX),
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
         SET incident_id = ?, label = ?, age_years = ?, area = ?, triage_priority = ?, status = ?, notes = ?, updated_at = ?
         WHERE id = ?`,
        next.incidentId,
        next.label,
        next.ageYears,
        next.area,
        next.triagePriority,
        next.status,
        next.notes,
        next.updatedAt,
        id,
      );
      await recordChange(db, "VICTIM", id, auditFields(current), auditFields(next));
      return next;
    });
  } catch (error) {
    throw toDataError(error);
  }
}

// Links a victim to an incident, or removes the link when incidentId is null. Only this one field
// (and the update time) changes. The incident must exist; a victim never needs one.
export async function setVictimIncident(victimId: string, incidentId: string | null): Promise<Victim> {
  try {
    return await withTransaction(async (db) => {
      const row = await db.getFirstAsync<VictimRow>(`SELECT ${COLUMNS} FROM victims_casualties WHERE id = ?`, victimId);
      if (!row) throw new DataError("not-found", "Victim record not found.");
      if (incidentId !== null) {
        const incident = await db.getFirstAsync<{ id: string }>("SELECT id FROM emergency_incidents WHERE id = ?", incidentId);
        if (!incident) throw new DataError("not-found", "Incident not found.");
      }
      const updatedAt = nowUtc();
      await db.runAsync("UPDATE victims_casualties SET incident_id = ?, updated_at = ? WHERE id = ?", incidentId, updatedAt, victimId);
      const before = toVictim(row);
      const after = { ...before, incidentId, updatedAt };
      await recordChange(db, "VICTIM", victimId, auditFields(before), auditFields(after));
      return after;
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
