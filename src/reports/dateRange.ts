import type { DateRange } from "../data/rangeClause";

// Date ranges for reports. Days are LOCAL days of the phone (midnight to midnight), turned into UTC timestamps, because the
// database stores UTC. A range is "from (included) to (excluded)", so "Today" is exactly 24 hours of the local day (23 or
// 25 on a daylight-saving change) and a custom end date includes the whole end day.

export type RangePreset = "ALL" | "TODAY" | "LAST_7" | "LAST_30" | "CUSTOM";
export const RANGE_PRESETS: { value: RangePreset; label: string }[] = [
  { value: "ALL", label: "All records" },
  { value: "TODAY", label: "Today" },
  { value: "LAST_7", label: "Last 7 days" },
  { value: "LAST_30", label: "Last 30 days" },
  { value: "CUSTOM", label: "Custom dates" },
];

export type RangeResult = { ok: true; range: DateRange } | { ok: false; message: string };

const pad = (n: number) => String(n).padStart(2, "0");
export function formatLocalDate(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// Strict YYYY-MM-DD that is a real calendar day, as local midnight. Anything else (2026-02-31, 7/11/2026, "") gives null.
export function parseLocalDate(text: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text.trim());
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return date;
}

function dayStart(now: Date, offsetDays: number): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + offsetDays);
}

function build(from: Date, toExclusive: Date, label: string): RangeResult {
  return { ok: true, range: { fromUtc: from.toISOString(), toUtc: toExclusive.toISOString(), label } };
}

export function resolveRange(preset: RangePreset, now: Date, custom?: { from: string; to: string }): RangeResult {
  if (Number.isNaN(now.getTime())) return { ok: false, message: "The phone clock is not valid." };
  switch (preset) {
    case "ALL":
      return { ok: true, range: { fromUtc: null, toUtc: null, label: "All records" } };
    case "TODAY":
      return build(dayStart(now, 0), dayStart(now, 1), `Today (${formatLocalDate(now)})`);
    case "LAST_7":
      return build(dayStart(now, -6), dayStart(now, 1), `Last 7 days (${formatLocalDate(dayStart(now, -6))} to ${formatLocalDate(now)})`);
    case "LAST_30":
      return build(dayStart(now, -29), dayStart(now, 1), `Last 30 days (${formatLocalDate(dayStart(now, -29))} to ${formatLocalDate(now)})`);
    case "CUSTOM": {
      const from = parseLocalDate(custom?.from ?? "");
      if (from === null) return { ok: false, message: "Enter the start date as YYYY-MM-DD, for example 2026-11-01." };
      const to = parseLocalDate(custom?.to ?? "");
      if (to === null) return { ok: false, message: "Enter the end date as YYYY-MM-DD, for example 2026-11-07." };
      if (from.getTime() > to.getTime()) return { ok: false, message: "The start date must not be after the end date." };
      const after = new Date(to.getFullYear(), to.getMonth(), to.getDate() + 1);
      return build(from, after, `${formatLocalDate(from)} to ${formatLocalDate(to)}`);
    }
  }
}
