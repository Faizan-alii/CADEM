# Phase Checklist

## Phase 00 — Environment audit: complete (report approved)

## Phase 01 — Project foundation

- [x] Expo SDK 57 + TypeScript project generated (sandbox)
- [x] Type check passes (sandbox, `tsc` exit 0)
- [x] Placeholder CADEM screen written
- [x] Docs created
- [x] Project placed at `E:\Projects\CADEM` and opened in VS Code (developer-reported)
- [x] Dependencies installed on the developer PC (after a clean `npm ci`)
- [x] `npx expo start` runs without blocking errors (developer-reported)
- [x] App opens on the Android phone via Expo Go (developer-reported)
- [x] Placeholder screen works on the phone (developer-reported, no screenshot)
- [ ] Git repository initialised, status reviewed, first commit approved by the developer


## Phase 02 — Design system, shell and navigation

Verified in the sandbox (see `docs/DEVELOPMENT_LOG.md`):
- [x] Design tokens centralized in `src/constants/theme.ts`
- [x] Reusable components created, only those the screens use
- [x] Dashboard and four placeholder screens exist and render
- [x] Bottom navigation opens each screen and shows the selected state (web test)
- [x] TypeScript check passes; Android bundle builds
- [x] Documentation updated; no dependencies added
- [x] No invented statistics or fake records

Checked on the developer side:
- [x] Phase 02 app runs on the physical phone (Expo Go). Developer screenshot of the Dashboard shows content clear of the status bar and the gesture bar, and the bottom nav fully visible. The other four screens were reported OK by the developer; no screenshots.
- [x] "Dashboard" nav label is fully visible on the developer phone (seen in the screenshot)
- Git: the developer uploads each finished phase to GitHub himself (not tracked here)

Not applicable: lint (no ESLint config in the project).

## Phase 03 — Rescuer profile, PIN, offline access

Verified in the sandbox (see `docs/DEVELOPMENT_LOG.md`):
- [x] First-run setup appears when no profile exists
- [x] Empty or invalid names and PINs rejected; mismatch rejected; nothing saved on invalid input
- [x] Profile and PIN verifier persisted; survive a restart (SQLite engine test, browser reload)
- [x] PIN not stored in plain text, not in logs, URLs or navigation parameters
- [x] Wrong PIN does not unlock; throttling persists across restart
- [x] Change PIN needs the current PIN; failed change keeps the old verifier
- [x] Locked users cannot reach protected screens (deep links and back button tested in the browser)
- [x] Profile edit validates and persists; id and created time stable; updated time moves
- [x] Manual lock and background lock work (browser)
- [x] Phase 02 navigation works after unlocking
- [x] TypeScript passes; Android bundle builds; no dependency beyond the four approved

Phone testing (developer-reported): the developer tested Phase 03 on the phone, reported that everything works (after the unlock speed fix) and approved Phase 03. The individual items (airplane mode, background lock, keyboard, exact unlock time) were not reported one by one.

Not applicable: lint (no ESLint config).

## Phase 04 — SQLite database foundation

Verified in the sandbox (see `docs/DEVELOPMENT_LOG.md`):
- [x] Fresh database initializes; schema version 2 recorded; all tables and indexes exist; foreign keys active
- [x] Initialization is repeatable and never erases records (same process and new process)
- [x] Primary keys, duplicate ids, required values, enums, ranges, closed_at rule and DECEASED rule enforced
- [x] Negative quantities and negative minimum stock rejected; supply name plus unit unique
- [x] Foreign keys enforced; optional incident for a victim allowed; deletes restricted, no cascade
- [x] Repositories create, read, list, update and delete test records; invalid input fails safely with clear errors
- [x] Transactions roll back completely; second device profile leaves nothing behind
- [x] Migration 1 to 2 keeps the Phase 03 profile (same id and timestamps); empty database upgrades; failing migration rolls back and is reported
- [x] Phase 03 PIN, lock and profile rules still pass (13 tests, plus integration on the new database); Phase 02/03 browser UI test 45 of 45
- [x] The PIN and verifier never reach the database
- [x] Data layer has no network code; TypeScript passes for the app and for the tests; Android bundle builds
- [x] No new runtime dependency (one dev dependency, esbuild, for the test runner)

