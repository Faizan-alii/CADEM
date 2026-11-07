import { countSupplyStock } from "../data/dashboardRepository";
import { INCIDENT_STATUSES, INCIDENT_STATUS_LABELS, TRIAGE_LABELS, TRIAGE_PRIORITIES, VICTIM_STATUS_LABELS, stockStatus } from "../data/models";
import type { DateRange } from "../data/rangeClause";
import {
  type CountByKey,
  readAuditReport,
  readIncidentReport,
  readInventoryReport,
  readSyncReport,
  readVictimReport,
  REPORT_ROW_LIMIT,
} from "../data/reportRepository";
import { STALE_SYNC_MS } from "../data/alertRepository";
import type { Cell } from "./csv";

// Builds a report from the real records: a title, a summary, ONE table, and notes about what the report leaves out.
// Only reads. Personal details (victim names, notes, areas, ages, audit old/new values) never enter a report.

export type ReportType = "INCIDENTS" | "VICTIMS" | "INVENTORY" | "SYNC" | "AUDIT";
export const REPORT_TYPES: { value: ReportType; label: string; description: string }[] = [
  { value: "INCIDENTS", label: "Incident Summary", description: "Incidents, their status and how many victims are linked." },
  { value: "VICTIMS", label: "Victim & Triage Summary", description: "Victims by triage category. No names or notes." },
  { value: "INVENTORY", label: "Inventory Report", description: "Supplies, quantities and stock status." },
  { value: "SYNC", label: "Synchronization Report", description: "Past sync runs and their results." },
  { value: "AUDIT", label: "Audit Activity Report", description: "Who changed what, and when. No old or new values." },
];

export type Report = {
  type: ReportType;
  title: string;
  generatedAt: string; // UTC ISO
  rangeLabel: string;
  summary: { label: string; value: string }[];
  columns: string[];
  rows: Cell[][];
  // Rows in the range, even if the table holds fewer (it holds at most REPORT_ROW_LIMIT).
  totalRows: number;
  notes: string[];
};

const n = (value: number) => String(value);
const label = (map: Record<string, string>, key: string) => (Object.prototype.hasOwnProperty.call(map, key) ? map[key] : `${key} (unrecognised)`);
const countOf = (list: CountByKey[], key: string) => list.find((c) => c.key === key)?.count ?? 0;

function common(type: ReportType, title: string, range: DateRange | null, now: Date) {
  return { type, title, generatedAt: now.toISOString(), rangeLabel: range?.label ?? "All records" };
}

function limitNote(totalRows: number, shown: number): string[] {
  return totalRows > shown ? [`The table shows the newest ${shown} of ${totalRows} records. The summary counts all ${totalRows}.`] : [];
}

const UTC_NOTE = "All times are UTC.";

