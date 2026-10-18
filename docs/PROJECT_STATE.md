# CADEM Project State

Short continuity summary. It does not replace reading the real source files. Before a phase, open the files that will change, plus `package.json` and `app.json`.

Last updated: end of Phase 05. Phase 06 not started.

## Status

| Phase | Result |
|---|---|
| 00 Environment audit | Complete |
| 01 Project foundation | Complete |
| 02 Design system, shell, navigation | Complete |
| 03 Rescuer profile, PIN, offline access | Complete (approved after phone testing) |
| 04 SQLite database foundation | Built and tested in the sandbox; the developer moved on, phone check results not reported |
| 05 Victim management and rapid triage | Built and tested in the sandbox; phone check pending |
| 06 | Not started |

## Stack and environment

- Expo SDK 57 (expo ~57.0.27), React Native 0.86.3, React 19.2.3, expo-router ~57.0.25, TypeScript, npm. `reactCompiler` and `typedRoutes` on.
- Dev PC: Windows, Node 22.x, VS Code. Test device: Android 11 phone with Expo Go (SDK 57). Path `E:\Projects\CADEM`.
- Plain `npm install` once damaged `node_modules` on this PC. Always `npm ci`, then `npx expo start -c`. Never `npm audit fix --force`.

## Entry points and config

- `package.json` main `expo-router/entry`; routes in `src/app/`. `app.json` (scheme `cadem`, plugins `expo-sqlite`, `expo-secure-store`). `tsconfig.json` (alias `@/*` = `./src/*`, excludes `tests`); `tests/tsconfig.json` for the tests.
- `src/app/_layout.tsx`: `AuthProvider` plus `AccessGate` (loading, storage error, recovery, setup, lock, or the app shell with headless tabs). Protected screens are never mounted while locked. Tab triggers must stay directly inside `TabList`.
- `src/constants/policy.ts`: PIN rules, PBKDF2 iterations (1,500), throttle schedule, background-lock flag.
- npm scripts: `test:db` (all Node tests), `typecheck:tests`.

## Structure

```
src/app/         _layout.tsx (gate + shell), index.tsx (Dashboard), profile.tsx (hidden tab),
                 victims/ (_layout stack, index list, new, [id]/index details, [id]/edit),
                 incidents, inventory, sync (placeholders)
src/auth/        authService.ts, AuthProvider.tsx, validation.ts, lockout.ts, types.ts
src/security/    pinHash.ts, pinStore.ts
src/data/        database.ts (open, foreign keys, migrate, integrity, serialized access), schema.ts (MIGRATIONS),
                 models.ts, errors.ts, ids.ts, validation.ts,
                 profileRepository, incidentRepository, victimRepository, inventoryRepository, types.ts
src/victims/     victimForm.ts (form rules), format.ts (time text)
src/components/  Screen, ScreenHeading, SectionHeading, StatusIndicator, EmptyState, ModuleCard, ModulePlaceholder,
                 NavItem, Button, TextField, PinField, ChoiceGroup, FieldError, profile/*, victims/{TriageBadge,VictimCard,VictimForm}
src/screens/     SetupScreen, LockScreen, StatusScreen
src/constants/   theme.ts (tokens incl. triageColors), policy.ts
tests/           run.mjs, database/migration/auth/victims tests, fakes/ (expo-sqlite via node:sqlite, expo-crypto, expo-secure-store)
docs/            DATABASE_SCHEMA, SECURITY_NOTES, DESIGN_SYSTEM, ARCHITECTURE_DECISIONS, DEVELOPMENT_SETUP,
                 DEVELOPMENT_LOG, PHASE_CHECKLIST, PROJECT_STATE
```

## Implemented functionality

- Phase 02: Dashboard, bottom navigation, placeholder module screens. Phase 03: local profile, 6-digit PIN, lock, throttling, profile edit, change PIN. Phase 04: schema version 2 (`users_rescuers`, `device_profile`, `emergency_incidents`, `victims_casualties`, `inventory_supplies`), migrations, integrity checks, repositories.
- Phase 05: Victims module. List (most urgent group first, then newest update) with debounced search on the label, priority filter buttons with real counts, cards with a color bar plus the priority as text; add form (name required, triage priority required and never pre-selected, record status, optional age and notes); details; edit; quick triage update; loading, empty, success and error states. Created by = the unlocked profile id. No incident picker, no delete.
- Not built: incident, inventory and sync screens; victim delete or archive.

## Data layer for victims (`src/data/victimRepository.ts`)

`createVictim`, `getVictim`, `listVictims({ search, triagePriority, incidentId, orderBy, limit })`, `updateVictim`, `countVictimsByPriority`, `deleteVictim` (tests only). Schema unchanged since version 2; `label` = display name. Rules: triage and status are separate; DECEASED cannot be IN_CARE.

## Dependencies

- Phase 01: Expo default-template packages. Phase 03: `expo-sqlite`, `expo-secure-store`, `expo-crypto`, `@noble/hashes`. Phase 04: dev dependency `esbuild` (test runner). Phase 05: none added; `package.json` and `package-lock.json` unchanged.

## Files changed in Phase 05

See `docs/DEVELOPMENT_LOG.md`. Replaced `src/app/victims.tsx` by the `src/app/victims/` folder; extended `victimRepository.ts`, `models.ts`, `theme.ts`, `TextField.tsx`, `ModuleCard.tsx`, `index.tsx`, `tests/run.mjs`.

## Tests performed (Phase 05, sandbox only)

- `npm run test:db`: 43 steps passed; mutation check on the new search and form code passed (3 of 3 breaks caught).
- `tsc` (app and tests) passes; Android bundle builds; browser end-to-end test 40 of 40 on the real data layer (sql.js stand-in, browser offline).
- Not tested: the real phone, Android keyboard and back button, Hermes date formatting. Lint not run (no ESLint config).

## Known issues and limits

- PBKDF2 1,500 iterations and a 6-digit PIN: casual-access barrier only (`docs/SECURITY_NOTES.md`).
- The list loads at most 100 records (shows a note when the limit is hit); no pagination yet. Search matches the label only, and is case-insensitive for ASCII letters only.
- Error classification from SQLite messages and the migration are unverified on Android. The Phase 04 phone check and `npm run test:db` on Windows are still open.
- Form text is lost if the app locks (background) while a form is open.
- `local_profile` is an unused legacy table. No sync columns yet.
- Git: the developer uploads each phase to GitHub himself.

## Next phase scope

Phase 06: not yet specified (incidents is the natural next module: it would also add the incident picker to the victim form). Do not start before its prompt.

## Working rules

- Read this file, the phase checklist and the last change summary first; open only the source files the task touches. Never edit from assumed contents.
- Schema changes: append to `MIGRATIONS`, never edit shipped entries; add a test in `tests/migration.test.ts`.
- Going back in a stack: use `router.dismissTo`, not `router.navigate`/`push` (they add duplicate screens).
- Deliver the full project as a zip without `node_modules`, `.expo`, `.git`, with the lockfile. Update this file every phase.