Still to do on the developer side (phone):
- [x] First start after the update: profile still there, no need to set up again (developer-reported OK)
- [x] Profile screen shows "Schema version 2, foreign keys on" (developer-reported OK)
- [x] Restart the app: still the same (developer-reported OK)
- [x] Run `npm run test:db` on the PC again (the first Windows run failed through `npx`; the runner was rewritten) (ran on the Windows dev PC in Phase 07 session: all steps pass)
- [ ] Upload the finished phase to GitHub

Not applicable: lint (no ESLint config). Not built on purpose: victim, incident, inventory and sync screens.

## Phase 05 — Victim management and rapid triage

Verified in the sandbox (see `docs/DEVELOPMENT_LOG.md`):
- [x] Victims screen opens through the existing navigation; the Victims tab stays selected inside it
- [x] Empty state, loading and error states exist; the empty state appears with no records
- [x] A valid victim can be registered; the list and the details show it
- [x] Empty name, invalid age and a missing triage priority are rejected, typed values are kept
- [x] Triage priority is never pre-selected or chosen by the app; triage and record status are separate
- [x] Editing keeps the ID and creation time; the update time changes (Node tests)
- [x] Priority filters, search (partial text, spaces ignored), and both together return the right records
- [x] Counts come from the database and follow changes
- [x] Records survive a restart (new process in the Node tests, reload in the browser) and everything worked with the browser offline
- [x] No delete function in the app; no victim text in logs
- [x] Locked app shows no victim data; Phase 02/03/04 behavior still passes (tests and browser regression)
- [x] TypeScript passes (app and tests); Android bundle builds; no new dependency

Phone testing (developer-reported): the developer ran the Phase 05 phone tests, reported that they all passed, and approved Phase 05. The individual items were not reported one by one. (On the way he had to delete the old `victims.tsx` and reload Expo Go, see the development log.) The Phase 04 phone check (profile kept, "Schema version 2, foreign keys on") and `npm run test:db` on Windows were never reported and stay open.

Not applicable: lint (no ESLint config). Not built on purpose: delete or archive, incident picker, GPS, QR, sync.

## Phase 06 — Incident management

Verified in the sandbox (see `docs/DEVELOPMENT_LOG.md`):
- [x] Incidents screen opens through the existing navigation; the Incidents tab stays selected inside it
- [x] Empty, loading, no-match and error states exist; the empty state appears with no incidents
- [x] A valid incident can be created (starts OPEN, reporter from the local profile); a blank or whitespace title is rejected
- [x] The list and the details show the saved values; edit changes the same record (no copy), the ID, creation time and status stay, the update time moves (Node tests)
- [x] Status changes work and persist; closing sets a closed time, reopening clears it; closing never deletes or changes victims
- [x] Search (title and description, partial, spaces ignored), status filters, and both together; counts come from the database
- [x] Victims can be linked and unlinked; invalid references are rejected; a victim can stay unassigned; unlink and link need a confirmation
- [x] Linked victims are shown on the incident, the linked count shows on the card, the victim details show the incident
- [x] Everything persists across a restart (new process in the Node tests, reload in the browser) and works with the browser offline
- [x] Locked app shows no incident data; Phase 02 to 05 behavior still passes (tests and browser)
- [x] TypeScript passes (app and tests); Android bundle builds; no new dependency; no schema change

