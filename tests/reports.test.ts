// Phase 13: reports, dates and exports, checked against a real (test) SQLite database. Creating the PDF and the Android share
// sheet need a phone (expo-print / expo-sharing) and are NOT run here; the CSV text and the PDF's HTML source are.
import assert from "node:assert/strict";
import test from "node:test";

import { countSupplyStock } from "../src/data/dashboardRepository";
import { withDatabase } from "../src/data/database";
import { createIncident, updateIncident } from "../src/data/incidentRepository";
import { createSupply } from "../src/data/inventoryRepository";
import { profileRepository } from "../src/data/profileRepository";
import { finishSyncRun, startSyncRun } from "../src/data/syncRepository";
import { createVictim, setVictimIncident, updateVictim } from "../src/data/victimRepository";
import { REPORT_ROW_LIMIT } from "../src/data/reportRepository";
import { buildReport, REPORT_TYPES, type Report, type ReportType } from "../src/reports/build";
import { type Cell, csvCell, neutralizeFormula, toCsv } from "../src/reports/csv";
import { formatLocalDate, parseLocalDate, resolveRange } from "../src/reports/dateRange";
import { reportFileName } from "../src/reports/fileName";
import { PDF_ROW_LIMIT, escapeHtml, reportToHtml } from "../src/reports/html";

const RESCUER = "rescuer-reports";
const SECRET = "Secret Name Zed";
const exec = (sql: string) => withDatabase((db) => db.execAsync(sql));
const ZERO = { inserted: 0, updated: 0, unchanged: 0, keptLocal: 0, conflicts: 0, failed: 0 };
const summaryOf = (r: Report) => Object.fromEntries(r.summary.map((s) => [s.label, s.value]));

