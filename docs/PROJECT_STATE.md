# CADEM Project State

Short continuity summary. It does not replace reading the real source files. Before a phase, open the files that will change, plus `package.json` and `app.json`.

Last updated: end of Phase 04. Phase 05 not started.

## Status

| Phase | Result |
|---|---|
| 00 Environment audit | Complete |
| 01 Project foundation | Complete |
| 02 Design system, shell, navigation | Complete |
| 03 Rescuer profile, PIN, offline access | Complete (approved by the developer after phone testing) |
| 04 SQLite database foundation | Built and tested in the sandbox; phone check pending |
| 05 | Not started |

## Stack and environment

- Expo SDK 57 (expo ~57.0.27), React Native 0.86.3, React 19.2.3, expo-router ~57.0.25, TypeScript, npm. `reactCompiler` and `typedRoutes` on.
- Dev PC: Windows, Node 22.x, VS Code. Test device: Android 11 phone with Expo Go (SDK 57). Path `E:\Projects\CADEM`.
- Plain `npm install` once damaged `node_modules` on this PC. Always `npm ci`, then `npx expo start -c`. Never `npm audit fix --force`.

## Entry points and config

- `package.json` main `expo-router/entry`; routes in `src/app/`. `app.json` (scheme `cadem`, plugins `expo-sqlite`, `expo-secure-store`). `tsconfig.json` (alias `@/*` = `./src/*`, excludes `tests`); `tests/tsconfig.json` for the tests.
- `src/app/_layout.tsx`: `AuthProvider` plus `AccessGate` (loading, storage error, recovery, setup, lock, or the app shell with headless tabs). Protected screens are never mounted while locked. Tab triggers must stay directly inside `TabList`.
- `src/constants/policy.ts`: PIN length, name limits, PBKDF2 iterations (1,500), throttle schedule, background-lock flag.
- npm scripts: `test:db` (database and auth tests), `typecheck:tests`.

## Structure

```
src/app/         _layout.tsx (gate + shell), index.tsx (Dashboard), profile.tsx (hidden tab, shows DB status),
                 victims, incidents, inventory, sync (placeholders, do not use the database yet)
src/auth/        authService.ts (PIN/profile/lock rules, plain TypeScript), AuthProvider.tsx, validation.ts, lockout.ts, types.ts
src/security/    pinHash.ts (PBKDF2-SHA256), pinStore.ts (SecureStore verifier + attempt counter)
src/data/        database.ts (open, foreign keys, migrate, integrity checks, serialized access), schema.ts (MIGRATIONS),
                 models.ts, errors.ts, ids.ts, validation.ts,
                 profileRepository.ts, incidentRepository.ts, victimRepository.ts, inventoryRepository.ts, types.ts
src/components/  Screen, ScreenHeading, SectionHeading, StatusIndicator, EmptyState, ModuleCard, ModulePlaceholder,
                 NavItem, Button, TextField, PinField, profile/{ProfileForm,ChangePinForm}
src/screens/     SetupScreen, LockScreen, StatusScreen
src/constants/   theme.ts, policy.ts
tests/           run.mjs, database/migration/auth tests, fakes/ (expo-sqlite via node:sqlite, expo-crypto, expo-secure-store)
docs/            DATABASE_SCHEMA, SECURITY_NOTES, DESIGN_SYSTEM, ARCHITECTURE_DECISIONS, DEVELOPMENT_SETUP,
                 DEVELOPMENT_LOG, PHASE_CHECKLIST, PROJECT_STATE
```

## Implemented functionality

- Phase 02: Dashboard, bottom navigation, four placeholder module screens.
- Phase 03: local profile, 6-digit PIN (PBKDF2, SecureStore), lock screen with stored throttling, manual and background lock, profile edit, change PIN, recovery screen. See `docs/SECURITY_NOTES.md`.
- Phase 04: database schema version 2 in `cadem.db`: `users_rescuers`, `device_profile` (owner of this device), `emergency_incidents`, `victims_casualties`, `inventory_supplies`, with foreign keys on (`ON DELETE RESTRICT`), CHECK rules and indexes; migrations via `PRAGMA user_version`; integrity checks at start; typed models and repositories (create, get, list, update, test-only delete). The Phase 03 profile was migrated into `users_rescuers` (same id); old `local_profile` kept unused. Details in `docs/DATABASE_SCHEMA.md`.
- Not built: victim, incident, inventory and sync screens; any use of the new repositories from the UI.

## Dependencies

- Phase 01: Expo default-template packages. Phase 02: none. Phase 03: `expo-sqlite`, `expo-secure-store`, `expo-crypto`, `@noble/hashes`. Phase 04: none added; `package-lock.json` unchanged.

## Files changed in Phase 04

See `docs/DEVELOPMENT_LOG.md`. Modified existing: `src/data/schema.ts`, `database.ts`, `profileRepository.ts`, `src/app/profile.tsx`, `package.json` (scripts), `tsconfig.json`, `.gitignore`, README and docs.

## Tests performed (Phase 04, sandbox only)

- `npm run test:db`: 35 steps passed (database 12, auth 13, restart, migration from a real Phase 03 database, failing migration rolled back). Mutation check: three deliberate breaks were all caught.
- `tsc` passes for the app and the tests; Android bundle builds; browser UI regression 45 of 45 (SQLite and SecureStore stand-ins).
- Not tested: real device (SQLite migration, foreign keys, Android error-message wording), `npm run test:db` on Windows. Lint not run (no ESLint config).

## Known issues and limits

- PBKDF2 uses 1,500 iterations (JavaScript on the phone ran about 1,000 per second); 6-digit PIN is a casual-access barrier; no PIN recovery. See `docs/SECURITY_NOTES.md`.
- Error classification reads SQLite's message text; unverified on Android.
- `local_profile` is an unused legacy table; no sync columns yet (version, deleted flag).
- Expo Go's gear button and the white system strip under the nav bar are not app code.
- Git: the developer uploads each phase to GitHub himself.

## Next phase scope

Phase 05: not yet specified. Likely uses the new repositories from the UI (victims first). Do not start before its prompt.

## Working rules

- Read this file, the phase checklist and the last change summary first; open only the source files the task touches. Never edit from assumed contents.
- New schema changes: append to `MIGRATIONS`, never edit shipped entries; add a test in `tests/migration.test.ts`.
- Deliver the full project as a zip without `node_modules`, `.expo`, `.git`, with the lockfile. Update this file every phase.
