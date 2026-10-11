# CADEM Project State

Short continuity summary. It does not replace reading the real source files. Before a phase, open the files that will change, plus `package.json` and `app.json`.

Last updated: end of Phase 03. Phase 04 not started.

## Status

| Phase | Result |
|---|---|
| 00 Environment audit | Complete |
| 01 Project foundation | Complete (runs on phone via Expo Go) |
| 02 Design system, shell, navigation | Complete (runs on phone) |
| 03 Rescuer profile, PIN, offline access | Built and tested in the sandbox; phone test pending |
| 04 Local database for victims, incidents, inventory | Next, not started |

## Stack and environment

- Expo SDK 57 (expo ~57.0.27), React Native 0.86.3, React 19.2.3, expo-router ~57.0.25, TypeScript, npm. `reactCompiler` and `typedRoutes` on.
- Dev PC: Windows, Node 22.x, VS Code. Test device: Android 11 phone with Expo Go (SDK 57). Path `E:\Projects\CADEM`.
- Plain `npm install` once damaged `node_modules` on this PC. Always `npm ci`, then `npx expo start -c`. Never `npm audit fix --force`.

## Entry points and config

- `package.json` main `expo-router/entry`; routes in `src/app/`. `app.json` (scheme `cadem`, plugins `expo-sqlite`, `expo-secure-store`). `tsconfig.json` alias `@/*` = `./src/*`.
- `src/app/_layout.tsx`: `AuthProvider` plus `AccessGate`, which renders loading, storage-error, recovery, setup, lock screen, or `AppShell` (headless tabs). Protected screens are never mounted while locked. Tab triggers must stay directly inside `TabList`.
- `src/constants/policy.ts`: PIN length, name limits, PBKDF2 iterations, throttle schedule, background-lock flag.

## Structure

```
src/app/         _layout.tsx (gate + shell), index.tsx (Dashboard), profile.tsx (hidden tab),
                 victims, incidents, inventory, sync (placeholders)
src/auth/        authService.ts (all PIN/profile/lock rules, plain TypeScript), AuthProvider.tsx,
                 validation.ts, lockout.ts, types.ts
src/security/    pinHash.ts (PBKDF2-SHA256), pinStore.ts (SecureStore verifier + attempt counter)
src/data/        database.ts (opens cadem.db, runs migrations), schema.ts (MIGRATIONS, SQL),
                 profileRepository.ts, types.ts
src/components/  Screen, ScreenHeading, SectionHeading, StatusIndicator, EmptyState, ModuleCard,
                 ModulePlaceholder, NavItem, Button, TextField, PinField, profile/{ProfileForm,ChangePinForm}
src/screens/     SetupScreen, LockScreen, StatusScreen (loading, storage error, recovery)
src/constants/   theme.ts (tokens), policy.ts
docs/            SECURITY_NOTES, DESIGN_SYSTEM, ARCHITECTURE_DECISIONS, DEVELOPMENT_SETUP,
                 DEVELOPMENT_LOG, PHASE_CHECKLIST, PROJECT_STATE
```

## Implemented functionality

- Phase 02: Dashboard, bottom navigation, four placeholder module screens.
- Phase 03: local profile (id, name, role, UTC timestamps) in SQLite table `local_profile` (one row only); 6-digit PIN verifier (PBKDF2-SHA256, random salt, 1,500 iterations; older verifiers are re-hashed on the next correct unlock) in SecureStore; setup, lock screen, throttling (5 wrong PINs, then 30 s, 60 s, 5 min, 15 min, stored), manual lock, lock on background, profile edit, change PIN, recovery screen. No in-app reset by design. Details in `docs/SECURITY_NOTES.md`.
- Database: `PRAGMA user_version` migrations; Phase 04 adds entries to `MIGRATIONS` in `src/data/schema.ts`. Never edit a shipped entry.

## Dependencies

- Phase 01: Expo default-template packages. Phase 02: none.
- Phase 03 added: `expo-sqlite`, `expo-secure-store`, `expo-crypto` (Expo-compatible, via `npx expo install`) and `@noble/hashes`.

## Files changed in Phase 03

See `docs/DEVELOPMENT_LOG.md`. Modified existing: `_layout.tsx`, `index.tsx`, `Screen.tsx`, `package.json`, `package-lock.json`, `app.json`, README and docs.

## Tests performed (Phase 03, sandbox only)

- `tsc` exit 0; Android bundle built with the real native packages.
- Node tests: 14 logic tests and 3 storage tests (real SQLite engine, restart across two processes) passed.
- Browser UI test 44 of 44 passed using localStorage stand-ins for SQLite and SecureStore.
- Not tested: real device (SQLite, SecureStore, unlock time at 1,500 iterations, Android keyboard, Android background lock, airplane mode). Lint not run. The test scripts were sandbox-only and are not in the project.

## Known issues and limits

- 6-digit PIN is a casual-access barrier only; the waiting time uses the phone clock. No PIN recovery.
- PBKDF2 stretching is weak by necessity: pure-JS PBKDF2 ran about 1,000 iterations per second on the developer phone (60,000 took over a minute), so the count is 1,500. A development build with native PBKDF2 would allow far more.
- Only one phone tested in earlier phases; Expo Go's gear button and the white system strip under the nav bar are not app code.
- Git: the developer uploads each phase to GitHub himself.

## Next phase scope

Phase 04: local database for victims, incidents and inventory, extending `cadem.db` through new migrations. Do not start before its prompt.

## Working rules

- Read this file, the phase checklist and the last change summary first; open only the source files the task touches. Never edit from assumed contents.
- Deliver the full project as a zip without `node_modules`, `.expo`, `.git`, with the lockfile. Update this file every phase.
