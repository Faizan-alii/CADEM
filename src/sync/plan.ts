import type { ChangeSet, SyncWrite } from "../data/syncRepository";
import {
  SYNC_RECORD_TYPES,
  canonicalJson,
  recordHash,
  recordKey,
  type SyncRecordData,
  type SyncRecordDataMap,
  type SyncRecordType,
} from "./records";

// What to do with one incoming record on the receiving device.
export type PlanAction =
  | "insert" // not on this device yet
  | "update" // only the sender changed it since the last sync
  | "unchanged" // identical on both devices
  | "keep-local" // only this device changed it: keep the local version
  | "conflict" // both changed it (or there is no common starting point): keep local, remember the incoming one
  | "invalid"; // failed a check (for example a missing parent record)

export type PlanItem = {
  type: SyncRecordType;
  id: string;
  action: PlanAction;
  reason: string | null;
  hash: string;
  localHash: string | null;
  data: SyncRecordData;
};

export type PlanCounts = { total: number; inserted: number; updated: number; unchanged: number; keptLocal: number; conflicts: number; failed: number };
export type SyncPlan = { items: PlanItem[]; counts: PlanCounts };

// The whole decision rule. Device clocks are never consulted: only content hashes.
//  - baseline  = the hash THIS phone last agreed on with the sender (null if never)
//  - senderBase = the hash the SENDER last agreed on with this phone (null if never): a hint sent with the record
//  Either one names the common starting point both phones had at their last sync.
//  - nothing local                                  -> insert
//  - identical content                              -> unchanged
//  - local equals a common starting point, incoming does not -> the sender changed it: update
//  - incoming equals a common starting point, local does not -> only this phone changed it: keep local
//  - anything else (both changed, or no common starting point) -> conflict (we cannot tell which one is right)
export function decideAction(
  incomingHash: string,
  localHash: string | null,
  baselineHash: string | null,
  senderBaseHash: string | null = null,
): Exclude<PlanAction, "invalid"> {
  if (localHash === null) return "insert";
  if (incomingHash === localHash) return "unchanged";
  const common = [baselineHash, senderBaseHash].filter((hash): hash is string => hash !== null);
  const localUnchanged = common.includes(localHash);
  const incomingUnchanged = common.includes(incomingHash);
  if (localUnchanged && !incomingUnchanged) return "update";
  if (incomingUnchanged && !localUnchanged) return "keep-local";
  return "conflict";
}

export type LocalState = {
  // Local records by "TYPE:id".
  hashes: Map<string, string>;
  // Last agreed hash with this peer by "TYPE:id".
  baselines: Map<string, string>;
  // Local supplies by lower-case "name|unit" -> id (the database allows one per name and unit).
  supplyNames: Map<string, string>;
};

export type IncomingRecord = { [T in SyncRecordType]: { type: T; data: SyncRecordDataMap[T] } }[SyncRecordType];

const supplyKey = (name: string, unit: string) => `${name.toLowerCase()}|${unit.toLowerCase()}`;

function parentReferences(record: IncomingRecord): { type: SyncRecordType; id: string; label: string }[] {
  switch (record.type) {
    case "RESCUER":
      return [];
    case "INCIDENT":
      return [{ type: "RESCUER", id: record.data.reportedBy, label: "reporting rescuer" }];
    case "VICTIM":
      return [
        { type: "RESCUER", id: record.data.createdBy, label: "creating rescuer" },
        ...(record.data.incidentId ? [{ type: "INCIDENT" as const, id: record.data.incidentId, label: "incident" }] : []),
      ];
    case "SUPPLY":
      return record.data.updatedBy ? [{ type: "RESCUER", id: record.data.updatedBy, label: "updating rescuer" }] : [];
  }
}