Still to do on the developer side (phone):
- [x] **Delete the old `src\app\incidents.tsx`**, restart with `npx expo start -c`, reload Expo Go (developer-reported OK)
- [x] Run the Incident steps in the README on the phone, including airplane mode and a full app restart (developer-reported OK)
- [x] Check the forms with the Android keyboard open (the description field especially) and that nothing is hidden behind the bottom bar (developer-reported OK)
- [x] Check the Android back button on every Incidents screen (developer-reported OK)
- [x] Phase 04 phone check and `npm run test:db` on Windows (still open from before) (both reported OK)
- [ ] Upload the finished phase to GitHub

Not applicable: lint (no ESLint config). Not built on purpose: incident delete, ON_HOLD status, GPS or location, QR, sync.

## Phase 06 follow-up — Incident choice on Add victim

Verified on the PC (see `docs/DEVELOPMENT_LOG.md`):
- [x] Victim without incident saves `NULL`; with an incident saves its id; it shows under that incident (Node tests)
- [x] Stale, empty or deleted incident id rejected, nothing saved (Node tests)
- [x] TypeScript (app and tests) and `npm run test:db` pass; no schema change, no new dependency

Still to do on the developer side (phone):
- [ ] Add a victim with no incident, then with one; check it under that incident; try Clear incident
- [ ] With no incidents at all, the form shows "No incidents available" and still saves
- [ ] Check the selector with the Android keyboard and back button

## Phase 07 — Emergency inventory

Verified on the PC (see `docs/DEVELOPMENT_LOG.md`):
- [x] Supplies load from SQLite; an empty database gives an empty list
- [x] A valid supply can be created; blank name or unit, empty, negative, decimal, non-numeric and too large numbers are rejected; nothing becomes 0 silently
- [x] Details read back the saved values; a missing id gives null / "not found"
- [x] Edit changes the same record (same ID, no copy, update time moves); invalid edit changes nothing
- [x] Low stock when quantity <= minimum, not low above it (list and details use the same function)
- [x] Search by name (partial, case-insensitive, trimmed, `%` and `_` literal); no-match state exists
- [x] Duplicate name + unit is refused, not merged
- [x] Records survive a restart (new process)
- [x] Victim and incident tests still pass; TypeScript (app and tests) passes; no schema change, no new dependency

Still to do on the developer side (phone):
- [x] **Delete the old `src\app\inventory.tsx`** if it is still there, then `npx expo start -c` and reload Expo Go (developer-reported OK)
- [x] Run the Inventory steps in the README (add, invalid input, duplicate, edit, low stock, search, airplane mode, restart) (developer-reported OK)
- [x] Check the forms with the Android keyboard and the Android back button on every Inventory screen (developer-reported OK)
- [x] Phase 06 and Phase 04 phone checks (still open from before) (developer-reported OK)
- [ ] Upload the finished phase to GitHub

Not applicable: lint (no ESLint config). Not built on purpose: delete, restocking, sync, QR.

## Phase 08 — QR-assisted device-to-device sync (INCOMPLETE)

Verified on the PC (see `docs/DEVELOPMENT_LOG.md`):
- [x] Migration 3 adds only new tables; existing migrations and records unchanged; version tests updated
- [x] New records inserted; identical skipped; sender-only change updated; receiver-only change kept; both changed = conflict; never-synced difference = conflict
- [x] Records only on the receiver are kept; absence from a snapshot never deletes
- [x] Repeating a sync adds no duplicates; orphans and possible duplicate supplies are refused or flagged
- [x] Manifest and batch integrity (SHA-256) detect damage; damaged batches are retried; invalid records are reported
- [x] Failed safety copy or failed write changes nothing and is marked SYNC_FAILED; a stale SYNCING run becomes SYNC_FAILED
- [x] Encryption refuses wrong key, replay, wrong direction and tampering; QR carries no records, expires, local addresses only
- [x] Sessions over the in-memory wire: approval, stranger dropped, one-time secret, expiry, cancel from both sides, wrong sender, wrong database version
- [x] `tsc`, `npm run test:db` and an Android bundle build pass

