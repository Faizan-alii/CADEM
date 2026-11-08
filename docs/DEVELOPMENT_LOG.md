# Development Log

## Phase 01 — Project foundation

Project generated and prepared outside the developer PC (in an assistant sandbox), then delivered as a zip.

Verified in the sandbox (not on the developer PC):
- `npm install` completed and produced `package-lock.json`
- `npx tsc --noEmit` exited with code 0
- `expo-doctor`: 19 of 21 checks passed; the 2 failures were network checks that could not reach the Expo API from the sandbox

Files changed from the template:
- `src/app/_layout.tsx` — plain Stack, no header, light status bar, black background
- `src/app/index.tsx` — CADEM placeholder screen
- `src/constants/colors.ts` — brand colors (new)
- `package.json` — removed the `reset-project` script
- `README.md` — replaced with CADEM readme
- `docs/` — setup, log, checklist (new)

No dependencies were added beyond the template's own.

Not yet verified (pending on the developer PC): `npm install`, `npx expo start`, opening the app on the phone, Git baseline.

## Phase 01 — update from the developer
After `npm ci` and `npx expo start -c`, the developer reported the Phase 01 app working on the phone via Expo Go. (Reported by the developer; no screenshot was provided.)

## Phase 02 — Design system, app shell and navigation

Scope: design tokens, reusable components, bottom navigation, Dashboard, and four placeholder module screens. No data, database, QR, sync or auth.

Changes:
- New `src/constants/theme.ts` (replaces `colors.ts`), `src/components/` (8 components), `docs/DESIGN_SYSTEM.md`, `docs/ARCHITECTURE_DECISIONS.md`.
- `src/app/_layout.tsx` now builds the shell with headless tabs; new routes `victims`, `incidents`, `inventory`, `sync`; `index` is the Dashboard.
- No dependencies added or changed; `package.json` and `package-lock.json` are byte-identical to Phase 01.

Tests actually run (in an assistant sandbox, NOT on the developer PC or phone):
- `npm ci` from the lockfile on a clean extraction of the final ZIP: passed.
- `npx tsc --noEmit`: exit code 0.
- `npx expo export --platform android` (Metro bundle): succeeded.
- `npx expo export --platform web` (static render): all 5 routes rendered with the expected text and no invented statistics.
- Headless Chromium on the web build at 360 px wide: each nav item and each Dashboard card opened the right screen, the selected tab was correct, no horizontal overflow, no clipped labels. Tab size 64 x 72.
- Bugs found and fixed by these tests: cards lost their styling inside `Link asChild`; nav label was clipped and not centered.
- Known limit: at 320 px wide the "Dashboard" label is clipped in the web render. On Android `adjustsFontSizeToFit` should shrink it, but this is unverified.
- Lint: not run (the project has no ESLint configuration and adding it would add dependencies).
- Physical Android phone: tested afterwards by the developer (see below).

Phone test (developer, Expo Go on a physical Android phone):
- A screenshot of the Dashboard confirms the layout: text clear of the status bar, bottom navigation above the gesture bar, "Dashboard" label fully visible with the yellow selected state, module cards styled correctly.
- The developer reported the other four screens working; no screenshots were provided for them.
- Observations (not defects in the app code): a round gear button at the top right is Expo Go's own developer-menu button and is not in the CADEM source. A white strip under the nav bar is the Android system navigation area; its color was not investigated.
- Only one phone was tested, so other screen sizes remain untested.

## Phase 03 — Rescuer profile, local PIN, offline access

Scope: first-run setup, local profile (SQLite), PIN verifier (SecureStore, PBKDF2), lock screen with persistent throttling, manual and background lock, profile view/edit, change PIN. Not built: victims, incidents, inventory, QR, sync, backend, in-app reset.

Dependencies added (4): `expo-sqlite ~57.0.4`, `expo-secure-store ~57.0.4`, `expo-crypto ~57.0.3` (all bundled with Expo Go SDK 57, installed with `npx expo install`) and `@noble/hashes ^2.4.0` (pure JavaScript PBKDF2; `expo-crypto` has no password hashing). `app.json` gained the two config plugins.

Phase 04 work brought forward: only the database opener with migrations and the `local_profile` table.

Files created: `src/constants/policy.ts`; `src/data/` (`types`, `schema`, `database`, `profileRepository`); `src/auth/` (`types`, `validation`, `lockout`, `authService`, `AuthProvider`); `src/security/` (`pinHash`, `pinStore`); `src/components/` (`Button`, `TextField`, `PinField`, `profile/ProfileForm`, `profile/ChangePinForm`); `src/screens/` (`SetupScreen`, `LockScreen`, `StatusScreen`); `src/app/profile.tsx`; `docs/SECURITY_NOTES.md`.
Files modified: `src/app/_layout.tsx` (access gate), `src/app/index.tsx` (profile card), `src/components/Screen.tsx`, `package.json`, `package-lock.json`, `app.json`, README and docs.

