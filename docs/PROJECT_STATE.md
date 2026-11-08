# CADEM Project State

Short continuity summary. It does not replace reading the real source files. Before a phase, open the files that will change, plus `package.json` and `app.json`.

Last updated: Phase 08 in progress (two-way sync built and PC-tested; not yet tested on two phones). Phase 09 not started.

## Status

| Phase | Result |
|---|---|
| 00 Environment audit | Complete |
| 01 Project foundation | Complete |
| 02 Design system, shell, navigation | Complete |
| 03 Rescuer profile, PIN, offline access | Complete (approved after phone testing) |
| 04 SQLite database foundation | Complete (phone check reported OK) |
| 05 Victim management and rapid triage | Complete (developer reported all phone tests passed and approved it) |
| 06 Incident management | Complete (phone checks reported OK) |
| 07 Emergency inventory | Complete (phone checks reported OK) |
| 08 QR-assisted device-to-device sync | INCOMPLETE: engine, protocol, encryption, migration 3, screens and TCP transport code built and PC-tested (also over real sockets on one computer). The development build, running on phones and the two-phone test are NOT done. Schema version 3 was seen on the phone |
| 09 | Not started |

## Stack and environment

- Expo SDK 57 (expo ~57.0.27), React Native 0.86.3, React 19.2.3, expo-router ~57.0.25, TypeScript, npm. `reactCompiler` and `typedRoutes` on.
- Dev PC: Windows, Node 22.x, VS Code. Test device: Android 11 phone with Expo Go (SDK 57). Path `E:\Projects\CADEM`.
- Plain `npm install` once damaged `node_modules` on this PC. Always `npm ci`, then `npx expo start -c`, then reload Expo Go on the phone (the phone keeps old code otherwise). Never `npm audit fix --force`.
- Extracting a ZIP over the project never deletes old files. Files removed in a phase must be deleted by hand: Phase 05 removed `src/app/victims.tsx`; **Phase 06 removes `src/app/incidents.tsx`**. A leftover file next to a same-named folder wins the route and hides the new screens.

## Entry points and config

- `package.json` main `expo-router/entry`; routes in `src/app/`. `app.json` (scheme `cadem`, plugins `expo-sqlite`, `expo-secure-store`). `tsconfig.json` (alias `@/*` = `./src/*`, excludes `tests`); `tests/tsconfig.json` for the tests.
- `src/app/_layout.tsx`: `AuthProvider` plus `AccessGate` (loading, storage error, recovery, setup, lock, or the app shell with headless tabs). Protected screens are never mounted while locked. Tab triggers must stay directly inside `TabList`.
- `src/constants/policy.ts`: PIN rules, PBKDF2 iterations (1,500), throttle schedule, background-lock flag.
- npm scripts: `test:db` (all Node tests), `typecheck:tests`.

## Structure

```
src/app/         _layout.tsx (gate + shell), index.tsx (Dashboard), profile.tsx (hidden tab),
                 victims/ and incidents/ (each: _layout stack, index list, new, [id]/index details, [id]/edit;
                 incidents also [id]/link), inventory/ (same four screens), sync/ (index, host, join)
src/auth/        authService.ts, AuthProvider.tsx, validation.ts, lockout.ts, types.ts
src/security/    pinHash.ts, pinStore.ts
src/data/        database.ts, schema.ts (MIGRATIONS), models.ts, errors.ts, ids.ts, validation.ts (incl. likePattern),
                 profileRepository, incidentRepository, victimRepository, inventoryRepository, rescuerRepository, types.ts
src/victims/     victimForm.ts, format.ts      src/incidents/  incidentForm.ts      src/inventory/  supplyForm.ts      src/sync/  records, transfer, plan, importer, secureChannel, session, transport, qr
src/components/  Screen, ScreenHeading, SectionHeading, StatusIndicator, EmptyState, ModuleCard, ModulePlaceholder,
                 NavItem, Button, TextField, PinField, ChoiceGroup, FieldError, profile/*,
                 victims/{TriageBadge,VictimCard,VictimForm}, incidents/{IncidentStatusBadge,IncidentCard,IncidentForm,LinkedVictimRow}
src/screens/     SetupScreen, LockScreen, StatusScreen
src/constants/   theme.ts (tokens incl. triageColors, incidentStatusColors), policy.ts
tests/           run.mjs, database/migration/auth/victims/incidents tests, fakes/
docs/            DATABASE_SCHEMA, SECURITY_NOTES, DESIGN_SYSTEM, ARCHITECTURE_DECISIONS, DEVELOPMENT_SETUP,
                 DEVELOPMENT_LOG, PHASE_CHECKLIST, PROJECT_STATE
```

## Implemented functionality