export async function buildReport(type: ReportType, range: DateRange | null, now: Date = new Date()): Promise<Report> {
  switch (type) {
    case "INCIDENTS": {
      const data = await readIncidentReport(range);
      const known = INCIDENT_STATUSES.map((s) => ({ label: `${INCIDENT_STATUS_LABELS[s]}`, value: n(countOf(data.byStatus, s)) }));
      const other = data.byStatus.filter((c) => !(INCIDENT_STATUSES as readonly string[]).includes(c.key));
      return {
        ...common(type, "Incident Summary", range, now),
        summary: [
          { label: "Total incidents", value: n(data.total) },
          ...known.map((k) => ({ label: `Status: ${k.label}`, value: k.value })),
          ...other.map((c) => ({ label: `Status: ${c.key} (unrecognised)`, value: n(c.count) })),
          { label: "Victims linked to these incidents", value: n(data.linkedVictims) },
        ],
        columns: ["Incident ID", "Title", "Status", "Created (UTC)", "Last updated (UTC)", "Closed (UTC)", "Linked victims"],
        rows: data.rows.map((r) => [r.id, r.title, label(INCIDENT_STATUS_LABELS, r.status), r.createdAt, r.updatedAt, r.closedAt, r.victimCount]),
        totalRows: data.total,
        notes: [
          "Incidents created or changed in the selected dates. " + UTC_NOTE,
          "CADEM does not record an incident category or location, so the report has none.",
          ...limitNote(data.total, data.rows.length),
        ],
      };
    }
    case "VICTIMS": {
      const data = await readVictimReport(range);
      const known = TRIAGE_PRIORITIES.map((t) => ({ label: TRIAGE_LABELS[t], value: n(countOf(data.byTriage, t)) }));
      const other = data.byTriage.filter((c) => !(TRIAGE_PRIORITIES as readonly string[]).includes(c.key));
      return {
        ...common(type, "Victim & Triage Summary", range, now),
        summary: [
          { label: "Total victims", value: n(data.total) },
          ...known.map((k) => ({ label: `Triage: ${k.label}`, value: k.value })),
          ...other.map((c) => ({ label: `Triage: ${c.key} (unrecognised)`, value: n(c.count) })),
          { label: "Linked to an incident", value: n(data.assigned) },
          { label: "Not linked to an incident", value: n(data.total - data.assigned) },
        ],
        columns: ["Victim ID", "Triage", "Status", "Incident ID", "Incident title", "Created (UTC)", "Last updated (UTC)"],
        rows: data.rows.map((r) => [r.id, label(TRIAGE_LABELS, r.triage), label(VICTIM_STATUS_LABELS, r.status), r.incidentId, r.incidentTitle, r.createdAt, r.updatedAt]),
        totalRows: data.total,
        notes: [
          "Victims created or changed in the selected dates. " + UTC_NOTE,
          "Names, notes, areas and ages are not included. This report records the triage entered in CADEM; it is not medical advice.",
          ...limitNote(data.total, data.rows.length),
        ],
      };
    }
    case "INVENTORY": {
      const [data, stock] = await Promise.all([readInventoryReport(range), countSupplyStock(range)]);
      return {
        ...common(type, "Inventory Report", range, now),
        summary: [
          { label: "Supply types", value: n(stock.total) },
          { label: "Stock OK", value: n(stock.ok) },
          { label: "Low stock (at or below minimum, includes out of stock)", value: n(stock.low) },
          { label: "Out of stock", value: n(stock.out) },
          ...data.unitTotals.map((u) => ({ label: `Total quantity in ${u.unit}`, value: `${u.quantity} (${u.items} ${u.items === 1 ? "type" : "types"})` })),
        ],
        columns: ["Supply ID", "Name", "Unit", "Quantity", "Minimum stock", "Stock status", "Last updated (UTC)"],
        rows: data.rows.map((r) => [r.id, r.name, r.unit, r.quantity, r.minStock, stockStatus(r), r.updatedAt]),
        totalRows: stock.total,
        notes: [
          "Supplies changed in the selected dates (CADEM keeps no creation time for supplies). " + UTC_NOTE,
          "Quantities are added up only within the same unit.",
          ...limitNote(stock.total, data.rows.length),
        ],
      };
    }
    case "SYNC": {
      const data = await readSyncReport(range);
      const t = data.completedTotals;
      const statusText = (status: string, startedAt: string): string => {
        if (status === "SYNCED") return "Completed";
        if (status === "SYNC_FAILED") return "Failed";
        return now.getTime() - new Date(startedAt).getTime() > STALE_SYNC_MS ? "Did not finish" : "In progress";
      };
      return {
        ...common(type, "Synchronization Report", range, now),
        summary: [
          { label: "Sync runs", value: n(data.total) },
          { label: "Completed", value: n(countOf(data.byStatus, "SYNCED")) },
          { label: "Failed", value: n(countOf(data.byStatus, "SYNC_FAILED")) },
          { label: "Started but not finished", value: n(countOf(data.byStatus, "SYNCING")) },
          { label: "Records inserted (completed runs)", value: n(t.inserted) },
          { label: "Records updated (completed runs)", value: n(t.updated) },
          { label: "Records unchanged (completed runs)", value: n(t.unchanged) },
          { label: "Conflicts found (completed runs)", value: n(t.conflicts) },
          { label: "Conflicts detected in these dates", value: n(data.conflictsDetected) },
          { label: "Conflicts waiting for review now", value: n(data.openConflicts) },
        ],
        columns: ["Run ID", "Other device ID", "Result", "Started (UTC)", "Finished (UTC)", "Inserted", "Updated", "Unchanged", "Kept local", "Conflicts", "Failed", "Failure reason"],
        rows: data.rows.map((r) => [
          r.id, r.peerDeviceId, statusText(r.status, r.startedAt), r.startedAt, r.finishedAt,
          r.inserted, r.updated, r.unchanged, r.keptLocal, r.conflicts, r.failed, r.errorCode,
        ]),
        totalRows: data.total,
        notes: [
          "Runs started in the selected dates. " + UTC_NOTE,
          "CADEM records each run on the phone that imported the data, so the direction of a run is not stored. A run that did not finish is never counted as completed.",
          ...limitNote(data.total, data.rows.length),
        ],
      };
    }
    case "AUDIT": {
      const data = await readAuditReport(range);
      return {
        ...common(type, "Audit Activity Report", range, now),
        summary: [{ label: "Audit events", value: n(data.total) }, ...data.byAction.map((c) => ({ label: `Action: ${c.key}`, value: n(c.count) }))],
        columns: ["Event ID", "Time (UTC)", "Action", "Record type", "Record ID", "Device ID", "Person ID", "Origin"],
        rows: data.rows.map((r) => [r.id, r.createdAt, r.action, r.entityType, r.entityId, r.deviceId, r.actorId, r.origin]),
        totalRows: data.total,
        notes: [
          "Events recorded in the selected dates. " + UTC_NOTE,
          "The earlier and new values of each change are not included. The audit history is not tamper-proof.",
          ...limitNote(data.total, data.rows.length),
        ],
      };
    }
  }
}

export { REPORT_ROW_LIMIT };