Tests actually run (assistant sandbox only; NOT on the phone):
- `tsc --noEmit`: exit 0. Android bundle with the real native packages: built.
- Node logic tests, 12 of 12 passed: validation, lockout schedule, real PBKDF2 hasher (salts differ, no PIN in verifier, matches an independent derivation), setup (invalid input saves nothing, normalization, double submission creates one profile, partial failure leaves nothing), unlock (counting, 30 s delay, throttle blocks the right PIN, delay survives a restart, counter reset), attempt saved before verification, crash and storage failure fail closed, change PIN (needs current PIN, failed save keeps old verifier), profile edit (id and created time stable).
- Storage tests, 3 of 3 passed, plus a two-process restart test: real `pinStore` parsing against a fake SecureStore (malformed data rejected, unreadable counter fails safe) and the real database layer on an actual SQLite engine (migration, single-profile constraint, update, constraints, data survives a new process).
- Browser UI test, 44 of 44 passed, on the web build at 360 px with sandbox-only localStorage stand-ins for the SQLite repository and SecureStore: setup validation, failed setup leaves nothing, no PIN in storage/console/URLs, restart shows the lock, deep links to /profile and /victims while locked show the lock, wrong PIN, 30 s wait that survives a reload and ends, blocked unlock during the wait, Phase 02 navigation after unlock, profile edit, change PIN (wrong current, failed save, success, old PIN fails), manual lock, browser back cannot bypass, background lock (web visibility event), recovery screen when PIN data is missing.
- Bug found by these tests and fixed: the "Profile saved." message never showed because the form was remounted after saving.
- Lint: not run (no ESLint config).

Not verified: real SQLite and SecureStore on the phone, PBKDF2 unlock time in the phone's JavaScript engine (60,000 iterations is a starting value), Android keyboard behavior on the forms, Android background locking, offline airplane-mode test. These need the developer's phone.

### Phase 03 — fix after the first phone test

The developer reported that creating a PIN, unlocking and changing the PIN each took about a minute or more. Cause: PBKDF2 ran at about 1,000 iterations per second in the phone's JavaScript engine, so 60,000 iterations took over a minute (the first value was based on a faster Node measurement, 148 ms for 100,000). The rest of the UI was reported as fine.

Change: `PBKDF2_ITERATIONS` 60,000 to 1,500. New `PinHasher.isCurrent`; a correct unlock re-hashes a verifier made with other settings (best effort, a failure keeps the old verifier). Expo Go has no faster option: `expo-crypto` digest is an asynchronous native call. Trade-off and upgrade path are in `docs/SECURITY_NOTES.md`.

Tests rerun in the sandbox: `tsc` exit 0; Node logic tests 14 of 14 (two new: re-hash after unlock, failed re-hash keeps the old verifier and still unlocks); storage tests 3 of 3; browser UI test 44 of 44; Android bundle built; clean extraction of the ZIP with `npm ci`, `tsc` and bundle passed. The new unlock time on the phone is not yet measured.

## Phase 04 — SQLite database foundation

Scope: core schema, versioned migrations, typed models, repositories, integrity checks, tests and documentation. No victim, incident, inventory or sync screens.

Starting point: Phase 03 already used SQLite (`cadem.db`, version 1, table `local_profile`), so the existing database was extended. No new runtime dependency (`expo-sqlite` was installed in Phase 03). One dev dependency was added later in this phase: `esbuild`, for the test runner (see the fix below).

Decisions: see `docs/ARCHITECTURE_DECISIONS.md` (profile becomes `users_rescuers` plus `device_profile`; old table kept; transactions on the main connection because `withExclusiveTransactionAsync` opens a new connection where foreign keys are off).

Files created: `src/data/` (`models`, `errors`, `ids`, `validation`, `incidentRepository`, `victimRepository`, `inventoryRepository`); `tests/` (3 test files, runner, 3 fakes, tsconfig); `docs/DATABASE_SCHEMA.md`.
Files modified: `src/data/schema.ts` (migrations as objects, migration 2 added; migration 1 SQL byte-identical), `src/data/database.ts`, `src/data/profileRepository.ts`, `src/app/profile.tsx` (one "Local database" status row), `package.json` (two scripts), `tsconfig.json` (excludes `tests`), `.gitignore`, README and docs.

