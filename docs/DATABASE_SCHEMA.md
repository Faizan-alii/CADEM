# Database Schema (Phase 04)

Local SQLite database, one file, fully offline. Nothing here talks to a network.

## Location and opening

- File name `cadem.db`, created by `expo-sqlite` in the app's private storage on the phone (not in the project folder, so it never reaches GitHub).
- `getDatabase()` in `src/data/database.ts` opens it once, runs `PRAGMA foreign_keys = ON` and checks it is really on, applies pending migrations, then runs integrity checks. A failed attempt is not cached, so retry works. It never deletes or resets data.
- Every repository call goes through `withDatabase()` or `withTransaction()`, which run one at a time. Reason: `withExclusiveTransactionAsync` in `expo-sqlite` opens a NEW connection, and SQLite foreign keys are a per-connection setting (off by default), so they would be off inside it. `withTransaction()` uses the main connection instead, and the queue stops unrelated queries from joining a transaction.

## Versions and migrations

- Version = `PRAGMA user_version`. The list `MIGRATIONS` in `src/data/schema.ts` is ordered: entry 0 builds version 1, entry 1 moves 1 to 2.
- Each migration runs in one transaction together with its version bump: all of it, or none of it. A failure is reported as `DataError("migration")` and the database stays at the old version.
- Add a change by appending a new entry. Never edit a shipped entry (a test checks the hash of migration 1).
- A database newer than the app is refused, not touched.

| Version | Phase | Content |
|---|---|---|
| 1 | 03 | `local_profile` (one row: the device owner) |
| 2 | 04 | `users_rescuers`, `device_profile`, `emergency_incidents`, `victims_casualties`, `inventory_supplies`, indexes |

Migration 2 copies the Phase 03 profile into `users_rescuers` (same id) and links it in `device_profile`. `local_profile` is kept as it was and is no longer read. Dropping it can be a later migration once it is certain nothing is lost.

## Conventions

- **Ids**: random UUID text, created on the creating device (`expo-crypto`), so ids stay unique across devices for later sync.
- **Timestamps**: UTC text `YYYY-MM-DDTHH:MM:SS.sssZ` (JavaScript `toISOString()`). Every timestamp column has a CHECK on that shape.
- **Quantities**: whole numbers (`INTEGER`), never negative; `unit` is free text such as "box". Fractions are not supported; pick a smaller unit (ml instead of litres).
- **Deleting**: all foreign keys are `ON DELETE RESTRICT`, so nothing is ever deleted by cascade. The repositories' `delete...` functions exist for test clean-up only; no screen uses them.

## Tables

`users_rescuers` (all rescuers; the device owner is one of them)
`id` PK, `display_name` not blank, `role` optional, `created_at`, `updated_at`.

`device_profile` (which rescuer owns this device; max one row)
`slot` PK = 1, `rescuer_id` unique, FK to `users_rescuers`. The PIN is NOT stored here or anywhere in SQLite; it stays in SecureStore (see `SECURITY_NOTES.md`).

`emergency_incidents`
`id` PK, `title` not blank, `description` optional, `status` OPEN / IN_PROGRESS / CLOSED, `reported_by` FK rescuer (required), `created_at`, `updated_at`, `closed_at`. Rule: `closed_at` is set exactly when status is CLOSED.

`victims_casualties`
`id` PK, `incident_id` FK incident (optional: a victim may be unassigned), `label` optional name or temporary label, `age_years` optional 0 to 120, `triage_priority` IMMEDIATE / URGENT / DELAYED / DECEASED, `status` REGISTERED / IN_CARE / TRANSFERRED / CLOSED, `notes` optional up to 500 characters, `created_by` FK rescuer (required), `created_at`, `updated_at`.
Triage priority and record status are different things. DECEASED is a final classification, not a severity level: a DECEASED record can never be IN_CARE (CHECK constraint and repository rule).

`inventory_supplies`
`id` PK, `name`, `quantity` >= 0, `unit`, `min_stock` >= 0 (default 0), `updated_by` FK rescuer (optional), `updated_at`. Unique on name plus unit, ignoring letter case.

## Indexes (only for plausible queries)

`idx_incidents_status`, `idx_victims_incident`, `idx_victims_triage_status`, `uq_inventory_name_unit`. Foreign-key columns `created_by`, `reported_by`, `updated_by` are not indexed on purpose: the tables are small and rescuers are rarely deleted.

## Data access (`src/data/`)

`profileRepository` (used by the Phase 03 login flow), `incidentRepository`, `victimRepository`, `inventoryRepository`: create, get, list (default limit 100, maximum 500), update (only listed fields), delete (tests only). All SQL is parameterized; input is checked before SQL (`validation.ts`); rows are checked when read (unknown enum values raise `invalid-data`). `models.ts` holds the types and enum lists. No screen uses the new repositories yet.