- Phase 02 to 05: Dashboard and bottom navigation; local profile with 6-digit PIN, lock and throttling; database schema version 2 with migrations and integrity checks; Victims module (list, search, triage filters with counts, add, details, edit, quick triage update).
- Phase 06: Incidents module. List (open and in-progress first, closed last) with search on title and description, status filter buttons with real counts, and a linked-victim count on each card; create (title required, description optional, starts OPEN, reporter = unlocked profile); details (description, reporter, created, updated, closed time, linked victims); edit (title and description only); explicit status change (Open, In progress, Closed; closing sets `closed_at`, reopening clears it); link and unlink victims with confirmation (the picker offers only unassigned victims). No delete.
- Phase 06 follow-up: the Add victim form has an optional Incident selector (existing incidents, status shown, Clear button, "No incidents available" message). It saves the existing `incident_id`; `createVictim` rejects an incident that does not exist. Edit victim is unchanged. Tested on the PC; the phone report for this small feature was not explicit, so its checklist items stay open.
- Phase 07: Inventory module. List (alphabetical, search by name, LOW STOCK / STOCK OK label, empty, no-match, loading and error states), add, details (quantity, unit, minimum, last updated, updated by), edit. Whole-number quantities. Low stock = quantity <= minimum stock (`isLowStock` in `models.ts`, used by list and details). Duplicate name + unit (case-insensitive) is refused by the existing unique index, with a message; nothing is merged. No delete. No schema change (the table has `updated_at` but no `created_at`, so no creation time is shown). Dashboard Inventory card says "Ready to use".
- Phase 08 (incomplete): two-way sync engine (protocol 2: both phones send and receive in one session, base hints, `docs/SYNC.md`); first it was one-way (hash baseline, add/update/keep/conflict, nothing deleted, safety copy, one transaction), versioned protocol, XChaCha20-Poly1305 channel, sessions, Start sync / Join sync screens and conflict review (Keep mine / Use theirs), migration 3 (`sync_device`, `sync_baseline`, `sync_conflicts`, `sync_history`). See `docs/SYNC.md`. Transport: TCP code in `src/sync/tcpTransport.ts` / `phoneTransport.ts`; it works only in a development build (`com.cadem.app`, `eas.json`), the screens say so in Expo Go. New dependencies: `@noble/ciphers`, `expo-camera`, `qrcode-generator`, `expo-dev-client`, `expo-network`, `react-native-tcp-socket`.
- Not done: running the transport on phones and the two-phone test; delete or archive for victims and incidents; ON_HOLD status.

## Data layer (`src/data/`)

