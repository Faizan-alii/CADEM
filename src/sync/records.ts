import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";

import {
  INCIDENT_LIMITS,
  INCIDENT_STATUSES,
  SUPPLY_LIMITS,
  TRIAGE_PRIORITIES,
  VICTIM_LIMITS,
  VICTIM_STATUSES,
  type Incident,
  type Supply,
  type Victim,
} from "../data/models";
import type { RescuerProfile } from "../data/types";

// The records one device can send to another. Parents come before the records that point to them,
// so the receiver can always insert in this order without a missing parent.
export const SYNC_RECORD_TYPES = ["RESCUER", "INCIDENT", "VICTIM", "SUPPLY"] as const;
export type SyncRecordType = (typeof SYNC_RECORD_TYPES)[number];

export type SyncRecordDataMap = {
  RESCUER: RescuerProfile;
  INCIDENT: Incident;
  VICTIM: Victim;
  SUPPLY: Supply;
};
export type SyncRecordData = SyncRecordDataMap[SyncRecordType];

export const SYNC_TYPE_LABELS: Record<SyncRecordType, string> = {
  RESCUER: "Rescuers",
  INCIDENT: "Incidents",
  VICTIM: "Victims",
  SUPPLY: "Supplies",
};

// Excluded on purpose: the PIN and everything in SecureStore, the device profile (which rescuer owns
// this phone), and all sync bookkeeping tables. Only operational records and the rescuers they name travel.

// Field order is part of the hash: changing it changes every hash, so it is fixed here.
const FIELDS: { [T in SyncRecordType]: readonly (keyof SyncRecordDataMap[T])[] } = {
  RESCUER: ["id", "displayName", "role", "createdAt", "updatedAt"],
  INCIDENT: ["id", "title", "description", "status", "reportedBy", "createdAt", "updatedAt", "closedAt"],
  VICTIM: ["id", "incidentId", "label", "ageYears", "triagePriority", "status", "notes", "createdBy", "createdAt", "updatedAt", "area"],
  SUPPLY: ["id", "name", "quantity", "unit", "minStock", "updatedBy", "updatedAt"],
};

// Fields added after the first release are left out of the text while they are empty, so every record that existed before
// keeps exactly the same hash (and the sync baselines saved with it stay valid).
const OMIT_WHEN_NULL: Partial<Record<SyncRecordType, readonly string[]>> = { VICTIM: ["area"] };

// Same record content gives the same text on every device.
export function canonicalJson<T extends SyncRecordType>(type: T, data: SyncRecordDataMap[T]): string {
  const source = data as Record<string, unknown>;
  const ordered: Record<string, unknown> = {};
  const optional: readonly string[] = OMIT_WHEN_NULL[type] ?? [];
  for (const field of FIELDS[type] as readonly string[]) {
    const value = source[field] ?? null;
    if (value === null && optional.includes(field)) continue;
    ordered[field] = value;
  }
  return JSON.stringify(ordered);
}

export function recordHash<T extends SyncRecordType>(type: T, data: SyncRecordDataMap[T]): string {
  return bytesToHex(sha256(utf8ToBytes(`${type}|${canonicalJson(type, data)}`)));
}

export function recordKey(type: SyncRecordType, id: string): string {
  return `${type}:${id}`;
}

// ---- Validation of records that came from another device (untrusted) ----

export type ValidateResult<T> = { ok: true; data: T } | { ok: false; reason: string };

class Invalid extends Error {}

const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const TIME_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
type Source = Record<string, unknown>;

function isSource(value: unknown): value is Source {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function id(source: Source, key: string): string {
  const value = source[key];
  if (typeof value !== "string" || !ID_PATTERN.test(value)) throw new Invalid(`${key} is missing or not valid`);
  return value;
}
function optionalId(source: Source, key: string): string | null {
  return source[key] === undefined || source[key] === null ? null : id(source, key);
}
function time(source: Source, key: string): string {
  const value = source[key];
  if (typeof value !== "string" || !TIME_PATTERN.test(value) || Number.isNaN(new Date(value).getTime())) {
    throw new Invalid(`${key} is not a valid time`);
  }
  return value;
}
function text(source: Source, key: string, max: number): string {
  const value = source[key];
  if (typeof value !== "string") throw new Invalid(`${key} is missing`);
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > max || trimmed !== value) throw new Invalid(`${key} is empty, too long or not trimmed`);
  return trimmed;
}
function optionalText(source: Source, key: string, max: number): string | null {
  const value = source[key];
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new Invalid(`${key} is not text`);
  if (value.length === 0 || value.length > max || value.trim() !== value) throw new Invalid(`${key} is empty, too long or not trimmed`);
  return value;
}
function whole(source: Source, key: string, min: number, max: number): number {
  const value = source[key];
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new Invalid(`${key} is not a whole number from ${min} to ${max}`);
  }
  return value;
}
function choice<T extends string>(source: Source, key: string, allowed: readonly T[]): T {
  const value = source[key];
  if (typeof value !== "string" || !allowed.includes(value as T)) throw new Invalid(`${key} is not supported`);
  return value as T;
}