## Errors (`errors.ts`)

`DataError` has a `code` (`open`, `migration`, `integrity`, `invalid-input`, `invalid-data`, `not-found`, `unique`, `foreign-key`, `constraint`, `query`), a developer `message` without record contents, and a short safe `userMessage`. Rule violations are recognized from SQLite's message text; this was tested against Node's SQLite engine, not yet on the phone. Nothing is logged.

## Integrity checks

At every start, after migrations: `PRAGMA quick_check` and `PRAGMA foreign_key_check`. If either fails the app shows the storage-problem screen and changes nothing. There is no automatic repair; a damaged file would have to be restored from a copy or cleared with the app storage (which deletes local data).

## How to verify

- Phone: Dashboard, "Open profile": the "Local database" row should read "Schema version 4, foreign keys on". The app also starts and unlocks normally.
- Computer: `npm run test:db` (Node 22.13 or newer; esbuild is a dev dependency installed by `npm ci`). It runs the schema, constraint, repository, transaction, restart, upgrade and rollback tests against a real SQLite engine with a stand-in for `expo-sqlite`. `npm run typecheck:tests` type-checks the tests.

## Known limits

- Tests run on Node's SQLite, not on the phone's. Error-message wording and `PRAGMA` behavior on Android are expected to match but are unverified. The test runner passed on Linux; its first Windows run failed (see the development log) and it was rewritten, so it needs a Windows re-run.
- `local_profile` stays as an unused legacy table for now.
- No victim, incident, inventory or sync screens exist; those and any sync columns (such as a version or deleted flag) belong to later phases.

## Phase 05 additions (no schema change)

The schema stayed at version 2; no migration was needed. The Victims screens use the existing `victims_casualties` table. Column names versus the screens: `label` is the display name or temporary label (required by the form, optional in the table), `age_years` is the age.

New in `victimRepository`:
- `listVictims({ search, triagePriority, incidentId, orderBy, limit })`: `search` is a partial, case-insensitive (ASCII letters) match on `label`; spaces at both ends are ignored; `%` and `_` match themselves (the LIKE pattern is escaped); the value is always a bound parameter. `orderBy: "priority"` sorts IMMEDIATE, URGENT, DELAYED, DECEASED, then most recently updated first; the default stays newest created first.
- `countVictimsByPriority()`: one `GROUP BY` query that returns the total and one count per priority.
Records with no label are listed but never matched by a text search.

## Phase 06 additions (no schema change)

The schema stayed at version 2; no migration was needed. The Incidents screens use `emergency_incidents` and the existing optional `victims_casualties.incident_id` link.

**Status values.** The Phase 06 brief suggested ACTIVE, ON_HOLD and CLOSED. The documented workflow since Phase 04 is OPEN, IN_PROGRESS and CLOSED (a CHECK rule in the table), so it was kept: OPEN = reported and active, IN_PROGRESS = response under way, CLOSED = finished. There is no ON_HOLD. Changing the CHECK rule would mean rebuilding the table that the victims table points to, which was judged riskier than useful.

New in `incidentRepository`:
- `listIncidents({ search, status, orderBy, limit })` now returns each incident with `victimCount` (a subquery on `victims_casualties`). `search` matches the title or the description (partial, case-insensitive for ASCII letters, spaces at the ends ignored, `%` and `_` match themselves, always a bound parameter). `orderBy: "active-first"` puts OPEN and IN_PROGRESS before CLOSED, then most recently updated first; the default is still newest created first.
- `countIncidentsByStatus()`: total plus one count per status (`GROUP BY`).
- `updateIncident` (existing) sets `closed_at` when the status becomes CLOSED and clears it on reopening; the table enforces that `closed_at` is set exactly when the status is CLOSED.

New in `victimRepository`:
- `setVictimIncident(victimId, incidentId | null)`: links a victim to an incident, or unlinks it with `null`, in one transaction. It checks that the victim and the incident exist (otherwise `not-found`) and changes only `incident_id` and `updated_at`.
- `listVictims({ unlinked: true })` returns only victims with no incident; `listVictims({ incidentId })` returns the linked ones.

New `rescuerRepository.getRescuer(id)`: used to show who reported an incident.

Relationship rules: a victim may have no incident; linking never creates incidents; closing or unlinking never deletes victims; deleting an incident that still has victims is refused by the foreign key (`ON DELETE RESTRICT`). A victim can be linked to a closed incident (for record keeping).

## Phase 08 additions (migration 3, new tables only)

Version 2 to 3 adds four tables and two indexes. No existing table, column or row is changed.

