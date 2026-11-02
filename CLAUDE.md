# CADEM — Context-Aware Disaster Emergency Mesh

Offline-first Android emergency-rescue app. Built phase by phase by a CS student (Faizan, Pakistan, beginner in mobile dev, writes Roman Urdu; Roman Urdu replies welcome, code and docs stay English).

**Status:** Phases 00–07 done (all phone-checked by the user). Phase 08 NOT started — wait for the user's Phase 08 prompt (likely Sync / QR transfer, not confirmed). The user communicates in Roman Urdu; reply in simple Roman Urdu (see rule below).

---

## 1. Project Overview & Progress

**Goal:** rescue teams record victims, triage, incidents and supplies with no internet; later exchange records by QR and local network, then sync to a NestJS + PostgreSQL backend.

**Stack:** Expo SDK 57 (`expo ~57.0.27`), React Native 0.86.3, React 19.2.3, expo-router ~57.0.25 (file-based, `src/app`), TypeScript ~6.0.3, npm, expo-sqlite ~57.0.4, expo-secure-store ~57.0.4, expo-crypto ~57.0.3, @noble/hashes ^2.4.0, esbuild ^0.28.2 (dev, test runner only). Other installed Expo packages: @expo/ui, expo-constants, expo-device, expo-font, expo-glass-effect, expo-image, expo-linking, expo-splash-screen, expo-status-bar, expo-symbols, expo-system-ui, expo-web-browser, react-native-gesture-handler, react-native-reanimated, react-native-safe-area-context, react-native-screens, react-native-web, react-native-worklets. `reactCompiler` and `typedRoutes` are ON in app.json (scheme `cadem`, plugins expo-sqlite, expo-secure-store). Alias `@/*` = `./src/*`. No environment variables, no backend yet.

**Environment:** Windows, VS Code, `E:\Projects\CADEM`, Node 22.x, npm 10.x, Android 11 phone with Expo Go (SDK 57). Android only — never open the web target (web bundling errors about `expo-sqlite/web/worker.ts` are irrelevant).

| Phase                                   | Result                                                              |
| --------------------------------------- | ------------------------------------------------------------------- |
| 00 Environment audit                    | Complete                                                            |
| 01 Foundation                           | Complete                                                            |
| 02 Design system, shell, navigation     | Complete                                                            |
| 03 Rescuer profile, PIN, offline access | Complete, phone-approved                                            |
| 04 SQLite foundation                    | Complete, phone check reported OK                                   |
| 05 Victims + rapid triage               | Complete, phone-approved                                            |
| 06 Incidents                            | Complete, phone checks reported OK                                  |
| 06 follow-up: incident choice on Add victim | PC-tested; phone result not explicitly reported                 |
| 07 Inventory                            | Complete, phone checks reported OK                                  |
| 08+                                     | Not started                                                         |

**Implemented:**

- Dashboard, headless bottom tabs (index, victims, incidents, inventory, sync, hidden profile).
- Local profile + 6-digit PIN, lock on background, throttling.
- SQLite schema v2 with migrations and integrity checks.
- Victims: list (debounced search 250 ms, triage filters with counts), add (with an optional Incident selector: existing incidents, status shown, Clear button; edit never changes the link), details, edit, quick triage update.
- Incidents: list (search, status filters with counts, linked-victim count; open/in-progress first, closed last), create (title required, description optional, starts OPEN, reporter = unlocked profile), details, edit (title and description only), explicit status change, link/unlink victims with confirmation (picker shows only unassigned victims). No delete.

- Inventory: list (alphabetical, search by name, LOW STOCK / STOCK OK badge, count of low items), add, details, edit. Whole-number quantities. Low stock = `quantity <= minStock` (`isLowStock` in `models.ts`, used everywhere). Duplicate name+unit (case-insensitive) refused via the existing unique index; no merge. No delete. No `created_at` column exists, so no creation time is shown.