function readRecord<T extends SyncRecordType>(type: T, raw: Source): SyncRecordDataMap[T] {
  switch (type) {
    case "RESCUER":
      return {
        id: id(raw, "id"),
        displayName: text(raw, "displayName", 40),
        role: optionalText(raw, "role", 40),
        createdAt: time(raw, "createdAt"),
        updatedAt: time(raw, "updatedAt"),
      } as SyncRecordDataMap[T];
    case "INCIDENT": {
      const status = choice(raw, "status", INCIDENT_STATUSES);
      const closedAt = raw.closedAt === undefined || raw.closedAt === null ? null : time(raw, "closedAt");
      if ((status === "CLOSED") !== (closedAt !== null)) throw new Invalid("closedAt does not match the status");
      return {
        id: id(raw, "id"),
        title: text(raw, "title", INCIDENT_LIMITS.titleMax),
        description: optionalText(raw, "description", INCIDENT_LIMITS.descriptionMax),
        status,
        reportedBy: id(raw, "reportedBy"),
        createdAt: time(raw, "createdAt"),
        updatedAt: time(raw, "updatedAt"),
        closedAt,
      } as SyncRecordDataMap[T];
    }
    case "VICTIM": {
      const triagePriority = choice(raw, "triagePriority", TRIAGE_PRIORITIES);
      const status = choice(raw, "status", VICTIM_STATUSES);
      if (triagePriority === "DECEASED" && status === "IN_CARE") throw new Invalid("a DECEASED record cannot be IN_CARE");
      if (triagePriority === "MISSING" && (status === "IN_CARE" || status === "TRANSFERRED")) throw new Invalid("a MISSING record cannot be IN_CARE or TRANSFERRED");
      return {
        id: id(raw, "id"),
        incidentId: optionalId(raw, "incidentId"),
        label: optionalText(raw, "label", VICTIM_LIMITS.labelMax),
        area: optionalText(raw, "area", VICTIM_LIMITS.areaMax),
        ageYears: raw.ageYears === undefined || raw.ageYears === null ? null : whole(raw, "ageYears", 0, VICTIM_LIMITS.ageMax),
        triagePriority,
        status,
        notes: optionalText(raw, "notes", VICTIM_LIMITS.notesMax),
        createdBy: id(raw, "createdBy"),
        createdAt: time(raw, "createdAt"),
        updatedAt: time(raw, "updatedAt"),
      } as SyncRecordDataMap[T];
    }
    case "SUPPLY":
      return {
        id: id(raw, "id"),
        name: text(raw, "name", SUPPLY_LIMITS.nameMax),
        quantity: whole(raw, "quantity", 0, SUPPLY_LIMITS.quantityMax),
        unit: text(raw, "unit", SUPPLY_LIMITS.unitMax),
        minStock: whole(raw, "minStock", 0, SUPPLY_LIMITS.quantityMax),
        updatedBy: optionalId(raw, "updatedBy"),
        updatedAt: time(raw, "updatedAt"),
      } as SyncRecordDataMap[T];
  }
}

// Copies only the known fields out of untrusted data and checks every one of them. Anything else in
// the input is dropped, so it can never reach the database.
export function validateRecord<T extends SyncRecordType>(type: T, raw: unknown): ValidateResult<SyncRecordDataMap[T]> {
  try {
    if (!isSource(raw)) throw new Invalid("the record is not an object");
    return { ok: true, data: readRecord(type, raw) };
  } catch (problem) {
    return { ok: false, reason: problem instanceof Invalid ? problem.message : "the record could not be checked" };
  }
}

export function isSyncRecordType(value: unknown): value is SyncRecordType {
  return typeof value === "string" && (SYNC_RECORD_TYPES as readonly string[]).includes(value);
}
