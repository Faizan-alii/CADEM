import { importAuditEvents } from "../data/auditRepository";
import {
  cloudPeerId,
  getCloudLink,
  markCloudSynced,
  readAuditToUpload,
  readCloudBaselines,
  setAuditCursor,
  setAuditUploaded,
  setCloudError,
  setRecordsCursor,
  type CloudLink,
} from "../data/cloudRepository";
import { createDatabaseBackup } from "../data/database";
import { applySyncChanges, finishSyncRun, getOrCreateDeviceId, startSyncRun, type ChangeSet, type ConflictWrite } from "../data/syncRepository";
import { planImport, readSnapshot } from "../sync/importer";
import { toChangeSet, type IncomingRecord } from "../sync/plan";
import { SYNC_RECORD_TYPES, canonicalJson, recordHash, recordKey, validateRecord, type SyncRecordData, type SyncRecordType } from "../sync/records";
import { CloudApiError, type CloudApi, type PushChange, type PushResult } from "./types";

// Local SQLite <-> cloud, using the SAME machinery as phone-to-phone sync. The cloud is one more peer, named
// "cloud:<workspace id>":
//   - "what both sides last agreed on" = a row in sync_baseline (a content hash, never a clock);
//   - "pending" = a local record whose hash differs from that agreed hash;
//   - the decision for an incoming record = decideAction / buildPlan (insert, update, unchanged, keep local, conflict);
//   - a conflict is kept in sync_conflicts and reviewed on the Sync Center screen, like any other.
// Nothing here deletes a record, and nothing is overwritten without being compared first.

export type CloudSyncOutcome = {
  status: "synced" | "needs-review" | "failed" | "busy";
  uploaded: number;
  downloaded: { inserted: number; updated: number; unchanged: number };
  conflicts: number;
  failed: number;
  auditUploaded: number;
  auditDownloaded: number;
  // Machine-readable reason when status is "failed" (a CloudErrorKind or one of the codes below).
  errorCode: string | null;
  message: string | null;
};

export type EngineDeps = {
  api: CloudApi;
  now?: () => string;
  // Called before the records are changed by a download. Defaults to the same safety copy used before a phone sync.
  createBackup?: () => Promise<void>;
  shouldCancel?: () => boolean;
  onProgress?: (text: string) => void;
};

const PUSH_BATCH = 100;
const PULL_PAGE = 200;
const MAX_PULL_PAGES = 100; // 20,000 records in one run; beyond that the person is told instead of half-applying
const AUDIT_BATCH = 300;

// A record can be noticed as a conflict twice in one run (the upload says so, and the download sees the same difference).
// It is one conflict, so it is counted once.
const conflictKeys = new WeakMap<CloudSyncOutcome, Set<string>>();
function noteConflict(outcome: CloudSyncOutcome, key: string): void {
  let seen = conflictKeys.get(outcome);
  if (!seen) {
    seen = new Set();
    conflictKeys.set(outcome, seen);
  }
  if (!seen.has(key)) {
    seen.add(key);
    outcome.conflicts += 1;
  }
}

const empty = (): CloudSyncOutcome => ({
  status: "synced",
  uploaded: 0,
  downloaded: { inserted: 0, updated: 0, unchanged: 0 },
  conflicts: 0,
  failed: 0,
  auditUploaded: 0,
  auditDownloaded: 0,
  errorCode: null,
  message: null,
});

let running = false;

class Stop extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

// Records that differ from the cloud's last agreed version, parents first (rescuers, incidents, victims, supplies).
export async function readPendingChanges(workspaceId: string): Promise<PushChange[]> {
  const [snapshot, baselines] = await Promise.all([readSnapshot(), readCloudBaselines(workspaceId)]);
  const changes: PushChange[] = [];
  for (const type of SYNC_RECORD_TYPES) {
    for (const record of snapshot[type]) {
      const hash = recordHash(type, record as never);
      const base = baselines.get(recordKey(type, record.id)) ?? null;
      if (base !== hash) changes.push({ type, id: record.id, baseHash: base, hash, data: record as SyncRecordData });
    }
  }
  return changes;
}

export async function countPendingChanges(workspaceId: string): Promise<number> {
  return (await readPendingChanges(workspaceId)).length;
}

function isRecordType(value: string): value is SyncRecordType {
  return (SYNC_RECORD_TYPES as readonly string[]).includes(value);
}

// ---- Upload ----

