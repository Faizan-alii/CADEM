// Database schema as an ordered list of migrations. MIGRATIONS[0] creates version 1,
// MIGRATIONS[1] moves 1 to 2, and so on; the database stores its version in PRAGMA user_version.
// Rules: never edit a migration that has shipped, only append. Each one runs inside a transaction
// together with its version bump, so it is applied completely or not at all.
export const DATABASE_NAME = "cadem.db";

export type Migration = { description: string; sql: string };

export const MIGRATIONS: readonly Migration[] = [
  {
    description: "Phase 03: single local device profile",
    sql: `CREATE TABLE IF NOT EXISTS local_profile (
    slot INTEGER PRIMARY KEY CHECK (slot = 1),
    id TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL CHECK (length(trim(display_name)) > 0),
    role TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );`,
  },
  {
    description: "Phase 04: rescuers, incidents, victims, inventory",
    sql: `-- Migration 2 (Phase 04): core operational tables.
-- The rescuer already stored in local_profile is COPIED (same id), never deleted.
CREATE TABLE users_rescuers (
  id TEXT PRIMARY KEY CHECK (length(id) > 0),
  display_name TEXT NOT NULL CHECK (length(trim(display_name)) > 0),
  role TEXT,
  created_at TEXT NOT NULL CHECK (created_at GLOB '????-??-??T??:??:??.???Z'),
  updated_at TEXT NOT NULL CHECK (updated_at GLOB '????-??-??T??:??:??.???Z')
);

INSERT INTO users_rescuers (id, display_name, role, created_at, updated_at)
  SELECT id, display_name, role, created_at, updated_at FROM local_profile;

-- Which rescuer is the owner of THIS device (at most one row).
CREATE TABLE device_profile (
  slot INTEGER PRIMARY KEY CHECK (slot = 1),
  rescuer_id TEXT NOT NULL UNIQUE REFERENCES users_rescuers (id) ON DELETE RESTRICT
);

INSERT INTO device_profile (slot, rescuer_id) SELECT slot, id FROM local_profile;

CREATE TABLE emergency_incidents (
  id TEXT PRIMARY KEY CHECK (length(id) > 0),
  title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  description TEXT,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'IN_PROGRESS', 'CLOSED')),
  reported_by TEXT NOT NULL REFERENCES users_rescuers (id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL CHECK (created_at GLOB '????-??-??T??:??:??.???Z'),
  updated_at TEXT NOT NULL CHECK (updated_at GLOB '????-??-??T??:??:??.???Z'),
  closed_at TEXT CHECK (closed_at IS NULL OR closed_at GLOB '????-??-??T??:??:??.???Z'),
  CHECK ((status = 'CLOSED') = (closed_at IS NOT NULL))
);

CREATE TABLE victims_casualties (
  id TEXT PRIMARY KEY CHECK (length(id) > 0),
  incident_id TEXT REFERENCES emergency_incidents (id) ON DELETE RESTRICT,
  label TEXT CHECK (label IS NULL OR length(trim(label)) > 0),
  age_years INTEGER CHECK (age_years IS NULL OR (age_years >= 0 AND age_years <= 120)),
  triage_priority TEXT NOT NULL CHECK (triage_priority IN ('IMMEDIATE', 'URGENT', 'DELAYED', 'DECEASED')),
  status TEXT NOT NULL DEFAULT 'REGISTERED' CHECK (status IN ('REGISTERED', 'IN_CARE', 'TRANSFERRED', 'CLOSED')),
  notes TEXT CHECK (notes IS NULL OR length(notes) <= 500),
  created_by TEXT NOT NULL REFERENCES users_rescuers (id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL CHECK (created_at GLOB '????-??-??T??:??:??.???Z'),
  updated_at TEXT NOT NULL CHECK (updated_at GLOB '????-??-??T??:??:??.???Z'),
  CHECK (NOT (triage_priority = 'DECEASED' AND status = 'IN_CARE'))
);

CREATE TABLE inventory_supplies (
  id TEXT PRIMARY KEY CHECK (length(id) > 0),
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  quantity INTEGER NOT NULL CHECK (quantity >= 0),
  unit TEXT NOT NULL CHECK (length(trim(unit)) > 0),
  min_stock INTEGER NOT NULL DEFAULT 0 CHECK (min_stock >= 0),
  updated_by TEXT REFERENCES users_rescuers (id) ON DELETE RESTRICT,
  updated_at TEXT NOT NULL CHECK (updated_at GLOB '????-??-??T??:??:??.???Z')
);

CREATE UNIQUE INDEX uq_inventory_name_unit ON inventory_supplies (name COLLATE NOCASE, unit COLLATE NOCASE);
CREATE INDEX idx_incidents_status ON emergency_incidents (status);
CREATE INDEX idx_victims_incident ON victims_casualties (incident_id);
CREATE INDEX idx_victims_triage_status ON victims_casualties (triage_priority, status);`,
  },
];

export const SCHEMA_VERSION = MIGRATIONS.length;