- Schema unchanged since version 2. Incident statuses OPEN, IN_PROGRESS, CLOSED (kept instead of the brief's ACTIVE, ON_HOLD, CLOSED; reason in `docs/DATABASE_SCHEMA.md`).
- `incidentRepository`: `createIncident`, `getIncident`, `listIncidents({ search, status, orderBy, limit })` (returns `victimCount`), `countIncidentsByStatus`, `updateIncident`, `deleteIncident` (tests only).
- `victimRepository`: `createVictim`, `getVictim`, `listVictims({ search, triagePriority, incidentId, unlinked, orderBy, limit })`, `updateVictim`, `countVictimsByPriority`, `setVictimIncident(victimId, incidentId | null)`, `deleteVictim` (tests only). `rescuerRepository.getRescuer`.

## Dependencies

- Phase 01: Expo default-template packages. Phase 03: `expo-sqlite`, `expo-secure-store`, `expo-crypto`, `@noble/hashes`. Phase 04: dev dependency `esbuild`. Phases 05 and 06: none added; `package.json` and `package-lock.json` unchanged.

## Tests performed (Phase 06, sandbox only)

- `npm run test:db`: 51 steps passed; mutation check on the new code passed (4 of 4 breaks caught).
- `tsc` (app and tests) passes; Android bundle builds; browser end-to-end test 50 of 50 on the real data layer (sql.js stand-in, browser offline).
- Not tested: the real phone, Android keyboard and back button, Hermes date formatting. Lint not run (no ESLint config).

## Known issues and limits

- PBKDF2 1,500 iterations and a 6-digit PIN: casual-access barrier only (`docs/SECURITY_NOTES.md`).
- Lists load at most 100 records (a note shows when the limit is hit); no pagination. Search is case-insensitive for ASCII letters only.
- To move a victim to another incident, remove it from the first one, then link it again. A victim can be linked to a closed incident.
- Error classification from SQLite messages and the migration are unverified on Android. The developer reported the Phase 04, 06 and 07 phone checks OK, and `npm run test:db` passes on the Windows dev PC.
- Form text is lost if the app locks (background) while a form is open.
- `local_profile` is an unused legacy table. No sync columns yet. Git: the developer uploads each phase himself.

## Next phase scope

Finish Phase 08: build the development build with EAS, install it on both phones, test on two phones, then a security review. Phase 09 is not specified; do not start it.

## Working rules

- Read this file, the phase checklist and the last change summary first; open only the source files the task touches. Never edit from assumed contents.
- Schema changes: append to `MIGRATIONS`, never edit shipped entries; add a test in `tests/migration.test.ts`.
- Going back in a stack: `router.dismissTo`, not `navigate`/`push`. Screens that refresh after their own actions: a `reload` counter in a normal `useEffect`; focus events only bump the counter (a `useFocusEffect` that only lists `reload` as a dependency does not re-run because of the React Compiler).
- When a phase removes a file, say so in the report and the README.
- Deliver the full project as a zip without `node_modules`, `.expo`, `.git`, with the lockfile. Update this file every phase.

## Change after Phase 08: Missing triage and victim area

Triage priority has a fifth value, MISSING (person not found): shown with the word and a light blue marker, filterable and counted like the others, ordered after DELAYED and before DECEASED, and never together with In care or Transferred. Victims have an optional Area (where found or last seen). Migration 4 rebuilt the victims table (schema version 4). Shown in the Add and Edit forms, the list card and the details; synced. See `docs/DATABASE_SCHEMA.md`. Phone check still to do.

## Phase 09: Emergency Operations Dashboard (built, PC-tested)

The Dashboard tab (`src/app/index.tsx`) is the Emergency Overview: victims by triage, incidents by status, inventory low and out of stock, recent activity, sync status, all from SQLite, refreshed on focus. New: `src/data/dashboardRepository.ts`, `src/dashboard/{summary,links}.ts`, `src/components/dashboard/DashboardParts.tsx`; the Victims and Incidents lists accept `priority` / `status` and `at` route parameters for the filter. No schema change, no new package. See `docs/DASHBOARD.md`. Phone check pending. Phase 08 is still INCOMPLETE (two-phone test).

## Phase 10: Security, offline authentication, audit trail (built, PC-tested)

Schema version 5 (`audit_events`). Auto-lock setting (secure store), Security screen (`/security`), Audit history (`/security/audit`), audit events written transactionally by the victim, incident and inventory repositories. Audit events are NOT part of the sync protocol (limitation). Biometric unlock not built. See `docs/SECURITY_NOTES.md`. Phone check pending. Phase 08 still INCOMPLETE (two-phone test).

## Phase 13: Emergency Alerts and Operational Reports (built, PC-tested)

Schema version 6 (`alert_states`). New packages: expo-print, expo-sharing, expo-notifications (SDK-matched, no SDK upgrade). Alerts (high-priority victim, low / out of stock, sync failed / unfinished / conflict) with episode-based de-duplication, acknowledge / dismiss / resolved history, optional local Android notifications (only while the app is open). Reports (incident, victim and triage, inventory, synchronization, audit) with date ranges, preview, CSV and PDF export through the share sheet. See `docs/ALERTS_REPORTS.md`. NOT tested on a phone: screens, notifications, PDF creation and sharing. A new development build is needed for the dev build to contain the new native modules. Phase 08 still INCOMPLETE (two-phone test). Phases 11 and 12 as named in the brief do not exist as separate phases.

## Phase 14: HCI review, navigation and Backup & Restore (built, PC-tested)

No schema change (still version 6). New packages: expo-document-picker ~57.0.3 and @expo/vector-icons ^15.0.2 (approved). Bottom navigation now has icons, a 14 sp label and 72 dp items with extra bottom padding above the system area. Backup & Restore (Security > Backup & Restore): password-encrypted file (XChaCha20-Poly1305 + PBKDF2), integrity checks, full-replacement restore in one transaction with a safety copy and rollback. See `docs/HCI_BACKUP.md`. NOT tested on a phone: navigation comfort, safe-area values, picker, share sheet, speed. The HCI review was a source-code review, not a full audit of every screen.

## Phase 15: Supabase cloud and cloud synchronization (built, PC-tested; NOT used against a real Supabase project)

Schema version 7 (`cloud_link`). New packages: @supabase/supabase-js ^2.119.0 (runtime), @electric-sql/pglite (dev only, tests the cloud SQL on a real PostgreSQL). Cloud is one more peer of the existing sync (baseline hashes, plan, conflicts); no new outbox table. Cloud SQL (tables, row security, push/pull functions) is in `supabase/migrations` (3 files, not deployed anywhere). Screen: Sync tab > Cloud Sync (`/cloud`). Defaults: cloud sync off, Wi-Fi only on. Needs the user to create a Supabase project, fill `.env` (see `.env.example`) and apply the migrations. NOT done: remote setup, deployment, any phone or two-phone cloud test. See `docs/CLOUD_SYNC.md`. Phase 16 not started.

## Schema version 8 (indexes only)

Migration 8 adds five sort indexes, and the app runs `PRAGMA optimize` at start. No data or feature change. Version-7 backup files cannot be restored after this; QR sync needs both phones on version 8. See `docs/DATABASE_SCHEMA.md`.
