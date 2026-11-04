import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";

import {
  SYNC_RECORD_TYPES,
  canonicalJson,
  isSyncRecordType,
  validateRecord,
  type SyncRecordData,
  type SyncRecordDataMap,
  type SyncRecordType,
  type ValidateResult,
} from "./records";
import type { IncomingRecord } from "./plan";

// The structured, versioned messages one device uses to describe and send its records.
// The sender never sends SQL, and the receiver never executes anything it is sent.

// Protocol 2: both phones send and receive in one session, and every batch carries the sender's "base hints".
export const PROTOCOL_VERSION = 2;
export const BATCH_SIZE = 50;
export const MAX_BATCH_RECORDS = 200;
export const MAX_BATCHES = 2000;

export type BatchInfo = { batchId: string; type: SyncRecordType; index: number; count: number; sha256: string };
export type Manifest = {
  protocol: number;
  // PRAGMA user_version of the sender. Both phones must run the same database layout.
  schemaVersion: number;
  senderDeviceId: string;
  senderName: string;
  sessionId: string;
  exportedAt: string;
  counts: Record<SyncRecordType, number>;
  batches: BatchInfo[];
};
// bases: for the records of this batch that were synchronized with the receiver before, the content hash the
// SENDER last agreed on with it. It lets the receiver tell "the sender changed it" from "both changed it".
export type Batch = { batchId: string; type: SyncRecordType; records: unknown[]; bases: Record<string, string> };
export type Snapshot = { [T in SyncRecordType]: SyncRecordDataMap[T][] };

const HEX64 = /^[0-9a-f]{64}$/;
const SESSION_ID = /^[A-Za-z0-9_-]{8,64}$/;
const BATCH_ID = /^[a-z]+-\d{1,5}$/;
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

// Integrity value of a batch: SHA-256 over the canonical text of its records and of its base hints.
export function batchHash(type: SyncRecordType, records: unknown[], bases: Record<string, string> = {}): string {
  const lines = records.map((record) => canonicalJson(type, record as never));
  const hints = Object.keys(bases).sort().map((id) => `${id}=${bases[id]}`);
  return bytesToHex(sha256(utf8ToBytes(`${type}|${lines.join("\n")}|${hints.join(",")}`)));
}