- `sync_device`: one row (`slot = 1`), this phone's own sync id (UUID), created on first use.
- `sync_baseline`: `(peer_device_id, record_type, record_id)` primary key, `content_hash` (64 hex), `synced_at`. The version both phones agreed on at the last successful sync.
- `sync_conflicts`: an incoming version that was not applied (`incoming_json`, `incoming_hash`, `local_hash`, `reason`, `status` OPEN or RESOLVED). Unique per peer, record and incoming hash, so a repeat sync does not store it twice.
- `sync_history`: one row per run on the receiving phone, `status` SYNCING, SYNCED or SYNC_FAILED, `error_code`, counts (inserted, updated, unchanged, kept_local, conflict, failed). A run found SYNCING at the next start is set to SYNC_FAILED (`interrupted`).

`record_type` is RESCUER, INCIDENT, VICTIM or SUPPLY. These tables have no foreign keys to the record tables on purpose: a baseline or conflict must survive whatever happens to a record. Records are written by `src/data/syncRepository.ts` in one transaction with a `foreign_key_check` before the commit; before it the importer makes a copy of the database with SQLite's backup function (`cadem-before-sync.db`, replaced at each sync).

## Migration 4: Missing triage and victim area

SQLite cannot change a CHECK rule in place, so migration 4 rebuilds `victims_casualties` inside one transaction: a new table with the new rules is created, every record is copied, the old table is dropped, the new one is renamed, and the two indexes are recreated. No other table points at `victims_casualties`, so nothing else is touched.

- `triage_priority` may now also be `MISSING` (the person has not been found).
- New CHECK: a MISSING record is never `IN_CARE` or `TRANSFERRED` (the DECEASED / IN_CARE rule stays).
- New nullable column `area` (optional text, 1 to 80 characters after trimming; where the person was found or last seen). Existing victims get NULL.
- Checked by tests: a version 3 database with victims of every triage priority and an incident link is upgraded; every victim and link is unchanged, `area` is NULL, both indexes exist, no temporary table is left, the foreign key check is clean, and the new rules work.

## Version 5: audit_events (Phase 10)

New table only; no existing table changed. Columns: `id` TEXT PK, `entity_type` (VICTIM|INCIDENT|SUPPLY), `entity_id`, `action` (CREATED, UPDATED, TRIAGE_CHANGED, STATUS_CHANGED, INCIDENT_LINK_CHANGED, QUANTITY_CHANGED), `changes_json` (1 to 2000 characters), `actor_id` (nullable), `device_id`, `origin` (LOCAL|IMPORTED), `created_at` (UTC ISO). No foreign keys on purpose: the history must outlive records. Indexes: `idx_audit_created`, `idx_audit_entity`. Triggers `audit_events_no_update` and `audit_events_no_delete` abort UPDATE and DELETE. Details: `docs/SECURITY_NOTES.md`.

## Version 6: alert_states (Phase 13)

New table only; no existing table changed. One row per EPISODE of an alert condition: `id`, `alert_key` (for example `VICTIM:<id>`, `SUPPLY:<id>:LOW`, `SYNC_RUN:<id>`), `alert_type`, `entity_type`, `entity_id`, `state` (ACTIVE, ACKNOWLEDGED, DISMISSED, RESOLVED), `detail` (non-personal, max 200), `created_at`, `acknowledged_at`, `dismissed_at`, `resolved_at`, `notified_at`. CHECK: `(state = 'RESOLVED') = (resolved_at IS NOT NULL)`. Unique partial index `uq_alert_open` on `alert_key` WHERE state <> 'RESOLVED' (one open episode per condition), index `idx_alert_state`. No foreign keys on purpose (history outlives records). Device-local, not synchronized. Details: `docs/ALERTS_REPORTS.md`.

## Version 7: cloud_link (Phase 15)

New table only. `cloud_link` holds at most one row (`slot = 1`): `user_id`, `workspace_id` (the cloud's ids, no foreign keys), `records_cursor`, `audit_cursor`, `audit_uploaded_rowid`, `linked_at`, `last_synced_at`, `last_error`. The cloud peer uses the existing `sync_baseline` and `sync_conflicts` tables with `peer_device_id = 'cloud:<workspace id>'`. The cloud's own tables are in `supabase/migrations` and described in `docs/CLOUD_SYNC.md`.

## Version 8: sort indexes (no data change)

Indexes only: `idx_victims_created (created_at DESC, id)`, `idx_victims_updated (updated_at DESC, id)`, `idx_incidents_updated (updated_at DESC, id)`, `idx_supplies_updated (updated_at DESC, id)`, `idx_sync_history_finished (status, finished_at)`. No table, column, row or rule changed. At every start the app also runs `PRAGMA analysis_limit = 400; PRAGMA optimize = 0x10002;` (non-fatal), which keeps SQLite's own statistics table (`sqlite_stat1`) up to date; records are never touched.

Consequences of the version change (chosen by the user): a backup file made at version 7 can no longer be restored (restore accepts the same version only), and QR sync needs both phones on version 8.
