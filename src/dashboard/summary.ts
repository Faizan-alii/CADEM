import { countSupplyStock, getSyncSummary, listRecentRecords, type RecentRecord, type StockCounts, type SyncSummary } from "../data/dashboardRepository";
import { toDataError } from "../data/errors";
import { countIncidentsByStatus } from "../data/incidentRepository";
import { TRIAGE_LABELS, type IncidentCounts, type VictimCounts } from "../data/models";
import { countVictimsByPriority } from "../data/victimRepository";

// The numbers behind the Emergency Overview. Everything is read from the local SQLite database (nothing is stored
// separately and nothing needs the internet), using the existing count functions and a few aggregate queries.
// Each section loads on its own: if one cannot be read, the others still show.

export type Section<T> = { ok: true; data: T } | { ok: false; message: string };

export type IncidentSummary = IncidentCounts & {
  // Open + In progress. The project's statuses are OPEN, IN_PROGRESS and CLOSED; nothing else is invented.
  active: number;
};

export type VictimSummary = VictimCounts & {
  // Immediate + Urgent: the two categories the existing priority order puts first.
  highPriority: number;
  // High priority + Missing: people who need action now or have not been found.
  needsAttention: number;
};

export type RecentAction = "added" | "updated" | "changed";
export type RecentEntry = RecentRecord & {
  action: RecentAction;
  // A short title for the row (no victim names).
  title: string;
};

export type DashboardSummary = {
  loadedAt: string;
  incidents: Section<IncidentSummary>;
  victims: Section<VictimSummary>;
  inventory: Section<StockCounts>;
  recent: Section<RecentEntry[]>;
  sync: Section<SyncSummary>;
};

export const RECENT_LIMIT = 3;

export function summarizeIncidents(counts: IncidentCounts): IncidentSummary {
  return { ...counts, active: counts.OPEN + counts.IN_PROGRESS };
}

export function summarizeVictims(counts: VictimCounts): VictimSummary {
  const highPriority = counts.IMMEDIATE + counts.URGENT;
  return { ...counts, highPriority, needsAttention: highPriority + counts.MISSING };
}

// "added" when the record was never changed after it was created, "updated" when its update time is later.
// Supplies have no creation time, so only "changed" (added or updated) can be said about them.
export function describeRecent(record: RecentRecord): RecentEntry {
  if (record.kind === "SUPPLY") return { ...record, action: "changed", title: `Supply: ${record.detail}` };
  const action: RecentAction = record.createdAt === record.updatedAt ? "added" : "updated";
  if (record.kind === "INCIDENT") return { ...record, action, title: `Incident: ${record.detail}` };
  const triage = (TRIAGE_LABELS as Record<string, string | undefined>)[record.detail] ?? "Unknown triage";
  return { ...record, action, title: `Victim record: ${triage}` };
}

export type SyncView = {
  // "none": no sync yet. "ok": the last attempt worked. "warn": something to look at. "alert": failed, or conflicts to review.
  tone: "none" | "ok" | "warn" | "alert";
  headline: string;
  lines: string[];
};

// A sync run that is still SYNCING after this long did not end properly (the app stopped); it is not shown as running.
export const STALE_RUN_MS = 10 * 60 * 1000;

// Words for the sync card. It says "synchronized" only for a recorded successful run and shows that run's time; it never
// says so merely because the phone is offline or the dashboard loaded.
export function describeSync(summary: SyncSummary, formatTime: (utc: string) => string, now: Date = new Date()): SyncView {
  const lines: string[] = [];
  const run = summary.lastRun;
  if (summary.lastSyncedAt) lines.push(`Last successful sync: ${formatTime(summary.lastSyncedAt)}`);
  if (summary.openConflicts > 0) {
    lines.push(`${summary.openConflicts} ${summary.openConflicts === 1 ? "conflict needs" : "conflicts need"} review`);
  }
  lines.push("Changes waiting to be synced are not tracked.");

  if (!run) {
    return { tone: summary.openConflicts > 0 ? "alert" : "none", headline: "No sync has been done on this phone yet", lines };
  }
  if (run.status === "SYNCING") {
    const started = new Date(run.startedAt).getTime();
    if (!Number.isNaN(started) && now.getTime() - started < STALE_RUN_MS) {
      return { tone: "warn", headline: "A sync is in progress", lines };
    }
    return { tone: "alert", headline: "The last sync did not finish", lines };
  }
  if (run.status === "SYNC_FAILED") {
    return { tone: "alert", headline: "The last sync attempt failed", lines };
  }
  if (summary.openConflicts > 0) return { tone: "alert", headline: "Synchronized, with conflicts to review", lines };
  return { tone: "ok", headline: "The last sync finished", lines };
}

async function load<T>(read: () => Promise<T>): Promise<Section<T>> {
  try {
    return { ok: true, data: await read() };
  } catch (error) {
    return { ok: false, message: toDataError(error).userMessage };
  }
}

// One call for the whole dashboard. The five reads run together; a failing one only affects its own section.
export async function loadDashboardSummary(now: Date = new Date()): Promise<DashboardSummary> {
  const [incidents, victims, inventory, recent, sync] = await Promise.all([
    load(async () => summarizeIncidents(await countIncidentsByStatus())),
    load(async () => summarizeVictims(await countVictimsByPriority())),
    load(() => countSupplyStock()),
    load(async () => (await listRecentRecords(RECENT_LIMIT)).map(describeRecent)),
    load(() => getSyncSummary()),
  ]);
  return { loadedAt: now.toISOString(), incidents, victims, inventory, recent, sync };
}
