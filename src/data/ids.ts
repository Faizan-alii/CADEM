import { randomUUID } from "expo-crypto";

// Identifiers are random UUID strings, generated on the device that creates the record.
// That keeps ids unique across devices, which later sync phases rely on.
export function newId(): string {
  return randomUUID();
}

// All timestamps are UTC text in the form YYYY-MM-DDTHH:MM:SS.sssZ (the output of toISOString()).
// The schema enforces this shape with a CHECK on every timestamp column.
export function nowUtc(): string {
  return new Date().toISOString();
}
