// A date range for report queries: from (included) to (excluded), both UTC ISO timestamps, or both null for "all records".
// The queries compare the stored UTC timestamp columns directly (they always have the same fixed format), never formatted text.
export type DateRange = { fromUtc: string | null; toUtc: string | null; label: string };

// "A record is in the range when ANY of the given timestamp columns falls inside it." Returns SQL text built only from
// the fixed column names passed by our own code, plus the values as parameters.
export function rangeClause(columns: readonly string[], range: DateRange | null): { sql: string; params: string[] } {
  if (range === null || range.fromUtc === null || range.toUtc === null) return { sql: "1 = 1", params: [] };
  const parts = columns.map((column) => `(${column} >= ? AND ${column} < ?)`);
  const params = columns.flatMap(() => [range.fromUtc as string, range.toUtc as string]);
  return { sql: `(${parts.join(" OR ")})`, params };
}
