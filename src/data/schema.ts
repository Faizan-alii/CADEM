// Database schema. MIGRATIONS[0] creates schema version 1, MIGRATIONS[1] would create version 2.
// Later phases add their tables here as new entries; never edit an entry that has shipped.
export const DATABASE_NAME = "cadem.db";

export const MIGRATIONS: readonly string[] = [
  // Version 1: the single local device profile. slot = 1 makes a second profile impossible.
  `CREATE TABLE IF NOT EXISTS local_profile (
    slot INTEGER PRIMARY KEY CHECK (slot = 1),
    id TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL CHECK (length(trim(display_name)) > 0),
    role TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );`,
];

export const SCHEMA_VERSION = MIGRATIONS.length;

export const SQL = {
  getProfile:
    "SELECT id, display_name, role, created_at, updated_at FROM local_profile WHERE slot = 1",
  insertProfile:
    "INSERT INTO local_profile (slot, id, display_name, role, created_at, updated_at) VALUES (1, ?, ?, ?, ?, ?)",
  updateProfile:
    "UPDATE local_profile SET display_name = ?, role = ?, updated_at = ? WHERE slot = 1 AND id = ?",
} as const;