async function upload(deps: EngineDeps, link: CloudLink, peer: string, device: string, outcome: CloudSyncOutcome): Promise<void> {
  const pending = await readPendingChanges(link.workspaceId);
  for (let start = 0; start < pending.length; start += PUSH_BATCH) {
    if (deps.shouldCancel?.()) throw new Stop("cancelled", "Synchronization was cancelled.");
    deps.onProgress?.(`Uploading ${Math.min(start + PUSH_BATCH, pending.length)} of ${pending.length}`);
    const batch = pending.slice(start, start + PUSH_BATCH);
    const results = await deps.api.push(link.workspaceId, device, batch);
    const byKey = new Map<string, PushResult>(results.map((r) => [`${r.type}:${r.id}`, r]));
    const changes: ChangeSet = { inserts: [], updates: [], baselines: [], conflicts: [] };

    for (const sent of batch) {
      const result = byKey.get(recordKey(sent.type, sent.id));
      // An answer that is missing is NOT success: the record stays pending and is sent again next time.
      if (!result) {
        outcome.failed += 1;
        continue;
      }
      if (result.status === "accepted" || result.status === "unchanged") {
        // Only now, after the cloud confirmed it, does the phone remember this version as agreed.
        changes.baselines.push({ type: sent.type, id: sent.id, hash: sent.hash });
        outcome.uploaded += result.status === "accepted" ? 1 : 0;
      } else if (result.status === "conflict" && result.current) {
        const checked = validateRecord(sent.type, result.current.data);
        if (!checked.ok) {
          outcome.failed += 1;
          continue;
        }
        const theirs = checked.data as SyncRecordData;
        const conflict: ConflictWrite = {
          type: sent.type,
          id: sent.id,
          reason: sent.baseHash === null ? "different in the cloud and on this phone, never synced before" : "changed in the cloud and on this phone since the last sync",
          incomingJson: canonicalJson(sent.type, theirs as never),
          incomingHash: recordHash(sent.type, theirs as never),
          localHash: sent.hash,
        };
        changes.conflicts.push(conflict);
        noteConflict(outcome, recordKey(sent.type, sent.id));
      } else {
        outcome.failed += 1;
      }
    }
    await applySyncChanges(peer, changes, deps.now?.());
  }
}

// ---- Download ----

async function download(deps: EngineDeps, link: CloudLink, peer: string, outcome: CloudSyncOutcome): Promise<void> {
  // Read every page first, apply once: a record whose parent was updated later in the feed still finds its parent in the
  // same batch, because the plan sorts parents first.
  const incoming: IncomingRecord[] = [];
  let cursor = link.recordsCursor;
  let lastSeq: number | null = null;
  let finished = false;
  let invalid = 0;
  for (let page = 0; page < MAX_PULL_PAGES; page += 1) {
    if (deps.shouldCancel?.()) throw new Stop("cancelled", "Synchronization was cancelled.");
    deps.onProgress?.(`Downloading changes (${incoming.length} so far)`);
    const result = await deps.api.pull(link.workspaceId, cursor, PULL_PAGE);
    for (const record of result.records) {
      if (!isRecordType(record.type)) {
        invalid += 1;
        continue;
      }
      const checked = validateRecord(record.type, record.data);
      if (!checked.ok || (checked.data as { id: string }).id !== record.id) {
        invalid += 1;
        continue;
      }
      incoming.push({ type: record.type, data: checked.data } as IncomingRecord);
    }
    if (result.lastSeq !== null) {
      lastSeq = result.lastSeq;
      cursor = result.lastSeq;
    }
    if (!result.hasMore) {
      finished = true;
      break;
    }
  }
  if (!finished) throw new Stop("too-large", "The cloud holds too many new changes for one synchronization. Run it again.");

  const plan = await planImport(incoming, peer);
  if (plan.counts.inserted + plan.counts.updated > 0) {
    try {
      await (deps.createBackup ?? createDatabaseBackup)();
    } catch {
      throw new Stop("backup-failed", "A safety copy of your data could not be made, so nothing was downloaded.");
    }
  }
  await applySyncChanges(peer, toChangeSet(plan), deps.now?.());
  outcome.downloaded = { inserted: plan.counts.inserted, updated: plan.counts.updated, unchanged: plan.counts.unchanged };
  for (const item of plan.items) if (item.action === "conflict") noteConflict(outcome, recordKey(item.type, item.id));
  outcome.failed += plan.counts.failed + invalid;
  // The cursor moves only when EVERYTHING in this download was applied or deliberately kept. A record that could not be
  // applied holds it back, so it is fetched again next time instead of being lost.
  if (plan.counts.failed + invalid === 0 && lastSeq !== null) await setRecordsCursor(lastSeq);
}

