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

Starting point: Phase 03 already used SQLite (`cadem.db`, version 1, table `local_profile`), so the existing database was extended. No new dependency (`expo-sqlite` was installed in Phase 03); `package-lock.json` unchanged.

Decisions: see `docs/ARCHITECTURE_DECISIONS.md` (profile becomes `users_rescuers` plus `device_profile`; old table kept; transactions on the main connection because `withExclusiveTransactionAsync` opens a new connection where foreign keys are off).

Files created: `src/data/` (`models`, `errors`, `ids`, `validation`, `incidentRepository`, `victimRepository`, `inventoryRepository`); `tests/` (3 test files, runner, 3 fakes, tsconfig); `docs/DATABASE_SCHEMA.md`.
Files modified: `src/data/schema.ts` (migrations as objects, migration 2 added; migration 1 SQL byte-identical), `src/data/database.ts`, `src/data/profileRepository.ts`, `src/app/profile.tsx` (one "Local database" status row), `package.json` (two scripts), `tsconfig.json` (excludes `tests`), `.gitignore`, README and docs.

Tests actually run (assistant sandbox, Node's SQLite engine; NOT on the phone): `npm run test:db`, 35 test steps, all passed (12 database tests; 13 auth tests covering Phase 03 rules and an integration run on the new database; restart in a second process; migration from a real Phase 03 database with a profile, without a profile, with a malformed profile (rolled back), and a guard on migration 1). The suite was checked by deliberately breaking the code three ways (negative-quantity rule removed, profile copy removed, transaction removed): each break made tests fail, and the originals were restored and rerun. `tsc` passed for the app and for the tests. Android bundle built with the real `expo-sqlite`. Browser UI regression for Phases 02 and 03: 45 of 45 (SQLite and SecureStore replaced by sandbox-only stand-ins). Clean extraction of the ZIP with `npm ci`, both type checks, the full test suite and an Android bundle: passed.

Bugs found by the tests: none in the new code on the first run. Design problem found by reading `expo-sqlite`: exclusive transactions use a new connection (foreign keys off), which led to decision 4.

Not verified: the migration and foreign-key behavior on the phone's SQLite, wording of SQLite error messages on Android (used to classify errors), `npm run test:db` on Windows. These need the developer's phone and PC.
