import type { RescuerProfile } from "./types";

// ---- Enum-like values. The same lists are enforced by CHECK constraints in schema.ts. ----

export const TRIAGE_PRIORITIES = ["IMMEDIATE", "URGENT", "DELAYED", "DECEASED"] as const;
export type TriagePriority = (typeof TRIAGE_PRIORITIES)[number];

export const VICTIM_STATUSES = ["REGISTERED", "IN_CARE", "TRANSFERRED", "CLOSED"] as const;
export type VictimStatus = (typeof VICTIM_STATUSES)[number];

export const INCIDENT_STATUSES = ["OPEN", "IN_PROGRESS", "CLOSED"] as const;
export type IncidentStatus = (typeof INCIDENT_STATUSES)[number];

export function isTriagePriority(value: unknown): value is TriagePriority {
  return TRIAGE_PRIORITIES.includes(value as TriagePriority);
}
export function isVictimStatus(value: unknown): value is VictimStatus {
  return VICTIM_STATUSES.includes(value as VictimStatus);
}
export function isIncidentStatus(value: unknown): value is IncidentStatus {
  return INCIDENT_STATUSES.includes(value as IncidentStatus);
}

// ---- Entities (what the app works with; column names are converted in the repositories) ----

// A rescuer record. The device owner's profile is a rescuer too.
export type Rescuer = RescuerProfile;

export type Incident = {
  id: string;
  title: string;
  description: string | null;
  status: IncidentStatus;
  reportedBy: string; // rescuer id
  createdAt: string;
  updatedAt: string;
  closedAt: string | null; // set exactly when status is CLOSED
};

export type Victim = {
  id: string;
  incidentId: string | null; // a victim may exist without an incident
  label: string | null; // name or temporary label, if known
  ageYears: number | null;
  triagePriority: TriagePriority;
  status: VictimStatus; // record workflow, separate from triage
  notes: string | null;
  createdBy: string; // rescuer id
  createdAt: string;
  updatedAt: string;
};

export type Supply = {
  id: string;
  name: string;
  quantity: number; // whole units, never negative
  unit: string; // free text such as "box" or "bottle"
  minStock: number; // whole units, never negative
  updatedBy: string | null; // rescuer id
  updatedAt: string;
};