// ---- Audit history ----

async function syncAudit(deps: EngineDeps, link: CloudLink, device: string, outcome: CloudSyncOutcome): Promise<void> {
  let uploaded = link.auditUploadedRowid;
  for (;;) {
    if (deps.shouldCancel?.()) throw new Stop("cancelled", "Synchronization was cancelled.");
    const rows = await readAuditToUpload(uploaded, AUDIT_BATCH);
    if (rows.length === 0) break;
    const answer = await deps.api.pushAudit(
      link.workspaceId,
      device,
      rows.map((r) => ({ id: r.id, entityType: r.entityType, entityId: r.entityId, action: r.action, changesJson: r.changesJson, actorId: r.actorId, deviceId: r.deviceId, createdAt: r.createdAt })),
    );
    outcome.auditUploaded += answer.inserted;
    uploaded = rows[rows.length - 1].rowid;
    await setAuditUploaded(uploaded);
  }

  let cursor = link.auditCursor;
  for (let page = 0; page < MAX_PULL_PAGES; page += 1) {
    if (deps.shouldCancel?.()) throw new Stop("cancelled", "Synchronization was cancelled.");
    const result = await deps.api.pullAudit(link.workspaceId, cursor, 300);
    if (result.events.length > 0) {
      const events = result.events.map((e) => {
        let changes: unknown = null;
        try {
          changes = JSON.parse(e.changesJson);
        } catch {
          changes = null;
        }
        return { id: e.id, entityType: e.entityType, entityId: e.entityId, action: e.action, changes, actorId: e.actorId, deviceId: e.deviceId, createdAt: e.createdAt };
      });
      // The same event arriving again (for example one this phone sent itself) is skipped by its id.
      const imported = await importAuditEvents(events);
      outcome.auditDownloaded += imported.inserted;
    }
    if (result.lastSeq !== null) {
      cursor = result.lastSeq;
      await setAuditCursor(cursor);
    }
    if (!result.hasMore) break;
  }
}

// ---- One synchronization ----

export async function runCloudSync(deps: EngineDeps): Promise<CloudSyncOutcome> {
  if (running) return { ...empty(), status: "busy", message: "A cloud synchronization is already running." };
  const link = await getCloudLink();
  if (!link) return { ...empty(), status: "failed", errorCode: "not-linked", message: "This phone is not linked to a cloud account." };
  running = true;
  const peer = cloudPeerId(link.workspaceId);
  const outcome = empty();
  const device = await getOrCreateDeviceId();
  const runId = await startSyncRun(peer);
  const counts = () => ({ inserted: outcome.downloaded.inserted, updated: outcome.downloaded.updated, unchanged: outcome.downloaded.unchanged, keptLocal: 0, conflicts: outcome.conflicts, failed: outcome.failed });
  try {
    await upload(deps, link, peer, device, outcome);
    // Reload the link: the upload does not change it, but a download below must read the newest cursor.
    await download(deps, (await getCloudLink()) ?? link, peer, outcome);
    await syncAudit(deps, (await getCloudLink()) ?? link, device, outcome);

    if (outcome.failed > 0) {
      outcome.status = "failed";
      outcome.errorCode = "partial";
      outcome.message = `${outcome.failed} record(s) could not be synchronized. They stay as they are and are tried again next time.`;
      await finishSyncRun(runId, "SYNC_FAILED", "partial", counts());
      await setCloudError(outcome.message);
    } else {
      outcome.status = outcome.conflicts > 0 ? "needs-review" : "synced";
      await finishSyncRun(runId, "SYNCED", null, counts());
      await markCloudSynced(deps.now?.());
    }
  } catch (error) {
    const code = error instanceof Stop ? error.code : error instanceof CloudApiError ? error.kind : "unexpected";
    outcome.status = "failed";
    outcome.errorCode = code;
    outcome.message = error instanceof Stop || error instanceof CloudApiError ? error.message : "The synchronization stopped because of an unexpected problem.";
    await finishSyncRun(runId, "SYNC_FAILED", code, counts()).catch(() => undefined);
    await setCloudError(outcome.message).catch(() => undefined);
  } finally {
    running = false;
  }
  return outcome;
}
