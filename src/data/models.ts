import type { RescuerProfile } from "./types";

// ---- Enum-like values. The same lists are enforced by CHECK constraints in schema.ts. ----

export const TRIAGE_PRIORITIES = ["IMMEDIATE", "URGENT", "DELAYED", "MISSING", "DECEASED"] as const;
export type TriagePriority = (typeof TRIAGE_PRIORITIES)[number];

// The categories the Dashboard counts as "High priority" and the alerts react to. Nothing else raises a victim alert.
export const HIGH_PRIORITY_TRIAGE = ["IMMEDIATE", "URGENT"] as const satisfies readonly TriagePriority[];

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

// Limits shared by the schema, the repositories and the forms.
export const VICTIM_LIMITS = { labelMax: 80, notesMax: 500, ageMax: 120, areaMax: 80 } as const;
export const INCIDENT_LIMITS = { titleMax: 120, descriptionMax: 2000 } as const;

// Text shown on screen for each stored value (the stored values never change).
export const TRIAGE_LABELS: Record<TriagePriority, string> = {
  IMMEDIATE: "Immediate",
  URGENT: "Urgent",
  DELAYED: "Delayed",
  MISSING: "Missing",
  DECEASED: "Deceased",
};
export const INCIDENT_STATUS_LABELS: Record<IncidentStatus, string> = {
  OPEN: "Open",
  IN_PROGRESS: "In progress",
  CLOSED: "Closed",
};
export const VICTIM_STATUS_LABELS: Record<VictimStatus, string> = {
  REGISTERED: "Registered",
  IN_CARE: "In care",
  TRANSFERRED: "Transferred",
  CLOSED: "Closed",
};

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
  // Where the person was found, or last seen when they are missing. Free text, optional.
  area: string | null;
  triagePriority: TriagePriority;
  status: VictimStatus; // record workflow, separate from triage
  notes: string | null;
  createdBy: string; // rescuer id
  createdAt: string;
  updatedAt: string;
};

// An incident together with how many victims are linked to it (counted from the database).
export type IncidentSummary = Incident & { victimCount: number };
export type IncidentCounts = { total: number } & Record<IncidentStatus, number>;

export type VictimCounts = { total: number } & Record<TriagePriority, number>;

export type Supply = {
  id: string;
  name: string;
  quantity: number; // whole units, never negative
  unit: string; // free text such as "box" or "bottle"
  minStock: number; // whole units, never negative
  updatedBy: string | null; // rescuer id
  updatedAt: string;
};

export const SUPPLY_LIMITS = { nameMax: 80, unitMax: 20, quantityMax: 1_000_000 } as const;

// The one low-stock rule, used by the list and the details screen: at or below the minimum.
export function isLowStock(supply: Pick<Supply, "quantity" | "minStock">): boolean {
  return supply.quantity <= supply.minStock;
}

// OUT: nothing left. LOW: some left but at or below the minimum (isLowStock). OK: above the minimum.
export function stockStatus(supply: Pick<Supply, "quantity" | "minStock">): "OK" | "LOW" | "OUT" {
  if (supply.quantity <= 0) return "OUT";
  return isLowStock(supply) ? "LOW" : "OK";
}
