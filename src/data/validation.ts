import { DataError } from "./errors";

// Input checks that run before any SQL. They throw DataError("invalid-input").

function fail(message: string): never {
  throw new DataError("invalid-input", message);
}

export function requireText(value: unknown, field: string, maxLength: number): string {
  if (typeof value !== "string") fail(`${field} must be text.`);
  const text = value.trim();
  if (text.length === 0) fail(`${field} is required.`);
  if (text.length > maxLength) fail(`${field} must be ${maxLength} characters or fewer.`);
  return text;
}

// Returns null for missing or blank text.
export function optionalText(value: unknown, field: string, maxLength: number): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") fail(`${field} must be text.`);
  const text = value.trim();
  if (text.length === 0) return null;
  if (text.length > maxLength) fail(`${field} must be ${maxLength} characters or fewer.`);
  return text;
}

export function requireWholeNumber(value: unknown, field: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value)) fail(`${field} must be a whole number.`);
  if (value < min || value > max) fail(`${field} must be between ${min} and ${max}.`);
  return value;
}

export function optionalWholeNumber(
  value: unknown,
  field: string,
  min: number,
  max: number,
): number | null {
  if (value === undefined || value === null) return null;
  return requireWholeNumber(value, field, min, max);
}

export function requireId(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim().length === 0) fail(`${field} is required.`);
  return value;
}

export function requireOneOf<T extends string>(
  value: unknown,
  allowed: readonly T[],
  field: string,
): T {
  if (!allowed.includes(value as T)) fail(`${field} is not a valid value.`);
  return value as T;
}

export function clampLimit(limit: number | undefined): number {
  if (limit === undefined) return 100;
  if (!Number.isInteger(limit) || limit < 1) fail("limit must be a positive whole number.");
  return Math.min(limit, 500);
}

// Search helpers shared by the repositories.
export const SEARCH_MAX = 80;

// Makes % and _ in the search text match themselves instead of acting as wildcards.
// Use with: LIKE ? ESCAPE '\\'
export function likePattern(term: string): string {
  return `%${term.replace(/[\\%_]/g, (character) => `\\${character}`)}%`;
}