NOT done:
- [x] Transport code written and tested on real TCP sockets on one computer (framing, big frames, stranger, expiry, no Wi-Fi). Packages added: `expo-dev-client`, `expo-network`, `react-native-tcp-socket`; `eas.json` and `android.package` added
- [ ] (EAS build queued, waiting) **Development build made with EAS and installed on both phones; `react-native-tcp-socket` actually works there** (unverified with React Native 0.86)
- [ ] Two-phone test (steps in `docs/SYNC.md`): transfer of several records, update, insert, repeat without duplicates, conflict, cancel, expiry, Wi-Fi off
- [ ] Camera permission and QR scan on a phone; Send, Receive and Sync Center screens on a phone; Android back button
- [ ] Security review of the transport and channel
- [x] Profile screen shows "Schema version 3" (developer-reported OK)

Not built on purpose: bidirectional sync, mesh, Bluetooth, Wi-Fi Direct, cloud sync, conflict resolution screen, deletion sync, automatic victim merging.

## Phase 08 fix — two-way synchronization (INCOMPLETE until the two-phone test passes)

Verified on the PC between two separate test databases (see `docs/DEVELOPMENT_LOG.md`):
- [x] Root cause reproduced and fixed (the sender had no baseline; base hints added)
- [x] V-101: created on A, synced to B (same UUID), B changes Red to Yellow, synced back: A updates the existing record (no new victim, no conflict), shows Yellow; incident link, label, age, notes, creator intact
- [x] The opposite direction: a change on A reaches B and B's earlier change stays
- [x] Repeat sync: everything unchanged, nothing duplicated or touched
- [x] Records only on one phone are kept (and exchanged); nothing deleted because it was absent from a transfer
- [x] Changed on both phones: conflict on both, each keeps its own version, other version stored once, shown side by side; Keep mine / Use theirs both work and leave no new conflict
- [x] Damaged, cancelled, interrupted and failed-backup sessions change nothing and never show as synced
- [x] Works over real TCP sockets on one computer
- [x] `tsc`, `npm run test:db` (18 + 3 + 13 sync steps), Android bundle; 9 of 9 mutations caught

Still to do on the phones (steps in `docs/SYNC.md`):
- [ ] Two-phone test with the development build, including the V-101 scenario on real phones
- [ ] The new Start sync / Join sync screens and the conflict review screen on a phone
- [ ] Delete `src\app\sync\send.tsx` and `receive.tsx` if they are still there (the routes are now `host` and `join`)

## Missing triage and victim area

Verified on the PC (see `docs/DEVELOPMENT_LOG.md`):
- [x] MISSING is a triage option (text + light blue); counts, filter, order; never In care or Transferred (form, repository, database, sync)
- [x] Optional Area on victims (trimmed, max 80, empty stored as nothing), in forms, list, details, sync
- [x] Migration 4 keeps every victim and incident link; tests on a version 3 database
- [x] Old victims keep their sync hash; MISSING and area travel between two databases
- [x] `tsc`, `npm run test:db`, Android bundle

Still to do on the phone:
- [ ] Open the app after the update: the Profile screen says "Schema version 4" and the existing victims, incidents and supplies are still there
- [ ] Add a victim with triage Missing and an Area; try Missing with In care (must be refused); see it in the list (filter Missing, count) and the details; edit the area; change a Missing victim to Urgent
- [ ] Update CADEM on BOTH phones before the next sync (version 3 and 4 phones refuse to sync)

## Phase 09 — Emergency Operations Dashboard

Verified on the PC (see `docs/DASHBOARD.md`):
- [x] Victim, incident and inventory figures come from SQLite aggregates; triage categories, incident statuses and the low-stock rule are the existing ones; empty database; no double counting
- [x] Recent activity sorted by saved timestamps, limited to 3, no victim names, invalid timestamps left out
- [x] Sync card only claims a recorded successful run; failed, running, stale and conflicts handled; pending changes not tracked and not shown
- [x] The overview follows local changes and a completed sync import; one unreadable section does not break the others
- [x] Links lead to existing screens; list screens read the filter parameters; no network code and no polling
- [x] `tsc`, `npm run test:db` (dashboard 10 steps), Android bundle; 10 of 10 mutations caught

