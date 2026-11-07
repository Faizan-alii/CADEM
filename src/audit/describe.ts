import type { AuditChange, AuditEntity, HistoryItem } from "../data/auditRepository";
import { INCIDENT_STATUS_LABELS, TRIAGE_LABELS, VICTIM_STATUS_LABELS } from "../data/models";

// Turns stored audit data into the plain text the history screen shows. It only words what was actually recorded.

export type HistoryLine = {
  key: string;
  title: string;
  // "Victim 1a2b3c4d" (a short form of the record id), or null
  record: string | null;
  details: string[];
  device: string;
  by: string | null;
  at: string;
};

const ENTITY_WORD: Record<AuditEntity, string> = { VICTIM: "Victim", INCIDENT: "Incident", SUPPLY: "Supply" };

const TITLES: Record<AuditEntity, Record<string, string>> = {
  VICTIM: {
    CREATED: "Victim added",
    UPDATED: "Victim details updated",
    TRIAGE_CHANGED: "Victim triage changed",
    STATUS_CHANGED: "Victim status changed",
    INCIDENT_LINK_CHANGED: "Victim incident link changed",
  },
  INCIDENT: { CREATED: "Incident created", UPDATED: "Incident details updated", STATUS_CHANGED: "Incident status changed" },
  SUPPLY: { CREATED: "Supply added", UPDATED: "Supply details updated", QUANTITY_CHANGED: "Supply quantity changed" },
};

const FIELD_LABELS: Record<string, string> = {
  triage_priority: "Triage",
  status: "Status",
  incident_id: "Incident",
  quantity: "Quantity",
  min_stock: "Minimum stock",
  label: "Name or label",
  age_years: "Age",
  area: "Area",
  notes: "Notes",
  title: "Title",
  description: "Description",
  name: "Name",
  unit: "Unit",
};

export function shortId(id: string): string {
  return id.slice(0, 8);
}

function lookup(map: Record<string, string>, value: string): string {
  return Object.prototype.hasOwnProperty.call(map, value) ? map[value] : value;
}

function formatValue(entity: AuditEntity, field: string, value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "none";
  if (field === "triage_priority") return lookup(TRIAGE_LABELS, String(value));
  if (field === "status") return lookup(entity === "INCIDENT" ? INCIDENT_STATUS_LABELS : VICTIM_STATUS_LABELS, String(value));
  if (field === "incident_id") return `incident ${shortId(String(value))}`;
  return String(value);
}

function describeChange(entity: AuditEntity, field: string, change: AuditChange): string {
  const label = FIELD_LABELS[field] ?? field;
  if (change.changed) return `${label} was edited`;
  if ("from" in change) return `${label}: ${formatValue(entity, field, change.from)} to ${formatValue(entity, field, change.to)}`;
  return `${label}: ${formatValue(entity, field, change.to)}`;
}

function deviceText(deviceId: string, localDeviceId: string | null): string {
  return localDeviceId !== null && deviceId === localDeviceId ? "This device" : `Device ${shortId(deviceId)}`;
}

export function describeHistoryItem(item: HistoryItem, localDeviceId: string | null): HistoryLine {
  if (item.kind === "AUDIT") {
    const e = item.event;
    const details = Object.entries(e.changes).map(([field, change]) => describeChange(e.entityType, field, change));
    if (e.origin === "IMPORTED") details.push("Received from another device");
    return {
      key: `audit-${e.id}`,
      title: TITLES[e.entityType][e.action] ?? `${ENTITY_WORD[e.entityType]} ${e.action.toLowerCase()}`,
      record: `${ENTITY_WORD[e.entityType]} ${shortId(e.entityId)}`,
      details,
      device: deviceText(e.deviceId, localDeviceId),
      by: e.actorName,
      at: e.createdAt,
    };
  }
  if (item.kind === "SYNC_RUN") {
    return {
      key: `run-${item.id}`,
      title: item.status === "SYNCED" ? "Synchronization completed" : "Synchronization failed",
      record: null,
      details: [`With device ${shortId(item.peerDeviceId)}`, ...(item.errorCode ? [`Reason: ${item.errorCode}`] : [])],
      device: "This device",
      by: null,
      at: item.at,
    };
  }
  const type = item.recordType === "VICTIM" ? "Victim" : item.recordType === "INCIDENT" ? "Incident" : item.recordType === "SUPPLY" ? "Supply" : "Record";
  return {
    key: `conflict-${item.id}`,
    title: "Sync conflict detected",
    record: `${type} ${shortId(item.recordId)}`,
    details: [`Both devices changed this record. Status now: ${item.status === "OPEN" ? "needs review" : "resolved"}`, `With device ${shortId(item.peerDeviceId)}`],
    device: "This device",
    by: null,
    at: item.at,
  };
}