export function buildTransfer(
  snapshot: Snapshot,
  meta: { schemaVersion: number; senderDeviceId: string; senderName: string; sessionId: string; exportedAt: string },
  // The sender's last agreed hash with the receiver, keyed "TYPE:id" (empty on a first sync).
  baselines: Map<string, string> = new Map(),
): { manifest: Manifest; batches: Map<string, Batch> } {
  const batches = new Map<string, Batch>();
  const infos: BatchInfo[] = [];
  const counts = { RESCUER: 0, INCIDENT: 0, VICTIM: 0, SUPPLY: 0 } as Record<SyncRecordType, number>;
  for (const type of SYNC_RECORD_TYPES) {
    const records = snapshot[type] as SyncRecordData[];
    counts[type] = records.length;
    for (let start = 0, index = 0; start < records.length; start += BATCH_SIZE, index += 1) {
      const slice = records.slice(start, start + BATCH_SIZE);
      const batchId = `${type.toLowerCase()}-${index}`;
      const bases: Record<string, string> = {};
      for (const record of slice) {
        const hash = baselines.get(`${type}:${record.id}`);
        if (hash) bases[record.id] = hash;
      }
      batches.set(batchId, { batchId, type, records: slice, bases });
      infos.push({ batchId, type, index, count: slice.length, sha256: batchHash(type, slice, bases) });
    }
  }
  return { manifest: { protocol: PROTOCOL_VERSION, ...meta, counts, batches: infos }, batches };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function wholeNumber(value: unknown, max: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= max;
}

// Checks a manifest received from the sender. `ownSchemaVersion` is this phone's database version.
export function validateManifest(raw: unknown, ownSchemaVersion: number): ValidateResult<Manifest> & { code?: "unsupported-protocol" | "unsupported-schema" | "invalid" } {
  const fail = (reason: string, code: "unsupported-protocol" | "unsupported-schema" | "invalid" = "invalid") => ({ ok: false as const, reason, code });
  if (!isObject(raw)) return fail("The transfer description is not valid.");
  if (raw.protocol !== PROTOCOL_VERSION) return fail("The other phone uses a different sync version.", "unsupported-protocol");
  if (raw.schemaVersion !== ownSchemaVersion) {
    return fail("The two phones have different database versions. Update CADEM on both phones first.", "unsupported-schema");
  }
  const { senderDeviceId, senderName, sessionId, exportedAt, counts, batches } = raw;
  if (typeof senderDeviceId !== "string" || !SESSION_ID.test(senderDeviceId)) {
    return fail("The sender identity is not valid.");
  }
  if (typeof senderName !== "string" || senderName.length === 0 || senderName.length > 80) return fail("The sender name is not valid.");
  if (typeof sessionId !== "string" || !SESSION_ID.test(sessionId)) return fail("The session id is not valid.");
  if (typeof exportedAt !== "string" || !TIME.test(exportedAt)) return fail("The export time is not valid.");
  if (!isObject(counts) || !Array.isArray(batches) || batches.length > MAX_BATCHES) return fail("The transfer description is incomplete.");

  const parsedCounts = {} as Record<SyncRecordType, number>;
  for (const type of SYNC_RECORD_TYPES) {
    const count = counts[type];
    if (!wholeNumber(count, 1_000_000)) return fail("The record counts are not valid.");
    parsedCounts[type] = count;
  }
  const infos: BatchInfo[] = [];
  const ids = new Set<string>();
  const totals = { RESCUER: 0, INCIDENT: 0, VICTIM: 0, SUPPLY: 0 } as Record<SyncRecordType, number>;
  for (const entry of batches) {
    if (!isObject(entry) || typeof entry.batchId !== "string" || !BATCH_ID.test(entry.batchId)) {
      return fail("A batch description is not valid.");
    }
    if (!isSyncRecordType(entry.type) || !wholeNumber(entry.index, MAX_BATCHES) || !wholeNumber(entry.count, MAX_BATCH_RECORDS) || entry.count === 0) {
      return fail("A batch description is not valid.");
    }
    if (typeof entry.sha256 !== "string" || !HEX64.test(entry.sha256) || ids.has(entry.batchId)) return fail("A batch description is not valid.");
    ids.add(entry.batchId);
    totals[entry.type] += entry.count;
    infos.push({ batchId: entry.batchId, type: entry.type, index: entry.index, count: entry.count, sha256: entry.sha256 });
  }
  for (const type of SYNC_RECORD_TYPES) {
    if (totals[type] !== parsedCounts[type]) return fail("The batches do not add up to the announced record counts.");
  }
  return {
    ok: true,
    data: {
      protocol: PROTOCOL_VERSION, schemaVersion: ownSchemaVersion, senderDeviceId, senderName, sessionId, exportedAt,
      counts: parsedCounts, batches: infos,
    },
  };
}

export type BatchCheck =
  | { ok: true; valid: IncomingRecord[]; bases: Map<string, string>; invalid: { id: string | null; type: SyncRecordType; reason: string }[] }
  | { ok: false; code: "integrity" | "invalid"; reason: string };

// Checks one received batch against the manifest: right id, right size, matching SHA-256, then every
// record on its own. A record that fails its own checks is reported; the rest are kept.
export function checkBatch(info: BatchInfo, raw: unknown): BatchCheck {
  if (!isObject(raw) || raw.batchId !== info.batchId || raw.type !== info.type || !Array.isArray(raw.records)) {
    return { ok: false, code: "invalid", reason: "The batch does not match the manifest." };
  }
  if (raw.records.length !== info.count) return { ok: false, code: "integrity", reason: "The batch has the wrong number of records." };
  const rawBases = isObject(raw.bases) ? raw.bases : {};
  if (batchHash(info.type, raw.records, rawBases as Record<string, string>) !== info.sha256) {
    return { ok: false, code: "integrity", reason: "The batch was damaged during the transfer." };
  }
  const bases = new Map<string, string>();
  for (const [id, hash] of Object.entries(rawBases)) {
    if (typeof hash === "string" && HEX64.test(hash) && /^[A-Za-z0-9_-]{1,64}$/.test(id)) bases.set(`${info.type}:${id}`, hash);
  }
  const valid: IncomingRecord[] = [];
  const invalid: { id: string | null; type: SyncRecordType; reason: string }[] = [];
  for (const record of raw.records) {
    const result = validateRecord(info.type, record);
    if (result.ok) valid.push({ type: info.type, data: result.data } as IncomingRecord);
    else invalid.push({ id: isObject(record) && typeof record.id === "string" ? record.id.slice(0, 64) : null, type: info.type, reason: result.reason });
  }
  return { ok: true, valid, bases, invalid };
}
