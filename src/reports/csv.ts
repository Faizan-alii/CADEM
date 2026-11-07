// CSV text for a report table. Comma separated, text in double quotes where needed (quotes doubled), CRLF line ends, and a
// UTF-8 byte-order mark so Excel reads non-English text correctly.

export type Cell = string | number | null;

const FORMULA_START = /^[=+\-@\t\r]/;

// Spreadsheet programs run a cell that starts with = + - @ (or a tab / carriage return) as a formula. Text from the database
// (a supply called "=HYPERLINK(...)") must stay text, so such a cell gets a leading apostrophe. Real numbers are untouched,
// and the database is never changed: this happens only in the exported text.
export function neutralizeFormula(text: string): string {
  return FORMULA_START.test(text) ? `'${text}` : text;
}

export function csvCell(value: Cell): string {
  if (value === null || value === undefined) return "";
  const text = typeof value === "number" ? (Number.isFinite(value) ? String(value) : "") : neutralizeFormula(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(columns: readonly string[], rows: readonly (readonly Cell[])[]): string {
  const lines = [columns.map(csvCell).join(","), ...rows.map((row) => row.map(csvCell).join(","))];
  return `﻿${lines.join("\r\n")}\r\n`;
}
