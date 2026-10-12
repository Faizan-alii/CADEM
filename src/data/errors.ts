// Errors from the data layer. `message` is for developers (never contains record contents);
// `userMessage` is short and safe to show on screen.
export type DataErrorCode =
  | "open" // database could not be opened or configured
  | "migration" // a schema migration failed (and was rolled back)
  | "integrity" // integrity or foreign-key check failed
  | "invalid-input" // rejected before any SQL ran
  | "invalid-data" // a stored row has an unexpected shape or value
  | "not-found"
  | "unique" // duplicate value for a unique column
  | "foreign-key" // references a record that does not exist, or is still referenced
  | "constraint" // another CHECK / NOT NULL rule
  | "query"; // anything else

const USER_MESSAGES: Record<DataErrorCode, string> = {
  open: "CADEM could not open its data on this device.",
  migration: "CADEM could not update its data format. Your data was not changed.",
  integrity: "CADEM found a problem in its stored data.",
  "invalid-input": "Some values are not valid.",
  "invalid-data": "A stored record could not be read.",
  "not-found": "That record no longer exists.",
  unique: "A record with the same value already exists.",
  "foreign-key": "That record is linked to other records.",
  constraint: "Some values break a data rule.",
  query: "The data could not be saved or read. Please try again.",
};

export class DataError extends Error {
  readonly code: DataErrorCode;
  readonly userMessage: string;

  constructor(code: DataErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "DataError";
    this.code = code;
    this.userMessage = USER_MESSAGES[code];
  }
}

// Turns any thrown value into a DataError. SQLite reports rule violations only as text.
export function toDataError(error: unknown, fallback: DataErrorCode = "query"): DataError {
  if (error instanceof DataError) return error;
  const text = error instanceof Error ? error.message : String(error);
  if (/FOREIGN KEY constraint failed/i.test(text)) {
    return new DataError("foreign-key", "FOREIGN KEY constraint failed", { cause: error });
  }
  if (/UNIQUE constraint failed|PRIMARY KEY must be unique/i.test(text)) {
    return new DataError("unique", "UNIQUE constraint failed", { cause: error });
  }
  if (/CHECK constraint failed|NOT NULL constraint failed/i.test(text)) {
    return new DataError("constraint", "CHECK or NOT NULL constraint failed", { cause: error });
  }
  return new DataError(fallback, `Database operation failed (${fallback}).`, { cause: error });
}
