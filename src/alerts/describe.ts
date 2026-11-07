import type { Href } from "expo-router";

import type { AlertItem, AlertType } from "../data/alertRepository";
import { TRIAGE_LABELS } from "../data/models";
import { formatTime } from "../victims/format";

// The words an alert uses and where it leads. Everything comes from the alert's real record; nothing here decides what
// is urgent. A victim alert says only what is recorded ("marked Immediate"), never medical advice, and never shows a name.

export type AlertView = {
  title: string;
  lines: string[];
  // The button that opens the affected record or screen.
  openLabel: string;
  href: Href;
};

const shortId = (id: string) => id.slice(0, 8);

function triageText(value: string | null): string {
  if (value === null) return "unknown triage";
  return Object.prototype.hasOwnProperty.call(TRIAGE_LABELS, value) ? TRIAGE_LABELS[value as keyof typeof TRIAGE_LABELS] : "unknown triage";
}

function unitText(unit: string | null): string {
  return unit ? ` ${unit}` : "";
}

export function describeAlert(alert: AlertItem): AlertView {
  const c = alert.context;
  switch (alert.type) {
    case "VICTIM_HIGH_PRIORITY": {
      const triage = triageText(alert.state === "RESOLVED" || alert.state === "DISMISSED" ? alert.detail : (c.currentTriage ?? alert.detail));
      return {
        title: "High-priority victim",
        lines: [
          `Victim ${shortId(alert.entityId)} is marked ${triage}.`,
          c.incidentTitle ? `Incident: ${c.incidentTitle}` : "No incident is linked.",
          "Open the record to review it.",
        ],
        openLabel: "Open victim",
        href: { pathname: "/victims/[id]", params: { id: alert.entityId } },
      };
    }
    case "LOW_STOCK":
    case "OUT_OF_STOCK": {
      const out = alert.type === "OUT_OF_STOCK";
      const name = c.supplyName ?? "A supply";
      const [qty, min] = (alert.detail ?? "").split("/");
      const quantity = c.quantity ?? (qty === undefined ? null : Number(qty));
      const minimum = c.minStock ?? (min === undefined ? null : Number(min));
      const have = quantity === null || Number.isNaN(quantity) ? "Quantity unknown" : `${quantity}${unitText(c.unit)} left`;
      const floor = minimum === null || Number.isNaN(minimum) ? "" : `, minimum ${minimum}`;
      return {
        title: out ? `Out of stock: ${name}` : `Low stock: ${name}`,
        lines: [`${have}${floor}.`, out ? "Nothing is left of this supply." : "The quantity is at or below the minimum stock."],
        openLabel: "Open supply",
        href: { pathname: "/inventory/[id]", params: { id: alert.entityId } },
      };
    }
    case "SYNC_FAILED":
    case "SYNC_UNFINISHED": {
      const failed = alert.type === "SYNC_FAILED";
      const reason = c.runErrorCode ?? alert.detail;
      return {
        title: failed ? "Synchronization failed" : "Synchronization did not finish",
        lines: [
          `Attempt on ${c.runStartedAt ? formatTime(c.runStartedAt) : "an unknown time"}${c.peerDeviceId ? ` with device ${shortId(c.peerDeviceId)}` : ""}.`,
          ...(failed && reason ? [`Reason: ${reason}`] : []),
          "No later synchronization has succeeded yet.",
        ],
        openLabel: "Open Sync Center",
        href: "/sync",
      };
    }
    case "SYNC_CONFLICT": {
      const [type, id] = (alert.detail ?? "").split("|");
      const recordType = c.conflictRecordType ?? type ?? "record";
      const recordId = c.conflictRecordId ?? id ?? "";
      const kind = recordType.charAt(0).toUpperCase() + recordType.slice(1).toLowerCase();
      const record = recordId ? `${kind} ${shortId(recordId)}` : kind;
      return {
        title: "Sync conflict needs review",
        lines: [`${record}: both phones changed it.`, "Your version was kept. Choose which one to use."],
        openLabel: "Review in Sync Center",
        href: "/sync",
      };
    }
  }
}

export function stateLabel(alert: AlertItem): string {
  switch (alert.state) {
    case "ACTIVE":
      return "Active";
    case "ACKNOWLEDGED":
      return alert.acknowledgedAt ? `Acknowledged ${formatTime(alert.acknowledgedAt)} (the condition still exists)` : "Acknowledged (the condition still exists)";
    case "DISMISSED":
      return alert.dismissedAt ? `Dismissed ${formatTime(alert.dismissedAt)} (the condition may still exist)` : "Dismissed";
    case "RESOLVED":
      return alert.resolvedAt ? `Resolved ${formatTime(alert.resolvedAt)} (the condition ended)` : "Resolved";
  }
}

// The text of ONE notification for any number of new alerts. It only counts kinds: no names, no ids, no quantities, so
// nothing sensitive appears on a locked screen.
export function notificationText(types: AlertType[]): { title: string; body: string } | null {
  if (types.length === 0) return null;
  const count = (wanted: AlertType[]) => types.filter((t) => wanted.includes(t)).length;
  const parts: string[] = [];
  const victims = count(["VICTIM_HIGH_PRIORITY"]);
  const stock = count(["LOW_STOCK", "OUT_OF_STOCK"]);
  const sync = count(["SYNC_FAILED", "SYNC_UNFINISHED", "SYNC_CONFLICT"]);
  if (victims > 0) parts.push(`${victims} high-priority ${victims === 1 ? "victim" : "victims"}`);
  if (stock > 0) parts.push(`${stock} stock ${stock === 1 ? "alert" : "alerts"}`);
  if (sync > 0) parts.push(`${sync} sync ${sync === 1 ? "problem" : "problems"}`);
  return {
    title: types.length === 1 ? "CADEM: 1 new alert" : `CADEM: ${types.length} new alerts`,
    body: `${parts.join(", ")}. Open CADEM to review.`,
  };
}