// A small CSV reader, only to check that what toCsv writes can be read back exactly.
function parseCsv(text: string): string[][] {
  const body = text.replace(/^﻿/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    if (quoted) {
      if (ch === '"' && body[i + 1] === '"') { field += '"'; i += 1; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(field); field = ""; }
    else if (ch === "\r" && body[i + 1] === "\n") { row.push(field); rows.push(row); row = []; field = ""; i += 1; }
    else field += ch;
  }
  return rows;
}

const local = (y: number, m: number, d: number, h = 0, min = 0, s = 0, ms = 0) => new Date(y, m - 1, d, h, min, s, ms);

test("dates: presets are whole local days, the end day is included, the end instant is not", () => {
  const now = local(2026, 11, 7, 15, 30);
  const today = resolveRange("TODAY", now);
  assert.ok(today.ok);
  assert.equal(today.range.fromUtc, local(2026, 11, 7).toISOString());
  assert.equal(today.range.toUtc, local(2026, 11, 8).toISOString());
  assert.equal(today.range.label, "Today (2026-11-07)");
  const week = resolveRange("LAST_7", now);
  assert.ok(week.ok);
  assert.equal(week.range.fromUtc, local(2026, 11, 1).toISOString(), "7 days = today and the 6 days before");
  assert.equal(week.range.toUtc, local(2026, 11, 8).toISOString());
  const month = resolveRange("LAST_30", now);
  assert.ok(month.ok);
  assert.equal(month.range.fromUtc, local(2026, 10, 9).toISOString(), "30 days = today and the 29 before");
  const all = resolveRange("ALL", now);
  assert.ok(all.ok);
  assert.deepEqual(all.range, { fromUtc: null, toUtc: null, label: "All records" });
  const custom = resolveRange("CUSTOM", now, { from: "2026-11-01", to: "2026-11-03" });
  assert.ok(custom.ok);
  assert.equal(custom.range.fromUtc, local(2026, 11, 1).toISOString());
  assert.equal(custom.range.toUtc, local(2026, 11, 4).toISOString(), "the whole end day is included");
  assert.equal(custom.range.label, "2026-11-01 to 2026-11-03");
  assert.ok(resolveRange("CUSTOM", now, { from: "2026-11-05", to: "2026-11-05" }).ok, "one single day is allowed");
});

test("dates: invalid input is refused with a clear message", () => {
  const now = local(2026, 11, 7);
  const bad = (from: string, to: string) => {
    const r = resolveRange("CUSTOM", now, { from, to });
    assert.equal(r.ok, false, `${from} .. ${to}`);
    return r.ok ? "" : r.message;
  };
  assert.match(bad("", "2026-11-02"), /start date/);
  assert.match(bad("2026-11-01", ""), /end date/);
  assert.match(bad("2026-02-30", "2026-03-01"), /start date/, "30 February does not exist");
  assert.match(bad("2026-13-01", "2026-12-01"), /start date/);
  assert.match(bad("01/11/2026", "2026-11-02"), /start date/);
  assert.match(bad("2026-11-05", "2026-11-01"), /not be after/);
  assert.equal(parseLocalDate("2026-11-07")?.getDate(), 7);
  assert.equal(parseLocalDate(" 2026-11-07 ")?.getDate(), 7);
  assert.equal(parseLocalDate("2026-1-7"), null);
  assert.equal(resolveRange("TODAY", new Date(NaN)).ok, false);
  assert.equal(formatLocalDate(local(2026, 1, 5)), "2026-01-05");
});

test("csv: quoting, commas, quotes, line breaks, unicode, empty cells, header and line ends", () => {
  const columns = ["Name", "Note", "Qty"];
  const rows: Cell[][] = [
    ["Plain", "no special", 1],
    ["Comma, inside", 'He said "stop"', 2],
    ["Line\nbreak", "Cr\r\nlf", 3],
    ["Zürich 地震 🚑", null, 0],
  ];
  const csv = toCsv(columns, rows);
  assert.ok(csv.startsWith("﻿"), "byte order mark for Excel");
  assert.ok(csv.endsWith("\r\n"));
  const back = parseCsv(csv);
  assert.equal(back.length, 1 + rows.length, "header plus one line per record");
  assert.deepEqual(back[0], columns);
  assert.deepEqual(back[2], ["Comma, inside", 'He said "stop"', "2"]);
  assert.deepEqual(back[3], ["Line\nbreak", "Cr\r\nlf", "3"]);
  assert.deepEqual(back[4], ["Zürich 地震 🚑", "", "0"], "unicode survives and null is empty");
  assert.equal(csvCell(null), "");
  assert.equal(csvCell(Number.NaN), "");
});

test("csv: text that a spreadsheet would run as a formula is neutralized, real numbers are not", () => {
  for (const evil of ["=1+1", "+SUM(A1)", "-2+3", "@cmd", '=HYPERLINK("http://x","y")', "\t=1", "\r=1"]) {
    assert.ok(neutralizeFormula(evil).startsWith("'"), `neutralized: ${JSON.stringify(evil)}`);
    assert.ok(!/^[=+\-@\t\r]/.test(csvCell(evil).replace(/^"/, "")), `exported safely: ${JSON.stringify(evil)}`);
  }
  assert.equal(csvCell(-5), "-5", "a real negative number stays a number");
  assert.equal(csvCell("-5"), "'-5", "but the text -5 is made safe");
  assert.equal(neutralizeFormula("Water"), "Water");
  assert.equal(neutralizeFormula("a=b"), "a=b", "only the first character matters");
  const out = parseCsv(toCsv(["Name"], [["=cmd|' /C calc'!A0"]]));
  assert.equal(out[1][0], "'=cmd|' /C calc'!A0");
});

test("html: all database text is escaped, the title, dates and totals are shown, wide tables get a landscape page", () => {
  const report: Report = {
    type: "INVENTORY", title: "Inventory Report", generatedAt: "2026-11-07T10:00:00.000Z", rangeLabel: "Last 7 days (2026-11-01 to 2026-11-07)",
    summary: [{ label: "Supply types", value: "2" }], columns: ["Name", "Qty"], rows: [["<script>alert(1)</script>", 3], ['A & "B"', null]], totalRows: 2, notes: ["A note."],
  };
  const html = reportToHtml(report);
  assert.ok(!html.includes("<script>"), "no raw script tag");
  assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;") && html.includes("A &amp; &quot;B&quot;"));
  assert.ok(html.includes("Inventory Report") && html.includes("Last 7 days (2026-11-01 to 2026-11-07)") && html.includes("Records: 2"));
  assert.ok(html.includes("thead") && html.includes("page-break-inside: avoid") && html.includes("overflow-wrap: anywhere"));
  assert.ok(!html.includes("landscape"));
  assert.ok(reportToHtml({ ...report, columns: Array.from({ length: 9 }, (_, i) => `C${i}`), rows: [] }).includes("landscape"));
  assert.ok(reportToHtml({ ...report, rows: [] }).includes("No records in the selected dates."));
  assert.equal(escapeHtml(`<>&"'`), "&lt;&gt;&amp;&quot;&#39;");
});

test("file names are readable and safe", () => {
  const report = { type: "SYNC", generatedAt: "2026-11-07T14:25:30.123Z" } as Report;
  assert.equal(reportFileName(report, "csv"), "cadem-synchronization-20261107-142530Z.csv");
  assert.equal(reportFileName({ ...report, type: "INVENTORY" }, "pdf"), "cadem-inventory-20261107-142530Z.pdf");
  assert.equal(REPORT_TYPES.length, 5);
});

test("empty database: every report builds with zero counts and an empty table", async () => {
  const now = new Date().toISOString();
  await profileRepository.create({ id: RESCUER, displayName: "Report Tester", role: null, createdAt: now, updatedAt: now });
  for (const { value } of REPORT_TYPES) {
    const report = await buildReport(value as ReportType, null);
    assert.equal(report.totalRows, 0, value);
    assert.equal(report.rows.length, 0);
    assert.ok(report.columns.length > 3);
    assert.equal(report.rangeLabel, "All records");
    assert.ok(reportToHtml(report).includes("No records in the selected dates."));
    assert.equal(parseCsv(toCsv(report.columns, report.rows)).length, 1, "only the header");
  }
  assert.equal(summaryOf(await buildReport("VICTIMS", null))["Total victims"], "0");
  assert.equal(summaryOf(await buildReport("INVENTORY", null))["Supply types"], "0");
});

test("victim report: exact triage counts, linked and unlinked, no personal text, only real data", async () => {
  const incident = await createIncident({ title: "Report Incident", reportedBy: RESCUER });
  const a = await createVictim({ triagePriority: "IMMEDIATE", createdBy: RESCUER, label: SECRET, notes: "private note text", area: "Hidden Area Place", ageYears: 41, incidentId: incident.id });
  await createVictim({ triagePriority: "IMMEDIATE", createdBy: RESCUER });
  await createVictim({ triagePriority: "URGENT", createdBy: RESCUER, incidentId: incident.id });
  await createVictim({ triagePriority: "MISSING", createdBy: RESCUER });
  await createVictim({ triagePriority: "DECEASED", createdBy: RESCUER });
  const report = await buildReport("VICTIMS", null);
  const s = summaryOf(report);
  assert.equal(s["Total victims"], "5");
  assert.equal(s["Triage: Immediate"], "2");
  assert.equal(s["Triage: Urgent"], "1");
  assert.equal(s["Triage: Delayed"], "0", "a category with no victims shows 0, it is not left out");
  assert.equal(s["Triage: Missing"], "1");
  assert.equal(s["Triage: Deceased"], "1");
  assert.equal(s["Linked to an incident"], "2");
  assert.equal(s["Not linked to an incident"], "3");
  assert.equal(report.rows.length, 5);
  assert.equal(new Set(report.rows.map((r) => r[0])).size, 5, "no victim twice");
  const everything = JSON.stringify(report) + toCsv(report.columns, report.rows) + reportToHtml(report);
  for (const secret of [SECRET, "private note text", "Hidden Area Place", "41"]) {
    if (secret === "41") continue; // a bare number can appear in ids; the others must never appear
    assert.ok(!everything.includes(secret), `${secret} must not be in a victim report`);
  }
  assert.deepEqual(report.columns, ["Victim ID", "Triage", "Status", "Incident ID", "Incident title", "Created (UTC)", "Last updated (UTC)"]);
  const mine = report.rows.find((r) => r[0] === a.id)!;
  assert.equal(mine[1], "Immediate");
  assert.equal(mine[4], "Report Incident");
});

test("incident report: counts by status, linked victims counted once, null close date stays empty", async () => {
  const closed = await createIncident({ title: "Closed one", reportedBy: RESCUER });
  await updateIncident(closed.id, { status: "CLOSED" });
  const progress = await createIncident({ title: "Busy one", reportedBy: RESCUER });
  await updateIncident(progress.id, { status: "IN_PROGRESS" });
  const v = await createVictim({ triagePriority: "DELAYED", createdBy: RESCUER, incidentId: progress.id });
  await setVictimIncident(v.id, closed.id); // moved: it now counts for ONE incident only
  const report = await buildReport("INCIDENTS", null);
  const s = summaryOf(report);
  assert.equal(s["Total incidents"], "3");
  assert.equal(s["Status: Open"], "1");
  assert.equal(s["Status: In progress"], "1");
  assert.equal(s["Status: Closed"], "1");
  assert.equal(s["Victims linked to these incidents"], "3", "report incident(1 + 1 victims) and closed one(1) = victims with an incident");
  const rowFor = (title: string) => report.rows.find((r) => r[1] === title)!;
  assert.equal(rowFor("Closed one")[6], 1);
  assert.equal(rowFor("Busy one")[6], 0, "the moved victim is not counted twice");
  assert.notEqual(rowFor("Closed one")[5], null, "a closed incident has its close time");
  assert.equal(rowFor("Busy one")[5], null);
  assert.ok(toCsv(report.columns, report.rows).includes(",,"), "an empty close time is an empty cell");
  assert.ok(report.notes.some((n) => n.includes("does not record an incident category or location")));
});

test("inventory report: same stock rule as the dashboard, quantities added within a unit only, names made safe in CSV", async () => {
  await createSupply({ name: "Water", quantity: 50, unit: "bottles", minStock: 10 });
  await createSupply({ name: "Juice", quantity: 5, unit: "Bottles", minStock: 10 });
  await createSupply({ name: "Torches", quantity: 0, unit: "pcs", minStock: 4 });
  await createSupply({ name: "=cmd|' /C calc'!A0", quantity: 3, unit: "pcs", minStock: 3 });
  const report = await buildReport("INVENTORY", null);
  const stock = await countSupplyStock();
  const s = summaryOf(report);
  assert.equal(s["Supply types"], String(stock.total));
  assert.equal(s["Low stock (at or below minimum, includes out of stock)"], String(stock.low));
  assert.equal(s["Out of stock"], String(stock.out));
  assert.equal(s["Stock OK"], String(stock.ok));
  assert.equal(stock.low, 3);
  assert.equal(stock.out, 1);
  const bottles = Object.entries(s).filter(([k]) => k.toLowerCase() === "total quantity in bottles");
  assert.equal(bottles.length, 1, "same unit in different letter case is one unit");
  assert.equal(bottles[0][1], "55 (2 types)");
  assert.equal(s["Total quantity in pcs"], "3 (2 types)", "pieces are not added to bottles");
  const statusOf = (name: string) => report.rows.find((r) => r[1] === name)![5];
  assert.equal(statusOf("Water"), "OK");
  assert.equal(statusOf("Juice"), "LOW");
  assert.equal(statusOf("Torches"), "OUT");
  const csv = toCsv(report.columns, report.rows);
  assert.ok(csv.includes("'=cmd|' /C calc'!A0"), "formula text is neutralized in the file");
  assert.ok(!csv.includes(",=cmd"), "and never starts a cell");
  const stored = await withDatabase((db) => db.getFirstAsync<{ name: string }>("SELECT name FROM inventory_supplies WHERE name LIKE '=cmd%'"));
  assert.equal(stored?.name, "=cmd|' /C calc'!A0", "the database itself is unchanged");
});

test("sync report: real runs only; counts add up for completed runs only; unfinished runs are not completed", async () => {
  const peer = "peer-device-reports-01";
  const ok = await startSyncRun(peer);
  await finishSyncRun(ok, "SYNCED", null, { inserted: 4, updated: 2, unchanged: 10, keptLocal: 1, conflicts: 1, failed: 0 });
  await new Promise((r) => setTimeout(r, 5));
  const bad = await startSyncRun(peer);
  await finishSyncRun(bad, "SYNC_FAILED", "network", { inserted: 99, updated: 99, unchanged: 99, keptLocal: 0, conflicts: 99, failed: 0 });
  await new Promise((r) => setTimeout(r, 5));
  await startSyncRun(peer); // never finished
  await exec("INSERT INTO sync_conflicts (id, peer_device_id, record_type, record_id, reason, incoming_json, incoming_hash, local_hash, detected_at, status) VALUES ('rep-c1', '" + peer + "', 'VICTIM', 'victim-x', 'both-changed', '{\"secret\":\"payload\"}', '" + "a".repeat(64) + "', NULL, '2026-05-01T10:00:00.000Z', 'OPEN')");
  const report = await buildReport("SYNC", null, new Date(Date.now() + 3_600_000));
  const s = summaryOf(report);
  assert.equal(s["Sync runs"], "3");
  assert.equal(s["Completed"], "1");
  assert.equal(s["Failed"], "1");
  assert.equal(s["Started but not finished"], "1");
  assert.equal(s["Records inserted (completed runs)"], "4", "the failed run's partial counts are not added");
  assert.equal(s["Records updated (completed runs)"], "2");
  assert.equal(s["Conflicts waiting for review now"], "1");
  assert.deepEqual(report.rows.map((r) => r[2]).sort(), ["Completed", "Did not finish", "Failed"]);
  assert.ok(report.rows.find((r) => r[2] === "Failed")![11] === "network");
  assert.ok(!JSON.stringify(report).includes("payload"), "conflict payloads are never in the report");
  assert.ok(report.notes.some((n) => n.includes("direction")));
});

test("audit report: who, what and when only; the earlier and new values are left out", async () => {
  const v = await createVictim({ triagePriority: "URGENT", createdBy: RESCUER, label: SECRET });
  await updateVictim(v.id, { triagePriority: "IMMEDIATE", notes: "private note text" });
  const report = await buildReport("AUDIT", null);
  assert.ok(report.totalRows > 0);
  assert.deepEqual(report.columns, ["Event ID", "Time (UTC)", "Action", "Record type", "Record ID", "Device ID", "Person ID", "Origin"]);
  const text = JSON.stringify(report);
  const hit = text.indexOf("IMMEDIATE");
  assert.equal(hit, -1, "no stored change values: " + (hit >= 0 ? text.slice(Math.max(0, hit - 80), hit + 40) : ""));
  assert.ok(!text.includes(SECRET) && !text.includes("private note text"));
  // triage and notes changed together, so the stored action is the general UPDATED
  const labels = Object.keys(summaryOf(report));
  assert.ok(labels.includes("Action: CREATED") && labels.includes("Action: UPDATED"), labels.join(", "));
});

test("date filtering: records are in or out by their real timestamps, end day included, nothing double counted", async () => {
  await exec("DELETE FROM victims_casualties WHERE 1 = 0"); // keep the table in use; records below are added with set times
  const mk = async (triage: "URGENT" | "DELAYED") => (await createVictim({ triagePriority: triage, createdBy: RESCUER })).id;
  const inside = await mk("URGENT");
  const lastInstant = await mk("URGENT");
  const nextMidnight = await mk("DELAYED");
  const before = await mk("DELAYED");
  const iso = (d: Date) => d.toISOString();
  const set = (id: string, d: Date) => exec(`UPDATE victims_casualties SET created_at = '${iso(d)}', updated_at = '${iso(d)}' WHERE id = '${id}'`);
  await set(inside, local(2031, 3, 10, 12));
  await set(lastInstant, local(2031, 3, 12, 23, 59, 59, 999));
  await set(nextMidnight, local(2031, 3, 13, 0, 0, 0, 0));
  await set(before, local(2031, 3, 9, 23, 59, 59, 999));
  const range = resolveRange("CUSTOM", new Date(), { from: "2031-03-10", to: "2031-03-12" });
  assert.ok(range.ok);
  const report = await buildReport("VICTIMS", range.range);
  const ids = report.rows.map((r) => r[0]);
  assert.deepEqual(ids.sort(), [inside, lastInstant].sort(), "first day and last day are included, the next midnight and the instant before the start are not");
  assert.equal(summaryOf(report)["Total victims"], "2");
  assert.equal(report.rangeLabel, "2031-03-10 to 2031-03-12");
  assert.equal(parseCsv(toCsv(report.columns, report.rows)).length, 3);
  // a record created long ago but changed inside the range is included once
  const oldButChanged = await mk("URGENT");
  await exec(`UPDATE victims_casualties SET created_at = '${iso(local(2020, 1, 1, 12))}', updated_at = '${iso(local(2031, 3, 11, 9))}' WHERE id = '${oldButChanged}'`);
  const again = await buildReport("VICTIMS", range.range);
  assert.equal(again.rows.filter((r) => r[0] === oldButChanged).length, 1);
  assert.equal(summaryOf(again)["Total victims"], "3");
  const empty = resolveRange("CUSTOM", new Date(), { from: "2040-01-01", to: "2040-01-02" });
  assert.ok(empty.ok);
  const none = await buildReport("VICTIMS", empty.range);
  assert.equal(none.rows.length, 0);
  assert.equal(summaryOf(none)["Total victims"], "0");
  assert.ok(reportToHtml(none).includes("2040-01-01 to 2040-01-02"));
});

test("a large report: the summary counts everything, the table is capped, the CSV stays correct, the PDF is capped separately", async () => {
  await exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${REPORT_ROW_LIMIT + 100})
    INSERT INTO inventory_supplies (id, name, quantity, unit, min_stock, updated_by, updated_at)
    SELECT 'bulk-' || i, 'Bulk item ' || i, i % 7, 'units', 3, NULL, '2026-06-01T00:00:00.000Z' FROM n`);
  const started = Date.now();
  const report = await buildReport("INVENTORY", null);
  assert.equal(report.rows.length, REPORT_ROW_LIMIT);
  const total = Number(summaryOf(report)["Supply types"]);
  assert.ok(total >= REPORT_ROW_LIMIT + 100);
  assert.equal(report.totalRows, total);
  assert.ok(report.notes.some((n) => n.includes(`newest ${REPORT_ROW_LIMIT} of ${total}`)), "the cap is stated");
  const csv = toCsv(report.columns, report.rows);
  assert.equal(parseCsv(csv).length, REPORT_ROW_LIMIT + 1);
  const html = reportToHtml(report);
  assert.equal((html.match(/<tr><td>/g) ?? []).length, PDF_ROW_LIMIT, "the PDF holds at most its own limit");
  assert.ok(html.includes(`first ${PDF_ROW_LIMIT} of ${REPORT_ROW_LIMIT} rows`));
  assert.ok(Date.now() - started < 20_000, "a large report is built in reasonable time");
});