// Works out, for every incoming record, what would happen. Reads nothing and writes nothing.
// Records are handled parents first (rescuers, incidents, victims, supplies), whatever order they arrived in.
// incomingBases: the sender's base hints, keyed "TYPE:id" (see decideAction).
export function buildPlan(incoming: IncomingRecord[], local: LocalState, incomingBases: Map<string, string> = new Map()): SyncPlan {
  const ordered = [...incoming].sort((a, b) => SYNC_RECORD_TYPES.indexOf(a.type) - SYNC_RECORD_TYPES.indexOf(b.type));
  // Records that will exist after the sync: everything already here plus everything about to be inserted.
  const available = new Set(local.hashes.keys());
  const names = new Map(local.supplyNames);
  const seen = new Set<string>();
  const items: PlanItem[] = [];

  for (const record of ordered) {
    const key = recordKey(record.type, record.data.id);
    const hash = recordHash(record.type, record.data as never);
    const localHash = local.hashes.get(key) ?? null;
    const base = { type: record.type, id: record.data.id, hash, localHash, data: record.data as SyncRecordData };

    if (seen.has(key)) {
      items.push({ ...base, action: "invalid", reason: "the same record appears twice in this transfer" });
      continue;
    }
    seen.add(key);

    const missing = parentReferences(record).find((parent) => !available.has(recordKey(parent.type, parent.id)));
    if (missing) {
      items.push({ ...base, action: "invalid", reason: `its ${missing.label} is not on this phone and was not sent` });
      continue;
    }

    let action = decideAction(hash, localHash, local.baselines.get(key) ?? null, incomingBases.get(key) ?? null);
    let reason: string | null = null;
    if (action === "conflict") {
      reason = local.baselines.has(key) || incomingBases.has(key) ? "changed on both phones since the last sync" : "different on both phones and never synced before";
    }

    // A supply must keep a unique name and unit. A clash with a different record is a possible duplicate: never merged.
    if (record.type === "SUPPLY" && (action === "insert" || action === "update")) {
      const owner = names.get(supplyKey(record.data.name, record.data.unit));
      if (owner !== undefined && owner !== record.data.id) {
        action = "conflict";
        reason = "another supply with the same name and unit already exists (possible duplicate)";
      }
    }

    if (action === "insert") {
      available.add(key);
      if (record.type === "SUPPLY") names.set(supplyKey(record.data.name, record.data.unit), record.data.id);
    }
    if (action === "update" && record.type === "SUPPLY") {
      for (const [name, id] of names) if (id === record.data.id) names.delete(name);
      names.set(supplyKey(record.data.name, record.data.unit), record.data.id);
    }
    items.push({ ...base, action, reason });
  }

  const count = (action: PlanAction) => items.filter((item) => item.action === action).length;
  return {
    items,
    counts: {
      total: items.length,
      inserted: count("insert"),
      updated: count("update"),
      unchanged: count("unchanged"),
      keptLocal: count("keep-local"),
      conflicts: count("conflict"),
      failed: count("invalid"),
    },
  };
}

// The database writes that carry out a plan. Records that are kept, in conflict or invalid change nothing
// except that conflicts are remembered for review.
export function toChangeSet(plan: SyncPlan): ChangeSet {
  const changes: ChangeSet = { inserts: [], updates: [], baselines: [], conflicts: [] };
  for (const item of plan.items) {
    const write = { type: item.type, data: item.data, hash: item.hash } as SyncWrite;
    if (item.action === "insert") changes.inserts.push(write);
    if (item.action === "update") changes.updates.push(write);
    if (item.action === "insert" || item.action === "update" || item.action === "unchanged") {
      changes.baselines.push({ type: item.type, id: item.id, hash: item.hash });
    }
    if (item.action === "conflict") {
      changes.conflicts.push({
        type: item.type,
        id: item.id,
        reason: item.reason ?? "conflict",
        incomingJson: canonicalJson(item.type, item.data as never),
        incomingHash: item.hash,
        localHash: item.localHash,
      });
    }
  }
  return changes;
}
