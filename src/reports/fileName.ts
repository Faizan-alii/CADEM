import type { Report } from "./build";

export type ExportFormat = "csv" | "pdf";

const SLUG: Record<Report["type"], string> = { INCIDENTS: "incidents", VICTIMS: "victims", INVENTORY: "inventory", SYNC: "synchronization", AUDIT: "audit" };

// cadem-<report>-<UTC date>-<UTC time>.csv|pdf, for example cadem-inventory-20261107-142530Z.csv
export function reportFileName(report: Report, format: ExportFormat): string {
  const stamp = report.generatedAt.replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z").replace("T", "-");
  return `cadem-${SLUG[report.type]}-${stamp}.${format}`;
}
