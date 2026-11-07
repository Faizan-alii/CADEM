import type { Report } from "./build";

// The printable page for the PDF. Plain, readable: a title block, the summary, then one table whose header repeats on every
// page, rows that are never split across two pages, and long words that wrap instead of running off the page. All text from
// the database is escaped, so it can never act as HTML.

export const PDF_ROW_LIMIT = 1000;

export function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

const cell = (value: string | number | null) => escapeHtml(value === null ? "" : String(value));

export function reportToHtml(report: Report, rowLimit: number = PDF_ROW_LIMIT): string {
  const shown = report.rows.slice(0, rowLimit);
  const notes = [...report.notes];
  if (report.rows.length > shown.length) {
    notes.push(`The PDF shows the first ${shown.length} of ${report.rows.length} rows. Export CSV to get every row.`);
  }
  const head = report.columns.map((c) => `<th>${escapeHtml(c)}</th>`).join("");
  const body = shown.map((row) => `<tr>${row.map((v) => `<td>${cell(v)}</td>`).join("")}</tr>`).join("");
  const summary = report.summary.map((s) => `<tr><td class="k">${escapeHtml(s.label)}</td><td>${escapeHtml(s.value)}</td></tr>`).join("");
  const wide = report.columns.length > 7;
  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(report.title)}</title>
<style>
  @page { margin: 14mm; ${wide ? "size: A4 landscape;" : "size: A4;"} }
  body { font-family: Arial, Helvetica, sans-serif; color: #111; font-size: ${wide ? "8.5pt" : "10pt"}; line-height: 1.35; }
  h1 { font-size: 18pt; margin: 0 0 2pt; }
  h2 { font-size: 12pt; margin: 14pt 0 4pt; }
  .meta { color: #444; margin: 0 0 8pt; }
  table { width: 100%; border-collapse: collapse; table-layout: auto; }
  thead { display: table-header-group; }
  tr { page-break-inside: avoid; }
  th, td { border: 1px solid #999; padding: 3pt 4pt; text-align: left; vertical-align: top; word-break: break-word; overflow-wrap: anywhere; }
  th { background: #e8e8e8; }
  .summary td.k { width: 62%; background: #f4f4f4; }
  ul { margin: 4pt 0 0; padding-left: 14pt; }
  .foot { margin-top: 12pt; color: #555; font-size: 8pt; }
</style></head><body>
<h1>CADEM &mdash; ${escapeHtml(report.title)}</h1>
<p class="meta">Generated: ${escapeHtml(report.generatedAt)} (UTC)<br>Dates: ${escapeHtml(report.rangeLabel)}<br>Records: ${report.totalRows}</p>
<h2>Summary</h2>
<table class="summary"><tbody>${summary}</tbody></table>
<h2>Records</h2>
${shown.length === 0 ? "<p>No records in the selected dates.</p>" : `<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`}
${notes.length ? `<h2>Notes</h2><ul>${notes.map((n) => `<li>${escapeHtml(n)}</li>`).join("")}</ul>` : ""}
<p class="foot">This report may contain sensitive emergency information. Share it only with people who need it.</p>
</body></html>`;
}