Tests actually run (assistant sandbox, Node's SQLite engine; NOT on the phone): `npm run test:db`, 35 test steps, all passed (12 database tests; 13 auth tests covering Phase 03 rules and an integration run on the new database; restart in a second process; migration from a real Phase 03 database with a profile, without a profile, with a malformed profile (rolled back), and a guard on migration 1). The suite was checked by deliberately breaking the code three ways (negative-quantity rule removed, profile copy removed, transaction removed): each break made tests fail, and the originals were restored and rerun. `tsc` passed for the app and for the tests. Android bundle built with the real `expo-sqlite`. Browser UI regression for Phases 02 and 03: 45 of 45 (SQLite and SecureStore replaced by sandbox-only stand-ins). Clean extraction of the ZIP with `npm ci`, both type checks, the full test suite and an Android bundle: passed.

Bugs found by the tests: none in the new code on the first run. Design problem found by reading `expo-sqlite`: exclusive transactions use a new connection (foreign keys off), which led to decision 4.

Not verified: the migration and foreign-key behavior on the phone's SQLite, wording of SQLite error messages on Android (used to classify errors), `npm run test:db` on Windows. These need the developer's phone and PC.

### Phase 04 — fix after the first Windows run of `npm run test:db`

The developer ran `npm run test:db` on Windows and got "Must use outdir when there are multiple input files". Cause: the runner started esbuild through `npx` with a shell; on Windows the shell does not quote arguments, so the long `--banner` argument was split at its spaces and esbuild saw several input files. The database and app code were not involved.

Fix: `esbuild` added as a dev dependency (`^0.28.2`, `package-lock.json` updated, no runtime dependency changed). `tests/run.mjs` now calls esbuild's JavaScript API directly and starts the tests with `process.execPath` (no shell, no `npx`, no banner; bundles are CommonJS).

Rerun in the sandbox: `npm run test:db` all 35 steps passed, `tsc` for the app and for the tests passed. A clean extraction of the new ZIP was checked with `npm ci`, both type checks, the test suite and an Android bundle. Not verified: the rewritten runner on Windows itself (the sandbox is Linux).

## Phase 05 — Victim management and rapid triage

Scope: victim list with search, priority filters and counts; add form; details; edit; quick triage-priority update; loading, empty, success and error states. No incidents, inventory, QR, sync or delete.

Starting point: the uploaded project was identical to the delivered Phase 04 project. The results of the Phase 04 phone check (profile still present, "Schema version 2, foreign keys on", Windows run of `npm run test:db`) were not reported to the assistant, so those items stay open in the checklist. The existing `victims_casualties` table and `victimRepository` were reused; no migration.

Dependencies: none added; `package.json` and `package-lock.json` unchanged.

Files created: `src/app/victims/` (`_layout`, `index`, `new`, `[id]/index`, `[id]/edit`); `src/victims/` (`victimForm`, `format`); `src/components/` (`ChoiceGroup`, `FieldError`, `victims/TriageBadge`, `victims/VictimCard`, `victims/VictimForm`); `tests/victims.test.ts`.
Files modified: `src/data/victimRepository.ts` (search, order, counts), `src/data/models.ts` (limits, labels, `VictimCounts`), `src/constants/theme.ts` (`triageColors`), `src/components/TextField.tsx` (multiline, shared error line), `src/components/ModuleCard.tsx` and `src/app/index.tsx` (the Victims card says "Ready to use"), `tests/run.mjs`, README and docs. Removed: `src/app/victims.tsx` (the placeholder, replaced by the `victims/` folder).

Tests actually run (assistant sandbox; NOT on the phone):
- `npm run test:db`: 43 steps passed (the 35 earlier ones plus 8 new: form rules, search, filters, ordering, counts, edits, restart). Mutation check on the new code: three deliberate breaks (wildcards not escaped, search not trimmed, age limit raised) were each caught, then restored.
- `tsc` for the app (also with generated typed routes) and for the tests: passed. Android bundle with the real packages: built.
- Browser end-to-end test, 40 of 40 checks on the web build at 360 px width, with the browser switched offline while using the module. It ran the REAL repositories, migrations and screens on a real SQL engine (`sql.js`, sandbox only) with a stand-in for `expo-sqlite`; only SecureStore was a simple stand-in. Covered: setup and unlock, schema version 2 shown, empty state, form validation (empty name, missing priority, invalid age, DECEASED with In care), saving and details, list order, counts, priority filter, search with partial text and spaces, search plus filter, empty messages, edit keeps the ID and creation time, quick priority update and its refusal for DECEASED while In care, list refresh, restart and unlock, locked app shows no victim data, no victim text in console output.
- Bug found by the browser test and fixed: "Back to victims" added a second copy of the list to the stack each time (`router.navigate`); now `router.dismissTo`, and an edit returns to the details screen already open.
- Lint: not run (no ESLint config).

Not verified: everything on the real phone (layout, keyboard with the notes field, SQLite on Android, Android back button), Hermes date formatting, the update-time change in the UI (covered by the Node tests, not visible in the browser because times show to the minute).

## Phase 06 — Incident management

Scope: incident list with search, status filters and counts; create, details, edit; explicit status changes; linking and unlinking existing victims; linked victims shown on the incident; loading, empty, success and error states. No inventory, QR, sync, incident delete.

Starting point: the uploaded project was identical to the delivered Phase 05 project (the developer had deleted the old `victims.tsx`). The Phase 05 phone tests were reported as all passed and approved. The existing `emergency_incidents` table, `victims_casualties.incident_id` and `incidentRepository` were reused; no migration. Status workflow kept as OPEN, IN_PROGRESS, CLOSED (see `docs/ARCHITECTURE_DECISIONS.md`).

Dependencies: none added; `package.json` and `package-lock.json` unchanged.

Files created: `src/app/incidents/` (`_layout`, `index`, `new`, `[id]/index`, `[id]/edit`, `[id]/link`); `src/incidents/incidentForm.ts`; `src/components/incidents/` (`IncidentStatusBadge`, `IncidentCard`, `IncidentForm`, `LinkedVictimRow`); `src/data/rescuerRepository.ts`; `tests/incidents.test.ts`.
Files modified: `src/data/incidentRepository.ts` (search, ordering, victim counts, status counts), `src/data/victimRepository.ts` (`unlinked` filter, `setVictimIncident`, shared search helper), `src/data/validation.ts` (`likePattern`), `src/data/models.ts`, `src/constants/theme.ts` (`incidentStatusColors`), `src/app/index.tsx` (Incidents card says "Ready to use"), `tests/run.mjs`, README and docs. Removed: `src/app/incidents.tsx` (the placeholder, replaced by the `incidents/` folder; must be deleted by hand on the developer PC).

Tests actually run (assistant sandbox; NOT on the phone):
- `npm run test:db`: 51 steps passed (the 43 earlier ones plus 8 new: form rules, search, filters, counts, ordering, status and closing, edits, linking and unlinking, invalid references, restart). Mutation check on the new code: four deliberate breaks (wildcards not escaped, link without checking the incident, unassigned list showing linked victims, victim count always zero) were each caught, then restored.
- `tsc` for the app (also with generated typed routes) and for the tests: passed. Android bundle with the real packages: built.
- Browser end-to-end test, 50 of 50 checks, web build at 360 px, browser switched offline during use, REAL repositories, migrations and screens on a real SQL engine (`sql.js`, sandbox only). Covered: dashboard cards, empty state, blank and whitespace titles rejected, create, details, reporter, edit keeps ID and creation time, status changes with closed time set and cleared, list order, counts, status filter, search in title and description, search plus filter, empty messages, `%` search, linking with confirmation and cancel, picker shows only unassigned victims, linked counts on details and on the card, unlink with confirmation, victim details show the incident, closing keeps victims, restart and unlock, locked app shows no incident data, no incident text in console output, no extra screens left in the stack.
- Bugs found by the browser test and fixed: (1) the incident details screen did not refresh after removing a victim (reload dependency ignored by the React Compiler, see decision 7); (2) first test run also showed that returning to a tab restores where you were (normal), pressing the selected tab again goes back to its list.
- Lint: not run (no ESLint config).

Not verified: everything on the real phone (layout, keyboard with the description field, Android back button, SQLite on Android), Hermes date formatting, the update-time change in the UI (covered by the Node tests, not visible in the browser because times show to the minute).

## Phase 06 follow-up — Choose an incident while adding a victim

Scope: an optional **Incident** field on the Add victim form. It is a second entry point to the existing `victims_casualties.incident_id` link (nullable, FK to `emergency_incidents`); no schema change, no migration, no new dependency, no second relationship.

Decisions: the picker lists incidents with the same ordering as the incident list (open and in-progress first), each with its status word. No status is excluded, because the app has no rule that makes an incident ineligible (a victim can already be linked to a closed incident from the incident side). Nothing is pre-selected; "Clear incident" returns to no link. Editing a victim does not show the field and never touches the link (`VictimFormData.incidentId` is only set by the Add form).

Files modified: `src/components/victims/VictimForm.tsx` (`offerIncident` prop, picker, empty and error messages), `src/app/victims/new.tsx` (passes the prop, clear message when the incident is gone), `src/victims/victimForm.ts` (optional `incidentId` on the form data), `src/data/victimRepository.ts` (`createVictim` checks that the incident exists, in the same transaction as the insert; missing or empty id gives `not-found` instead of a raw foreign-key error), `tests/incidents.test.ts` (new test), `tests/database.test.ts` (one assertion: nonexistent incident now `not-found`), docs, README.

Tests actually run (sandbox/PC, NOT on the phone): `npx tsc --noEmit` passed; `npm run typecheck:tests` passed; `npm run test:db` passed (incidents now 7 steps). New test covers: link saved with the right id and shown under the incident (list and victim count), `NULL` with `null` or no incident, stale, empty and just-deleted incident ids rejected with nothing saved. Not tested: the UI on a phone or in a browser (selector rendering, empty-list message, Clear button, Android keyboard); lint not run.

## Phase 07 — Emergency inventory

Scope: inventory list with name search and low-stock label; add, details and edit for supplies; loading, empty, no-match, success and error states. No delete, sync, QR or restocking logic.

Starting point: the `inventory_supplies` table and `inventoryRepository` (create, get, list, update, test-only delete) already existed from Phase 04. The table has `updated_by` and `updated_at` but no `created_at`, quantities are INTEGER >= 0, and a unique index on name + unit (NOCASE) already defines the duplicate policy. No migration, no schema change, no new dependency.

Decisions: whole-number quantities only (matches the INTEGER column). Low stock = quantity <= minimum stock, one function `isLowStock` in `src/data/models.ts`. Duplicates are refused with a clear message (same name and unit, any letter case); the same name with another unit is allowed. The list stays alphabetical (the existing repository order). No delete, because the project has no deletion policy.

Files created: `src/app/inventory/` (`_layout`, `index`, `new`, `[id]/index`, `[id]/edit`); `src/inventory/supplyForm.ts`; `src/components/inventory/` (`StockBadge`, `SupplyCard`, `SupplyForm`); `tests/inventory.test.ts`.
Files modified: `src/data/inventoryRepository.ts` (name search; limits moved to `SUPPLY_LIMITS`), `src/data/models.ts` (`SUPPLY_LIMITS`, `isLowStock`), `src/app/index.tsx` (Inventory card says "Ready to use"), `tests/run.mjs`, README and docs. Removed: `src/app/inventory.tsx` (the placeholder).

Tests actually run (PC, NOT on the phone): `npx tsc --noEmit` passed (typed routes regenerated with a short `npx expo start`); `npm run typecheck:tests` passed; `npm run test:db` passed, including 7 new inventory steps plus a 2-process restart check (form rules, low-stock boundaries, search incl. `%`, `_` and a SQL-injection string, create, invalid input, duplicates, edit keeps the ID and creates no copy, missing item, persistence after restart). The first run of the new test failed once because of a wrong expectation in the test itself (fixed, code unchanged).

Not verified: the screens on a phone or in a browser (layout, Android keyboard, back button, airplane mode, Hermes date formatting), "screen shows the list after navigating away" (written the same way as Incidents, not run). Lint not run (no ESLint config).

## Phone checks reported and repository check

The developer reported that the phone checks for Phase 04 (profile kept, schema version shown), Phase 06 (incidents) and Phase 07 (inventory) all passed. The individual items were not reported one by one. The small Phase 06 follow-up (incident choice on Add victim) was not named explicitly, so its checklist items stay open. `npm run test:db` was run on the Windows dev PC and passes.

Repository check before the push: `.gitignore` covers `node_modules/`, `.expo/`, `expo-env.d.ts`, `.tests-build/`, `.env*` (except `.env.example`), keys and certificates (`*.jks`, `*.key`, `*.pem`, `*.p12`, `*.p8`), `/android`, `/ios`. No ignored or secret-looking file is tracked, and a search found no hard-coded password, token or API key. Remote `origin` is `https://github.com/Faizan-alii/CADEM.git`. Known: `LICENSE` is Expo's template license, not a CADEM license.

## Phase 08 — QR-assisted device-to-device sync (INCOMPLETE: engine done, transport missing)

A first attempt (single-record QR transfer) was discarded at the developer's request and kept in git stash `phase08-first-attempt`; this is the rebuild from the new prompt.

Inspection: no networking module, no server socket, no sync columns, no Android SDK on the PC, Java 25. Expo Go cannot host a local server, so the transport needs a development build. Developer decisions: engine first and transport later; migration 3 (new tables only) and `@noble/ciphers` approved; `expo-camera` and `qrcode-generator` approved again for the screens.

Files created: `src/sync/` (`records`, `transfer`, `plan`, `importer`, `secureChannel`, `session`, `transport`, `qr`), `src/data/syncRepository.ts`, `src/app/sync/` (`_layout`, `index`, `send`, `receive`), `tests/sync.test.ts`, `docs/SYNC.md`.
Files modified: `src/data/schema.ts` (migration 3), `src/data/database.ts` (`createDatabaseBackup`), `src/app/index.tsx` (Sync card text), `app.json` (expo-camera plugin), `package.json`, `package-lock.json`, `tests/run.mjs`, `tests/database.test.ts` and `tests/migration.test.ts` (schema version assertions now 3), docs. Removed: `src/app/sync.tsx` (placeholder).

Tests actually run (PC): `npx tsc --noEmit`, `npm run typecheck:tests`, `npm run test:db` all pass, with 25 new sync steps (see `docs/SYNC.md`). An Android bundle (`expo export --platform android`) builds. Mutation check on the sync code: 10 deliberate breaks, 8 caught at first; the two that survived (strangers not dropped at once, transfer from a different sender accepted) got a new test and are now caught; the harmless control change survived as intended.

Bugs found by the tests and fixed: a race where closing the connection during cancel made the sender report failed instead of cancelled; strangers held the single connection slot until a timeout.

NOT done: the transport between phones, any test with two phones, any test of the camera or of the new screens on a phone, a security review. Lint not run. Phase 08 is therefore NOT complete.

## Phase 08 — transport code (development build still to do)

Phone check reported by the developer: the Profile screen shows "Schema version 3" (migration 3 ran on the phone).

Research: `react-native-tcp-socket` 6.4.3 (client and server, `net`-like API, bundles `buffer`) is a classic native module (`ReactContextBaseJavaModule`), not a New Architecture module; whether it runs on React Native 0.86 (New Architecture only) through the compatibility layer could not be confirmed from the web or the source and is UNVERIFIED. Developer approved: `expo-dev-client` (~57.0.20), `expo-network` (~57.0.3), `react-native-tcp-socket` (^6.4.3), and the Android package name `com.cadem.app`.

Files created: `src/sync/framing.ts`, `src/sync/tcpTransport.ts`, `src/sync/phoneTransport.ts`, `eas.json` (development profile, APK), `tests/tcp.test.ts`. Modified: `src/sync/transport.ts` (the null `getPhoneTransport` moved out; message text), the three `src/app/sync/` screens (import), `app.json` (`android.package`), `package.json`, `package-lock.json`, `tests/run.mjs`.

Tests actually run (PC): `npx tsc --noEmit`, `npm run typecheck:tests` and `npm run test:db` pass, including 4 new TCP steps (the adapter on real sockets via Node's `net`, whole sessions). `expo export --platform android` builds with the new packages; `expo config --type prebuild` shows the dev-client and camera plugins.

NOT done: the EAS development build, installing it on two phones, any run of `react-native-tcp-socket` on a phone, the two-phone sync test, the security review. Phase 08 stays INCOMPLETE.

## Phase 08 — review fixes while the development build was queued

The EAS development build (project `@faizannnaliis-team/CADEM`, package `com.cadem.app`) was queued on the free tier for a long time; it had not started when this was written.

Found in review and fixed: the sender gave up after 30 seconds of silence even though the receiver's person may need minutes to read the preview. After all batches are served it now waits up to 10 minutes (`reviewTimeoutMs`). New test (26 sync steps); the mutation that restores the old behavior is caught. Also: `eas.json` got `cli.appVersionSource: "local"` (removes the EAS warning); the unneeded microphone permission was removed (`recordAudioAndroid: false`; the queued build still has it).

Tests actually run (PC): `tsc`, `typecheck:tests`, `npm run test:db` pass (26 sync + 4 TCP steps). Still NOT done: the build, any phone run, the two-phone test (steps in `docs/SYNC.md`).

## Phase 08 fix — two-way synchronization

Problem reported: A creates a victim and syncs to B; B changes the triage and syncs back; A still showed the old triage.

Root cause (reproduced on the real code first): the baseline was written only by the receiving phone, so the original sender A had none for B; B's edit then reached A as "different and never synced before" and was classed as a conflict (A kept the old triage, B's version only sat in `sync_conflicts`). The design was also one-way, so a return trip needed a separate session.

Change (no schema change, no new package): protocol 2. One session, both directions (`SyncSession` replaces `SenderSession` / `ReceiverSession`); every batch carries the sender's base hints (the hash the sender last agreed on with the receiver, covered by the batch hash); new decision rule `decideAction(incoming, local, ownBaseline, senderBase)` (update / keep local / conflict from either common starting point); an open conflict ends by itself when both phones become identical; conflict review with Keep my version / Use the other phone's version (`resolveConflict`, baseline moves so no false conflict follows). Screens: `SyncFlow` for host and guest (`host.tsx`, `join.tsx` replace `send.tsx`, `receive.tsx`), Sync Center shows both versions of each conflict.

Files: new `src/sync/describe.ts`, `src/components/sync/SyncFlow.tsx`, `src/app/sync/host.tsx`, `join.tsx`, `tests/device/entry.ts`, `tests/twodevices.test.ts`; modified `src/sync/{transfer,plan,importer,session}.ts`, `src/data/syncRepository.ts`, `src/app/sync/index.tsx`, `tests/{run.mjs,sync.test.ts,tcp.test.ts}`, docs. Removed: `src/app/sync/send.tsx`, `receive.tsx`.

Tests actually run (PC): `tsc`, `typecheck:tests`, `npm run test:db` pass: sync 18, tcp 3, two devices 13 (each "phone" is its own bundled copy of the data layer with its own in-memory SQLite database; sessions over the in-memory wire and over real TCP on 127.0.0.1). The V-101 acceptance scenario passes: A shows Yellow after B's change, still one victim, incident link and other fields intact, no conflict; A's change reaches B; repeat sync touches nothing. Mutation check: 9 deliberate breaks, all caught, including "ignore the sender's base hint" (the original bug). Android bundle builds.

NOT done: any test on two phones, camera and screens on phones for the new flow. Not built: automatic merging of two records of the same real person.

## Missing triage and victim area

Request: a MISSING triage option so the database and the team know a person is missing, and an Area field when a victim is created. Developer decisions: migration 4 approved; a MISSING record may only be Registered or Closed.

Why a migration: the triage list is a CHECK rule on `victims_casualties`, which SQLite cannot alter in place. Migration 4 rebuilds the table in one transaction (columns, CHECK rules, copy, drop, rename, indexes); `area` is a new optional column. Schema version 4. No new package.

Changes: `models.ts` (MISSING, label, `areaMax` 80, `Victim.area`), `theme.ts` (light blue), `schema.ts` (migration 4), `victimRepository.ts` (area, MISSING rule, order DELAYED then MISSING then DECEASED, counts), `victimForm.ts` and `VictimForm.tsx` (Area field, hint and rule for MISSING), `VictimCard.tsx` and the details screen (area, quick-update guard), sync (`records.ts`: area, MISSING rule, hash that ignores an empty area; `syncRepository.ts`; `describe.ts`).

Tests actually run (PC): `tsc`, `typecheck:tests`, `npm run test:db` pass, including: form and repository rules for area and MISSING; the database CHECK for MISSING; a version 3 to 4 upgrade test (victims of every priority and an incident link kept, area NULL, indexes, foreign keys); old victims keep their sync hash; and a two-database test where a victim marked MISSING with an area on one phone reaches the other phone and being found later travels back. Mutation check: 7 deliberate breaks, all caught. Android bundle builds.

Not verified: the forms, list, details and upgrade on a phone (the upgrade of the existing phone data to version 4 happens at the first start).

## Phase 09 — Emergency Operations Dashboard

Graphify was used first (graph query for the dashboard, the count functions, `isLowStock`, `sync_history` and `formatTime`), then only the relevant files were read. Findings: the Dashboard was only a profile card and module cards with a status line that still said "sync not built"; `countIncidentsByStatus` and `countVictimsByPriority` already existed; inventory has `min_stock`; there is no audit table and no created_at on supplies; no pending-sync tracking; triage is NOT NULL. No migration was needed.

Built: aggregate queries (`countSupplyStock`, `listRecentRecords`, `getSyncSummary`) in `dashboardRepository.ts`; `summary.ts` (sections load independently; wording of recent entries and of the sync card); `links.ts`; dashboard parts and the new `index.tsx` (header, five cards, refresh on focus, Refresh now, existing module cards kept); `priority` / `status` + `at` route parameters on the Victims and Incidents lists so a tile opens a filtered list.

Tests actually run (PC): `tsc` (app and tests), `npm run test:db` (dashboard 10 steps; two-device 14, sync 19, tcp 3 and the rest unchanged and passing), Android bundle build. Mutation check: 10 deliberate breaks, all caught.

Not done: the screen on a phone (layout, tile touch, filters opened from the tiles, back button), and refreshing the Graphify graph (it does not yet contain the dashboard files).

## Phase 09 follow-up — Dashboard simplified (HCI review)

Graphify graph and the existing screen were checked first. Finding: the Dashboard was already a separate tab; it was complicated by five cards, about 20 tiles, a Modules list duplicating the bottom bar, a Refresh button and an offline banner. Rebuilt `src/app/index.tsx` and `DashboardParts.tsx`: three key figures, alerts only when the data supports them, 3 recent records (`RECENT_LIMIT` 8 to 3), one sync row, profile and lock at the bottom. No navigation, schema or data-layer change. Checks run on the PC: `tsc` (app, tests), `npm run test:db` (all pass), Android bundle export. Not done: phone check of layout, readability and touch. Graphify graph not refreshed.

## Phase 10 — Offline authentication, security settings, audit trail

Graphify report and the auth, repository and sync files were read first. Found: PIN lock, throttling, lock on background and PIN change already existed; no audit trail, no Security screen, no lock timeout. Built: migration 5 (`audit_events`, append-only triggers); `auditRepository.ts` (events written inside the repositories' own transactions for victims, incidents and supplies, history query, `importAuditEvents`); `deviceId.ts` (shared device id helper); `auth/lockPolicy.ts`, `security/settingsStore.ts`, AuthProvider auto-lock timeout and audit actor; `src/audit/describe.ts`; screens `/security` and `/security/audit`; Profile links to Security; Dashboard has a Security button. `createIncident` and `createSupply` now use a transaction.

Tests actually run (PC): `tsc` app and tests; `npm run test:db` all pass (new: audit 11 + restart 2 steps, security 5; the migration test checks the empty audit table and its triggers); Android bundle export; mutation check 11 of 11 caught. Not done: any phone check, biometric unlock, audit events in the sync protocol, Graphify refresh.

## Phase 13 — Emergency alerts and operational reports

Graphify and the existing alert, sync, inventory and audit code were checked first. Found: no alert storage, only the Dashboard's ad-hoc rows; no notification, print or sharing package (expo-file-system came with Expo); no global search; the brief's "Phase 11" and "Phase 12" do not exist as such. Approved by the user before coding: expo-print, expo-sharing, expo-notifications and migration 6.

Built: migration 6 (`alert_states`, one open episode per condition); `alertRepository.ts` (conditions from real records, `refreshAlerts`, acknowledge, dismiss, notification bookkeeping, listing); `alerts/{describe,notifications,service}.ts`; `security/alertPrefsStore.ts`; `rangeClause.ts`, `reportRepository.ts`; `reports/{build,dateRange,csv,html,fileName,exportFile}.ts`; screens `/alerts` and `/reports`; the Dashboard now shows one "active alerts" row instead of its three ad-hoc rows; `HIGH_PRIORITY_TRIAGE` and `stockStatus` in `models.ts`; `countSupplyStock` accepts an optional date range.

Tests actually run (PC): `tsc` app and tests; `npm run test:db` all pass (new: alerts 13 + restart 2, reports 14; migration test extended); Android bundle export; mutation check 17 of 17 caught. Not done: any phone check (screens, notification permission and tap, creating and sharing a PDF, PDF layout), a new development build, Graphify refresh of the docs.

## Phase 14 — HCI review, navigation, Backup & Restore

Reviewed the navigation, theme, Button, TextField, Screen and dialogs. Navigation cause: text-only 13 sp labels that could shrink, only the system inset as bottom padding. Fixed: `NavItem` with Ionicons icon, 14 sp label, 72 dp item; `navBottomGap` 8 dp added to the inset. Decisions approved by the user before coding: expo-document-picker (choose a backup file), @expo/vector-icons (nav icons), password encryption.

Built: `src/backup/format.ts` (file format, encryption, validation), `src/data/backupRepository.ts` (read tables, restore in one transaction), `createRestoreSafetyCopy` in `database.ts`, `src/backup/files.ts` (file, share, picker), `src/app/backup.tsx`, a link on the Security screen, `tests/backup.test.ts`. Restore is full replacement; phone identity, owner and PIN are never touched; sync agreements are cleared.

Tests run (PC): `tsc` app and tests, `npm run test:db` (4 runs, all pass, backup 13), Android bundle export. A timing race in an existing alerts test was fixed. Not done: any phone check, mutation check of the backup code, Graphify refresh.

## Phase 15 — Supabase cloud and cloud synchronization

Inspected first: Graphify, the Phase 08 sync (baseline hash per peer, `decideAction`, `buildPlan`, conflicts), audit import, backup, auth storage. Finding: the "Phase 11" two-way sync lives inside Phase 08 and is PC-tested only. Decisions approved by the user before coding: @supabase/supabase-js, @electric-sql/pglite (dev), migration 7, one account = one workspace.

Built: cloud SQL (schema, row security, 6 functions); `src/cloud/` (types, engine, eligibility, retry, prefs, config guard, chunked secure session storage, client, Supabase API, network, auth, `CloudProvider`); `src/data/cloudRepository.ts`; migration 7; `/cloud` screen and a link on Security; backup restore resets the audit upload marker; `.env.example`.

Fixed along the way (found by the tests): a conflict noticed by both upload and download was counted twice; a download read page by page could mark a victim invalid if its parent was updated later in the feed (now all pages are read, then planned once).

Tests run (PC): `tsc` app and tests, `npm run test:db` (cloud units 12, cloud SQL 12, cloud sync 18, plus all earlier steps), Android bundle export. Not done: any Supabase project, deployment, remote migration dry-run, real sign-in, phone test, mutation check, generated database types, Graphify refresh of docs.

## Cloud Sync moved to the Sync tab, responsive tablet layout

- Cloud Sync now lives where people look for synchronization: the Sync tab shows its status line and an "Open Cloud Sync" button (the `/cloud` screen is unchanged and has a "Back to Sync Center" button). The entry was removed from Security.
- Responsive layout (no HCI rule changed): `Screen` keeps content in a centered column of at most 900 dp; the bottom navigation items stay within 720 dp, centered, the line above them still spans the screen; card lists (victims, incidents, supplies, sync conflicts) use two columns from 720 dp wide (`CardGrid`, `useLayout`). Text sizes, 64 dp touch targets, 72 dp navigation items, colors and wording are identical on every screen size. Phones keep exactly one column.
- Support code only. No schema, package or data change.
- Tested: `tsc` (app and tests) and an Android bundle export pass. NOT tested: any tablet, emulator or phone in landscape; the new Sync tab layout on a device. Judge the layout on a real tablet, an emulator, or a phone in landscape.

## Database speed check (no app or schema change)

Added `tests/perf.bench.ts` + `tests/perf.mjs` (run with `node tests/perf.mjs`, not part of `npm run test:db`): fills a temporary test database through the real repositories, times the screen queries and prints SQLite query plans. Result on the PC with 500 incidents, 5,000 victims, 1,000 supplies: every list and count under 16 ms (median), alerts refresh 40 ms, cloud pending count 210 ms (hashes every record). One save about 20 ms; with WAL mode on the TEST database about 1 ms. Plans: victims newest/priority, recent activity and last-sync scan the whole table and sort (no index on the sort columns). Phone speed not measured. No change made; possible improvements (PRAGMA optimize, sort indexes in a migration 8, WAL with checkpoint before file copies, stored record hashes) wait for the user's decision.

## Migration 8: sort indexes and PRAGMA optimize

User approved "optimize + indexes" and chose a real migration (told first: v7 backups stop restoring, QR sync needs both phones on v8). Added migration 8 (5 indexes), `optimize()` in `src/data/database.ts` after the integrity checks, and rewrote `listRecentRecords` so each table gives its newest rows through its index before the merge (same result). Speed test (PC, 5,000 victims): victims newest 15.2 -> 1.8 ms, recent activity 7.2 -> 0.7 ms, last sync now uses an index; other queries unchanged. Tests updated (version 8, victims index list). Tested: `tsc`, `npm run test:db` all steps pass, Android bundle export. Not tested on a phone (the phone runs migration 8 on next start).
