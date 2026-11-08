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
  {
    description: "Phase 08: device-to-device sync bookkeeping (new tables only)",
    sql: `-- Migration 3 (Phase 08). Only NEW tables; victims, incidents, inventory and rescuers are untouched.
-- This device's own identity for synchronization (one row, created on first use).
CREATE TABLE sync_device (
  slot INTEGER PRIMARY KEY CHECK (slot = 1),
  device_id TEXT NOT NULL CHECK (length(device_id) > 0),
  created_at TEXT NOT NULL CHECK (created_at GLOB '????-??-??T??:??:??.???Z')
);

-- The content hash of a record at the last successful synchronization with one peer device.
-- It tells "the sender changed it" from "this device changed it" without trusting device clocks.
CREATE TABLE sync_baseline (
  peer_device_id TEXT NOT NULL CHECK (length(peer_device_id) > 0),
  record_type TEXT NOT NULL CHECK (record_type IN ('RESCUER', 'INCIDENT', 'VICTIM', 'SUPPLY')),
  record_id TEXT NOT NULL CHECK (length(record_id) > 0),
  content_hash TEXT NOT NULL CHECK (length(content_hash) = 64),
  synced_at TEXT NOT NULL CHECK (synced_at GLOB '????-??-??T??:??:??.???Z'),
  PRIMARY KEY (peer_device_id, record_type, record_id)
);

-- An incoming version that was NOT applied because it clashes with the local record.
-- The local record is kept; the incoming one waits here for a person to review.
CREATE TABLE sync_conflicts (
  id TEXT PRIMARY KEY CHECK (length(id) > 0),
  peer_device_id TEXT NOT NULL CHECK (length(peer_device_id) > 0),
  record_type TEXT NOT NULL CHECK (record_type IN ('RESCUER', 'INCIDENT', 'VICTIM', 'SUPPLY')),
  record_id TEXT NOT NULL CHECK (length(record_id) > 0),
  reason TEXT NOT NULL CHECK (length(reason) > 0),
  incoming_json TEXT NOT NULL,
  incoming_hash TEXT NOT NULL CHECK (length(incoming_hash) = 64),
  local_hash TEXT,
  detected_at TEXT NOT NULL CHECK (detected_at GLOB '????-??-??T??:??:??.???Z'),
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'RESOLVED')),
  UNIQUE (peer_device_id, record_type, record_id, incoming_hash)
);

-- One row per synchronization run on the receiving device.
CREATE TABLE sync_history (
  id TEXT PRIMARY KEY CHECK (length(id) > 0),
  peer_device_id TEXT NOT NULL CHECK (length(peer_device_id) > 0),
  status TEXT NOT NULL CHECK (status IN ('SYNCING', 'SYNCED', 'SYNC_FAILED')),
  error_code TEXT,
  started_at TEXT NOT NULL CHECK (started_at GLOB '????-??-??T??:??:??.???Z'),
  finished_at TEXT CHECK (finished_at IS NULL OR finished_at GLOB '????-??-??T??:??:??.???Z'),
  inserted_count INTEGER NOT NULL DEFAULT 0 CHECK (inserted_count >= 0),
  updated_count INTEGER NOT NULL DEFAULT 0 CHECK (updated_count >= 0),
  unchanged_count INTEGER NOT NULL DEFAULT 0 CHECK (unchanged_count >= 0),
  kept_local_count INTEGER NOT NULL DEFAULT 0 CHECK (kept_local_count >= 0),
  conflict_count INTEGER NOT NULL DEFAULT 0 CHECK (conflict_count >= 0),
  failed_count INTEGER NOT NULL DEFAULT 0 CHECK (failed_count >= 0)
);

CREATE INDEX idx_sync_conflicts_status ON sync_conflicts (status);
CREATE INDEX idx_sync_history_started ON sync_history (started_at);`,
  },
  {
    description: "Missing triage option and victim area (victims table rebuilt, records copied)",
    sql: `-- Migration 4. SQLite cannot change a CHECK rule in place, so the victims table is rebuilt with the new rules and every
-- record is copied. Nothing else references this table (it only points out to incidents and rescuers).
-- New: triage_priority may be 'MISSING' (never together with IN_CARE or TRANSFERRED), and an optional 'area' text.
CREATE TABLE victims_casualties_new (
  id TEXT PRIMARY KEY CHECK (length(id) > 0),
  incident_id TEXT REFERENCES emergency_incidents (id) ON DELETE RESTRICT,
  label TEXT CHECK (label IS NULL OR length(trim(label)) > 0),
  age_years INTEGER CHECK (age_years IS NULL OR (age_years >= 0 AND age_years <= 120)),
  area TEXT CHECK (area IS NULL OR (length(trim(area)) > 0 AND length(area) <= 80)),
  triage_priority TEXT NOT NULL CHECK (triage_priority IN ('IMMEDIATE', 'URGENT', 'DELAYED', 'MISSING', 'DECEASED')),
  status TEXT NOT NULL DEFAULT 'REGISTERED' CHECK (status IN ('REGISTERED', 'IN_CARE', 'TRANSFERRED', 'CLOSED')),
  notes TEXT CHECK (notes IS NULL OR length(notes) <= 500),
  created_by TEXT NOT NULL REFERENCES users_rescuers (id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL CHECK (created_at GLOB '????-??-??T??:??:??.???Z'),
  updated_at TEXT NOT NULL CHECK (updated_at GLOB '????-??-??T??:??:??.???Z'),
  CHECK (NOT (triage_priority = 'DECEASED' AND status = 'IN_CARE')),
  CHECK (NOT (triage_priority = 'MISSING' AND status IN ('IN_CARE', 'TRANSFERRED')))
);

INSERT INTO victims_casualties_new (id, incident_id, label, age_years, triage_priority, status, notes, created_by, created_at, updated_at)
  SELECT id, incident_id, label, age_years, triage_priority, status, notes, created_by, created_at, updated_at FROM victims_casualties;

DROP TABLE victims_casualties;
ALTER TABLE victims_casualties_new RENAME TO victims_casualties;

CREATE INDEX idx_victims_incident ON victims_casualties (incident_id);
CREATE INDEX idx_victims_triage_status ON victims_casualties (triage_priority, status);`,
  },
  {
    description: "Phase 10: audit trail (new table, append-only)",
    sql: `-- Migration 5. A history of important changes. New table only; no existing record is touched.
-- actor_id and device_id are plain text on purpose (no foreign keys): the history must outlive any record.
-- The two triggers refuse UPDATE and DELETE, so the application cannot edit or remove an event by accident.
CREATE TABLE audit_events (
  id TEXT PRIMARY KEY CHECK (length(id) > 0),
  entity_type TEXT NOT NULL CHECK (entity_type IN ('VICTIM', 'INCIDENT', 'SUPPLY')),
  entity_id TEXT NOT NULL CHECK (length(entity_id) > 0),
  action TEXT NOT NULL CHECK (action IN ('CREATED', 'UPDATED', 'TRIAGE_CHANGED', 'STATUS_CHANGED', 'INCIDENT_LINK_CHANGED', 'QUANTITY_CHANGED')),
  changes_json TEXT NOT NULL CHECK (length(changes_json) > 0 AND length(changes_json) <= 2000),
  actor_id TEXT CHECK (actor_id IS NULL OR length(actor_id) > 0),
  device_id TEXT NOT NULL CHECK (length(device_id) > 0),
  origin TEXT NOT NULL CHECK (origin IN ('LOCAL', 'IMPORTED')),
  created_at TEXT NOT NULL CHECK (created_at GLOB '????-??-??T??:??:??.???Z')
);
CREATE INDEX idx_audit_created ON audit_events (created_at);
CREATE INDEX idx_audit_entity ON audit_events (entity_type, entity_id);
CREATE TRIGGER audit_events_no_update BEFORE UPDATE ON audit_events
BEGIN SELECT RAISE(ABORT, 'audit events cannot be changed'); END;
CREATE TRIGGER audit_events_no_delete BEFORE DELETE ON audit_events
BEGIN SELECT RAISE(ABORT, 'audit events cannot be deleted'); END;`,
  },
  {
    description: "Phase 13: alert states (new table only)",
    sql: `-- Migration 6. Alerts themselves are NOT stored: they are worked out from the records each time. This table only remembers
-- what the user did with an alert (acknowledged, dismissed) and when a condition ended, so the same condition is not
-- announced again and the history stays. One row per EPISODE of a condition. entity_id has no foreign key on purpose:
-- the history must outlive the record. Device-local; it is not part of synchronization.
CREATE TABLE alert_states (
  id TEXT PRIMARY KEY CHECK (length(id) > 0),
  alert_key TEXT NOT NULL CHECK (length(alert_key) > 0),
  alert_type TEXT NOT NULL CHECK (alert_type IN ('VICTIM_HIGH_PRIORITY', 'LOW_STOCK', 'OUT_OF_STOCK', 'SYNC_FAILED', 'SYNC_UNFINISHED', 'SYNC_CONFLICT')),
  entity_type TEXT NOT NULL CHECK (entity_type IN ('VICTIM', 'SUPPLY', 'SYNC_RUN', 'SYNC_CONFLICT')),
  entity_id TEXT NOT NULL CHECK (length(entity_id) > 0),
  state TEXT NOT NULL CHECK (state IN ('ACTIVE', 'ACKNOWLEDGED', 'DISMISSED', 'RESOLVED')),
  detail TEXT CHECK (detail IS NULL OR length(detail) <= 200),
  created_at TEXT NOT NULL CHECK (created_at GLOB '????-??-??T??:??:??.???Z'),
  acknowledged_at TEXT CHECK (acknowledged_at IS NULL OR acknowledged_at GLOB '????-??-??T??:??:??.???Z'),
  dismissed_at TEXT CHECK (dismissed_at IS NULL OR dismissed_at GLOB '????-??-??T??:??:??.???Z'),
  resolved_at TEXT CHECK (resolved_at IS NULL OR resolved_at GLOB '????-??-??T??:??:??.???Z'),
  notified_at TEXT CHECK (notified_at IS NULL OR notified_at GLOB '????-??-??T??:??:??.???Z'),
  CHECK ((state = 'RESOLVED') = (resolved_at IS NOT NULL))
);
-- At most ONE open episode per condition: this is what stops duplicates, even if two refreshes ran at once.
CREATE UNIQUE INDEX uq_alert_open ON alert_states (alert_key) WHERE state <> 'RESOLVED';
CREATE INDEX idx_alert_state ON alert_states (state, created_at);`,
  },
  {
    description: "Phase 15: link to a cloud account (new table only)",
    sql: `-- Migration 7. ONE row at most: which cloud account and workspace this phone is linked to, and how far it has read.
-- The records themselves, the pending changes and the agreements with the cloud are NOT here: they use the existing
-- sync_baseline (peer = 'cloud:<workspace id>') and sync_conflicts tables. user_id / workspace_id are the cloud's ids;
-- there is no foreign key because nothing local owns them. Tokens and passwords are never stored in the database.
CREATE TABLE cloud_link (
  slot INTEGER PRIMARY KEY CHECK (slot = 1),
  user_id TEXT NOT NULL CHECK (length(user_id) > 0),
  workspace_id TEXT NOT NULL CHECK (length(workspace_id) > 0),
  records_cursor INTEGER NOT NULL DEFAULT 0 CHECK (records_cursor >= 0),
  audit_cursor INTEGER NOT NULL DEFAULT 0 CHECK (audit_cursor >= 0),
  audit_uploaded_rowid INTEGER NOT NULL DEFAULT 0 CHECK (audit_uploaded_rowid >= 0),
  linked_at TEXT NOT NULL CHECK (linked_at GLOB '????-??-??T??:??:??.???Z'),
  last_synced_at TEXT CHECK (last_synced_at IS NULL OR last_synced_at GLOB '????-??-??T??:??:??.???Z'),
  last_error TEXT CHECK (last_error IS NULL OR length(last_error) <= 200)
);`,
  },
  {
    description: "Faster sorted lists (indexes only, no data change)",
    sql: `-- Migration 8. Indexes only: no table, column, row or rule changes. Each one matches an ORDER BY the screens use, so
-- SQLite can read the first rows in order instead of reading the whole table and sorting it.
CREATE INDEX idx_victims_created ON victims_casualties (created_at DESC, id);
CREATE INDEX idx_victims_updated ON victims_casualties (updated_at DESC, id);
CREATE INDEX idx_incidents_updated ON emergency_incidents (updated_at DESC, id);
CREATE INDEX idx_supplies_updated ON inventory_supplies (updated_at DESC, id);
CREATE INDEX idx_sync_history_finished ON sync_history (status, finished_at);`,
  },
];

export const SCHEMA_VERSION = MIGRATIONS.length;
