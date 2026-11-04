import { INCIDENT_STATUS_LABELS, TRIAGE_LABELS, VICTIM_STATUS_LABELS } from "../data/models";
import type { SyncRecordData, SyncRecordType } from "./records";

// Plain-language lines for one record, used to show the two versions of a conflict side by side.
// Only fields the record really has are shown.
export function describeRecord(type: SyncRecordType, data: SyncRecordData): [string, string][] {
  switch (type) {
    case "RESCUER": {
      const d = data as Extract<SyncRecordData, { displayName: string }>;
      return [["Name", d.displayName], ["Role", d.role ?? "Not recorded"]];
    }
    case "INCIDENT": {
      const d = data as Extract<SyncRecordData, { title: string }>;
      return [
        ["Title", d.title],
        ["Description", d.description ?? "None"],
        ["Status", INCIDENT_STATUS_LABELS[d.status]],
      ];
    }
    case "VICTIM": {
      const d = data as Extract<SyncRecordData, { triagePriority: string }>;
      return [
        ["Name or label", d.label ?? "Not recorded"],
        ["Triage priority", TRIAGE_LABELS[d.triagePriority as keyof typeof TRIAGE_LABELS]],
        ["Record status", VICTIM_STATUS_LABELS[d.status]],
        ["Age", d.ageYears === null ? "Not recorded" : String(d.ageYears)],
        ["Area", d.area ?? "Not recorded"],
        ["Notes", d.notes ?? "None"],
      ];
    }
    case "SUPPLY": {
      const d = data as Extract<SyncRecordData, { minStock: number }>;
      return [
        ["Supply", d.name],
        ["Quantity", `${d.quantity} ${d.unit}`],
        ["Minimum stock", String(d.minStock)],
      ];
    }
  }
}