**Not built:** sync UI (placeholder), delete/archive, QR, networking, backend, ON_HOLD status.

### Key decisions (do not reverse silently)

- Incident statuses are `OPEN | IN_PROGRESS | CLOSED` (not the brief's ACTIVE/ON_HOLD). `closed_at` is set exactly when CLOSED (DB CHECK: `(status='CLOSED') = (closed_at IS NOT NULL)`). Closing sets it, reopening clears it.
- Triage (`IMMEDIATE/URGENT/DELAYED/DECEASED`) is separate from victim status (`REGISTERED/IN_CARE/TRANSFERRED/CLOSED`). `DECEASED` is never `IN_CARE`.
- Victim `incident_id` is optional. All FKs are `ON DELETE RESTRICT`. No delete features for victims/incidents (repo delete functions are tests-only).
- IDs are UUID text (expo-crypto). Timestamps are UTC ISO `...sssZ` with CHECK.
- PIN secrets live ONLY in expo-secure-store (`cadem.pin.verifier.v1`, `cadem.pin.attempts.v1`), never in SQLite.
- PBKDF2-SHA256 (@noble/hashes), random 16-byte salt, **1,500 iterations** (60,000 took over a minute on the phone's Hermes). The verifier is re-hashed on a correct unlock if iterations differ. Throttling after 5 wrong attempts (30 s, 60 s, 5 min, 15 min); the attempt is counted before the check. Lock on background. This is a casual-access barrier only.
- Triage/status shown as text + color, never color alone. Touch targets 64 dp. Theme: black #000000, yellow #FFCC00, red #FF3333 (tokens in `theme.ts`).
- Limits: victim label 80, notes 500, age max 120; incident title 120, description 2000; PIN length 6, name/role max 40.

---

## 2. Architecture & File Structure

```
CADEM/
├─ package.json, package-lock.json, app.json, tsconfig.json (excludes tests)
├─ README.md, AGENTS.md, LICENSE (Expo's, not CADEM's), .gitignore, .vscode/
├─ assets/            Expo template icons/images
├─ src/
│  ├─ app/            _layout.tsx (AuthProvider + AccessGate + AppShell), index.tsx (Dashboard),
│  │                  profile.tsx, sync.tsx (placeholder via ModulePlaceholder)
│  │  ├─ victims/     _layout (Stack), index, new, [id]/index, [id]/edit
│  │  ├─ incidents/   _layout (Stack), index, new, [id]/index, [id]/edit, [id]/link
│  │  └─ inventory/   _layout (Stack), index, new, [id]/index, [id]/edit
│  ├─ auth/           authService.ts (all PIN/profile/lock rules, injected deps, busy guard),
│  │                  AuthProvider.tsx, validation.ts, lockout.ts, types.ts
│  ├─ security/       pinHash.ts (PBKDF2), pinStore.ts (SecureStore, shape validation)
│  ├─ data/           database.ts (getDatabase, migrate, runIntegrityChecks, withDatabase,
│  │                  withTransaction, getDatabaseStatus), schema.ts (MIGRATIONS, SCHEMA_VERSION=2,
│  │                  DATABASE_NAME=cadem.db), models.ts (enums, labels, limits), errors.ts,
│  │                  ids.ts, validation.ts (likePattern), types.ts,
│  │                  victimRepository, incidentRepository, profileRepository,
│  │                  rescuerRepository, inventoryRepository
│  ├─ victims/        victimForm.ts, format.ts      incidents/  incidentForm.ts      inventory/  supplyForm.ts
│  ├─ components/     Screen, ScreenHeading, SectionHeading, StatusIndicator, EmptyState, ModuleCard,
│  │                  ModulePlaceholder, NavItem, Button, TextField, PinField, ChoiceGroup, FieldError,
│  │                  profile/{ProfileForm,ChangePinForm}, victims/{TriageBadge,VictimCard,VictimForm},
│  │                  incidents/{IncidentStatusBadge,IncidentCard,IncidentForm,LinkedVictimRow},
│                  inventory/{StockBadge,SupplyCard,SupplyForm}
│  ├─ screens/        SetupScreen, LockScreen, StatusScreen
│  └─ constants/      theme.ts, policy.ts
├─ tests/             run.mjs, database/migration/auth/victims/incidents tests, tsconfig.json,
│                     fakes/{expoSqlite (node:sqlite), expoCrypto, expoSecureStore}
└─ docs/              DATABASE_SCHEMA, SECURITY_NOTES, DESIGN_SYSTEM, ARCHITECTURE_DECISIONS,
                      DEVELOPMENT_SETUP, DEVELOPMENT_LOG, PHASE_CHECKLIST, PROJECT_STATE
```

**Flow:** `_layout.tsx` AccessGate renders loading / storage error / recovery / setup / lock / app shell. Protected screens are never mounted while locked. Screens call repositories, never raw SQL. Repositories use `withDatabase` / `withTransaction`, a serialized queue (needed because `withExclusiveTransactionAsync` opens a connection with foreign keys OFF).

**Database:** `cadem.db`, version in `PRAGMA user_version` (currently 2). `PRAGMA foreign_keys = ON` plus `quick_check` and `foreign_key_check` at start. MIGRATIONS is an ordered array of `{description, sql}`, each run in a transaction.

**Tables:** `users_rescuers`, `device_profile` (1 row, device owner), `emergency_incidents`, `victims_casualties`, `inventory_supplies` (integer quantity ≥ 0, unique name+unit nocase), legacy `local_profile` (kept, unused).

**Repository API:**

- `incidentRepository`: `createIncident`, `getIncident`, `listIncidents({search,status,orderBy:"newest"|"active-first",limit})` (returns `victimCount`), `countIncidentsByStatus`, `updateIncident`, `deleteIncident` (tests only).
- `victimRepository`: `createVictim`, `getVictim`, `listVictims({search,triagePriority,incidentId,unlinked,orderBy:"newest"|"priority",limit})`, `updateVictim`, `countVictimsByPriority`, `setVictimIncident(victimId, incidentId|null)`, `deleteVictim` (tests only). `createVictim` verifies a given `incidentId` exists (in the same transaction) and throws `not-found` otherwise.
- `rescuerRepository.getRescuer`; `inventoryRepository`: `createSupply`, `getSupply`, `listSupplies({search,limit})`, `updateSupply`, `deleteSupply` (tests only). Limits in `SUPPLY_LIMITS` (name 80, unit 20, quantity max 1,000,000).

**Testing approach:** Node built-in test runner; `node:sqlite` fake for expo-sqlite; fakes for expo-crypto and expo-secure-store; esbuild JS API (no shell/npx, Windows-safe). Steps: database, auth, victims, incidents, inventory, restart in 2 processes, migration scenarios.

---

## 3. Current Working State & Pending Issues

**Verified on the PC (Phase 07 session, Windows):** `npx tsc --noEmit`, `npm run typecheck:tests` and `npm run test:db` all pass (database 12, auth 13, victims 8, incidents 9 incl. the follow-up test, inventory 9, restart and migration steps). Inventory and the victim-incident selector have NO browser E2E test, only Node tests.

**Phone-verified (user-reported, not item by item):** Phases 01–07. The Phase 06 follow-up (incident selector on Add victim) was not named explicitly; its items in `docs/PHASE_CHECKLIST.md` stay open. Repo check done: `.gitignore` is sound, no secrets or ignored files tracked, remote `origin` = github.com/Faizan-alii/CADEM, branch `main`. Phase 07 and the follow-up are uncommitted until the user commits/pushes.

**Unverified / open:**

1. Phase 06 follow-up phone check (Add victim > Incident selector, Clear, "No incidents available") not explicitly reported.
2. Git: Phase 06 follow-up and Phase 07 are not committed yet; GitHub upload of finished phases is done by the user.
3. SDK 58 upgrade deferred. `npm ERESOLVE` (expo-router 58 wants expo-symbols ^58.0.4) is unresolved. Not needed while Expo Go supports 57. Recommend disabling Expo Go auto-update.
4. Lint not run (no ESLint config).

**Known limits:**

- PBKDF2 weakness (above).
- Lists (victims, incidents, supplies) load at most 100 records, no pagination (a note shows when the limit is hit).
- Search is case-insensitive for ASCII only.
- Form text is lost when the app locks.
- Legacy `local_profile` table is unused.
- `LICENSE` is Expo's, not CADEM's.
- PIN has no recovery: the only reset is clearing Expo Go storage, which deletes ALL data. Never do this.

**Lessons (bugs already hit):**

- Always `npm ci` (not `npm install`; it once corrupted node_modules: invalid JSON in expo-file-system, @expo/ui missing src), then `npx expo start -c`, then force-stop and reload Expo Go (the phone keeps the old bundle).
- Unzipping over the project never deletes old files. A leftover `src/app/victims.tsx`, `incidents.tsx` or `inventory.tsx` beside a same-named folder wins the route. Delete such files by hand and tell the user.
- To go back to a list use `router.dismissTo` (`navigate`/`push` duplicates screens).
- Screens that refresh after their own actions use a `reload` counter in a normal `useEffect`. React Compiler ignores a `useFocusEffect` whose only link to the state is its deps.
- Keep `TabTrigger` directly inside `TabList`. Pressing the selected tab returns to its list.
- Never run `npm audit fix --force`.
- Typed routes (`.expo/types/router.d.ts`, git-ignored) go stale when routes are added; `tsc` then fails on the new paths. A short `npx expo start` regenerates them.
- In a Bash heredoc/`node -e`, backslashes and quotes inside SQL strings are easy to break (e.g. `ESCAPE '\'`); write source files with the Write tool.
- On PowerShell, `Select-String` has no `-Recurse`; use `Get-ChildItem -Recurse -File | Select-String`.

---

## 4. Next Steps & Working Rules for Claude Code

**First commands (verify the baseline):**

```
npm ci
npx tsc --noEmit
npm run typecheck:tests
npm run test:db
npx expo start -c
```

**Next work:**

1. Wait for the user's Phase 08 prompt. Do not start it early.
2. Ask the user for the phone result of the Phase 06 follow-up (incident selector on Add victim); tick `docs/PHASE_CHECKLIST.md` only after he reports it.
3. Later phases: QR transfer, local-network sync, NestJS + PostgreSQL.

**Rules (the user's standing instructions):**

- Read `docs/PROJECT_STATE.md`, `docs/PHASE_CHECKLIST.md` and the last log entry first. Open only the files relevant to the task. Never edit a file from assumed contents; if files are unavailable, ask for the latest ZIP.
- Never make architectural or product decisions silently. Explain important decisions BEFORE implementing. Do not modify unrelated modules.
- Keep the docs in sync with code every phase: PROJECT_STATE, DEVELOPMENT_LOG, PHASE_CHECKLIST, DATABASE_SCHEMA (if the schema changed), README.
- Never edit a shipped migration (a test guards the migration-1 hash). Add a new migration, each in a transaction. Ask before any schema change or new dependency.
- Do not implement future-phase features.
- Never paste or store passwords, tokens or secrets. No victim data in docs or fixtures. Do not log notes or PINs.
- At the end of each phase, tell him what he must do himself (how and why), including files he must delete by hand.
- Language: talk to the user in simple Roman Urdu (progress, questions, test steps, reports). Code, file names, commands, error messages, code comments and docs stay English; explain technical terms in Roman Urdu. Give beginner step-by-step instructions for anything he must do himself.
- Keep token use low. Report only decisions, changed files, test results and blockers. Be honest: label what was tested and what was not (a sandbox pass is not a phone pass).