Still to do on the phone:
- [ ] Open the Dashboard tab: sections look right, nothing is cut off, tiles are easy to press
- [ ] Add a victim (Urgent) and a supply (quantity 0), go back to the Dashboard: Urgent and Out of stock went up
- [ ] Tap Urgent: the Victims list opens filtered. Tap an incident status tile: the Incidents list opens filtered. Tap a recent entry: its details open. Use the Android back button
- [ ] Airplane mode: the dashboard still loads
- [ ] Sync card after a real two-phone sync (Phase 08 test) shows the last successful sync time

## Phase 10 — Security, offline authentication and audit trail

Verified on the PC:
- [x] Existing PIN lock reused; credentials are not stored in plain text (existing auth tests); no PIN or credential in audit events
- [x] Auto-lock timing, damaged setting falls back to the strictest, clock going backwards locks
- [x] Audit events for victim, incident and supply create, update, triage, status, link and quantity changes, with old and new values where allowed
- [x] A failed change (or a failed audit write) leaves neither the change nor an event; no-op updates write nothing
- [x] Append-only triggers; history survives a restart in a new process; migration keeps records and adds an empty table
- [x] Imported events keep their identity and are not duplicated (function only, not connected to sync)
- [x] `tsc`, `npm run test:db`, Android bundle; 11 of 11 mutations caught

Still to do on the phone:
- [ ] Dashboard > Security and audit history opens the Security screen; Profile > Open Security works
- [ ] Change PIN works from Security (a wrong current PIN is refused)
- [ ] Auto-lock: Immediately locks at once; After 1 minute does not lock after 10 seconds away but locks after 1 minute; a longer choice asks for confirmation
- [ ] Change a victim's triage, then open Audit history: the event shows Urgent to Immediate, This device, your name and the time
- [ ] Change a supply quantity and an incident status: events appear
- [ ] After a real sync (Phase 08 test) the history shows "Synchronization completed"
- [ ] Both phones need this code (schema 5) before the two-phone sync test

## Phase 13 — Emergency alerts and operational reports

Verified on the PC (see `docs/ALERTS_REPORTS.md`):
- [x] High-priority victims (Immediate, Urgent) raise alerts; other triage does not; no names in alerts
- [x] Low and out of stock follow the existing rule; a supply above its minimum raises nothing
- [x] Failed, unfinished and conflict alerts; a successful or running sync raises nothing; a later success resolves the failures
- [x] Reopening / refreshing many times, even at the same moment, makes no duplicate alert; a returning condition starts a new alert; history is kept
- [x] Acknowledge and dismiss change only the alert (victim and supply unchanged)
- [x] Notification text has only counts; each alert is announced once
- [x] Reports: empty database, correct counts, date ranges (end day included, invalid dates refused), no personal text, large data cap
- [x] CSV: quoting, line breaks, unicode, formula-injection protection, database unchanged
- [x] PDF source (HTML): escaping, title, dates, counts, row limit, landscape for wide tables
- [x] `tsc`, `npm run test:db`, Android bundle; 17 of 17 mutations caught

Still to do on the phone (needs a build that contains expo-print, expo-sharing and expo-notifications):
- [ ] Dashboard > Alerts opens; add an Urgent victim, reopen: one alert; Acknowledge and Dismiss work and the victim is unchanged
- [ ] Add a supply with quantity below its minimum and one with 0: low and out-of-stock alerts; refill: they move to History
- [ ] Turn on notifications: the explanation appears, then Android asks; deny once and check it does not ask again
- [ ] With notifications on, add a new Immediate victim and go to the Dashboard: ONE short notification without names; tap it: the Alerts screen opens
- [ ] Reports: choose each report, Preview, then Export CSV and share it (open in a spreadsheet); Export PDF and open it
- [ ] Check the PDF: title, dates, counts, table not cut off, several pages for a long report

