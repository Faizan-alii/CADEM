import { createDatabaseBackup } from "../data/database";
import { toDataError } from "../data/errors";
import {
  applySyncChanges,
  finishSyncRun,
  getConflict,
  readBaselines,
  readLocalRecords,
  resolveConflictKeepMine,
  resolveConflictUseIncoming,
  startSyncRun,
  type SyncCounts,
  type SyncWrite,
} from "../data/syncRepository";
import { buildPlan, toChangeSet, type IncomingRecord, type LocalState, type SyncPlan } from "./plan";
import { SYNC_RECORD_TYPES, recordHash, recordKey, validateRecord } from "./records";
import type { Snapshot } from "./transfer";

// Everything this phone has that can be sent (sender side). Reads only.
export async function readSnapshot(): Promise<Snapshot> {
  const [rescuers, incidents, victims, supplies] = await Promise.all(SYNC_RECORD_TYPES.map((type) => readLocalRecords(type)));
  return { RESCUER: rescuers, INCIDENT: incidents, VICTIM: victims, SUPPLY: supplies } as Snapshot;
}

// What this phone has now, and what it last agreed on with the sender (receiver side). Reads only.
export async function readLocalState(peerDeviceId: string): Promise<LocalState> {
  const snapshot = await readSnapshot();
  const hashes = new Map<string, string>();
  for (const type of SYNC_RECORD_TYPES) {
    for (const record of snapshot[type]) hashes.set(recordKey(type, record.id), recordHash(type, record as never));
  }
  const supplyNames = new Map(snapshot.SUPPLY.map((supply) => [`${supply.name.toLowerCase()}|${supply.unit.toLowerCase()}`, supply.id]));
  return { hashes, baselines: await readBaselines(peerDeviceId), supplyNames };
}

export async function planImport(incoming: IncomingRecord[], peerDeviceId: string, incomingBases: Map<string, string> = new Map()): Promise<SyncPlan> {
  return buildPlan(incoming, await readLocalState(peerDeviceId), incomingBases);
}

export type ImportOutcome =
  | { ok: true; runId: string; counts: SyncCounts }
  | { ok: false; code: "backup-failed" | "write-failed"; runId: string; message: string };

export type ImportDeps = { createBackup?: () => Promise<void> };

function countsOf(plan: SyncPlan): SyncCounts {
  const c = plan.counts;
  return { inserted: c.inserted, updated: c.updated, unchanged: c.unchanged, keptLocal: c.keptLocal, conflicts: c.conflicts, failed: c.failed };
}

// Carries out an approved plan. Order: record the run as SYNCING, make a safety copy, write everything in
// one transaction (all or nothing, foreign keys checked before the commit), record the run as SYNCED.
// Any failure leaves the records exactly as they were and the run marked SYNC_FAILED, never SYNCED.
export async function runImport(plan: SyncPlan, peerDeviceId: string, deps: ImportDeps = {}): Promise<ImportOutcome> {
  const counts = countsOf(plan);
  const runId = await startSyncRun(peerDeviceId);
  try {
    await (deps.createBackup ?? createDatabaseBackup)();
  } catch {
    await finishSyncRun(runId, "SYNC_FAILED", "backup-failed", { ...counts, inserted: 0, updated: 0, unchanged: 0, keptLocal: 0, conflicts: 0 });
    return { ok: false, code: "backup-failed", runId, message: "A safety copy of your data could not be made, so nothing was imported." };
  }
  try {
    await applySyncChanges(peerDeviceId, toChangeSet(plan));
  } catch {
    await finishSyncRun(runId, "SYNC_FAILED", "write-failed", { ...counts, inserted: 0, updated: 0, unchanged: 0, keptLocal: 0, conflicts: 0 });
    return { ok: false, code: "write-failed", runId, message: "The import failed and was undone. Your records were not changed." };
  }
  await finishSyncRun(runId, "SYNCED", null, counts);
  return { ok: true, runId, counts };
}

// Marks a run that was started but never finished (cancelled or interrupted) so it can never look successful.
export async function recordFailedRun(peerDeviceId: string, code: string): Promise<void> {
  const runId = await startSyncRun(peerDeviceId);
  await finishSyncRun(runId, "SYNC_FAILED", code, { inserted: 0, updated: 0, unchanged: 0, keptLocal: 0, conflicts: 0, failed: 0 });
}

// ---- Conflict resolution ----

export type ResolveOutcome = { ok: true } | { ok: false; message: string };

// choice "mine": keep this phone's record. choice "theirs": take the stored version from the other phone.
export async function resolveConflict(conflictId: string, choice: "mine" | "theirs"): Promise<ResolveOutcome> {
  try {
    if (choice === "mine") {
      await resolveConflictKeepMine(conflictId);
      return { ok: true };
    }
    const conflict = await getConflict(conflictId);
    if (!conflict || conflict.status !== "OPEN") return { ok: false, message: "This conflict is already resolved." };
    let raw: unknown;
    try {
      raw = JSON.parse(conflict.incomingJson);
    } catch {
      return { ok: false, message: "The stored version could not be read." };
    }
    const checked = validateRecord(conflict.type, raw);
    if (!checked.ok) return { ok: false, message: "The stored version is not valid, so it was not applied." };
    const write = { type: conflict.type, data: checked.data, hash: recordHash(conflict.type, checked.data as never) } as SyncWrite;
    await resolveConflictUseIncoming(conflictId, write);
    return { ok: true };
  } catch (problem) {
    const code = toDataError(problem).code;
    if (code === "unique") return { ok: false, message: "Another supply here already has this name and unit. Keep your version instead." };
    if (code === "foreign-key" || code === "integrity") return { ok: false, message: "Its incident or rescuer is not on this phone yet, so it cannot be applied. Nothing was changed." };
    return { ok: false, message: "The conflict could not be resolved. Nothing was changed." };
  }
}