## Phase 14 — HCI review, navigation and Backup & Restore

Verified on the PC (see `docs/HCI_BACKUP.md`):
- [x] Backup file: encryption round trip, wrong password, changed or cut file, bad header, unsupported version, malformed payload all refused
- [x] Backup contains only the listed tables; no PIN, device identity, sync links or QR secrets
- [x] Restore replaces the records, keeps the owner and the device identity, clears sync agreements, keeps the audit history append-only
- [x] Failed restore (bad value, missing parent, unknown field, failed safety copy) leaves the data identical
- [x] Foreign keys and quick_check pass after restore; 3,000-victim backup works
- [x] `tsc`, `npm run test:db`, Android bundle

Still to do on the phone:
- [ ] Bottom bar: the five items are easy to tap, labels clear of the Android system buttons (3-button and gesture navigation), selected item obvious
- [ ] With a large Android font size the labels are not cut off
- [ ] Security > Backup & Restore opens; create a backup with a password; the share sheet opens and the file can be saved
- [ ] Restore: choose the file, wrong password is refused, right password shows the counts, confirm, records are back
- [ ] Time to create a backup on the phone (10,000 password rounds) is acceptable

## Phase 15 — Supabase cloud and cloud synchronization

Verified on the PC (see `docs/CLOUD_SYNC.md`):
- [x] Cloud SQL applies on a real PostgreSQL (PGlite); row security forced on every table; anonymous and other accounts denied; direct writes denied
- [x] Push is idempotent; a stale version is a conflict and overwrites nothing; parents must exist; pull pages never skip
- [x] Two phone databases: upload, download with relationships, audit once, local-only and cloud-only changes, concurrent triage conflict kept on both sides, both resolution choices
- [x] Lost connection (upload, download, lost answer) leaves changes pending and a retry sends them once
- [x] Wi-Fi-only rule: Wi-Fi without internet and mobile data do not sync when Wi-Fi only is on
- [x] A secret / service-role key in the build is refused
- [x] Session storage splits a large session and never reads half of one
- [x] `tsc`, `npm run test:db`, Android bundle

Still to do (needs the user and a Supabase project; nothing below has been run):
- [ ] Create the project, fill `.env`, apply the 3 migration files (`--dry-run` first)
- [ ] Sign up and sign in on a phone; kill and reopen the app: still signed in; sign out: records still there
- [ ] Link this phone: the preview shows the real counts; confirm; Pending Changes becomes 0 and the records appear in the cloud
- [ ] Second phone, same account: records arrive
- [ ] Edit on one phone offline, go online: the other phone updates; edit the same victim's triage on both: a conflict appears in Sync Center
- [ ] Wi-Fi only on: turn off Wi-Fi (mobile data on) and a Wi-Fi hotspot with no internet: nothing syncs, status says waiting
- [ ] A new development build is NOT needed for this phase (no new native module), but check Expo Go loads the Supabase client without errors

## Cloud Sync location and tablet layout (to check on devices)

- [ ] Sync tab shows a Cloud Sync section with a status line; "Open Cloud Sync" opens the cloud screen; "Back to Sync Center" returns
- [ ] Security no longer lists Cloud Sync
- [ ] Phone portrait: every screen looks as before (one column, same sizes)
- [ ] Tablet or wide window: content is a centered column, victims / incidents / supplies lists show two columns, navigation items are centered and still large
- [ ] Phone landscape: nothing is cut off; lists readable; navigation items still reachable

## Migration 8 (indexes) — to check on the phone

- [ ] App starts normally after the update; Security / status shows schema version 8
- [ ] Victims, Incidents, Inventory lists and Dashboard Recent Activity show the same records in the same order as before
- [ ] Make a NEW backup after the update (old version-7 backup files cannot be restored any more)
