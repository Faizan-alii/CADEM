# Architecture Decisions

## Phase 01
- Expo SDK 57 with Expo Router (file-based routes in `src/app/`), npm, TypeScript. The SDK is pinned to what the phone's Expo Go supports.

## Phase 02
1. **Navigation: headless tabs from `expo-router/ui`** (`Tabs`, `TabSlot`, `TabList`, `TabTrigger`). In SDK 57 the `Tabs` export of `expo-router` is marked deprecated, and the headless API lets the bottom bar follow the CADEM design (64 dp targets, yellow selected state) with no new dependency. The tab triggers must be written directly inside `TabList` in `src/app/_layout.tsx` so Expo Router can find them.
2. **Flat routes**: `index` (Dashboard), `victims`, `incidents`, `inventory`, `sync`. No route groups until a module needs nested screens.
3. **One token file**: `src/constants/theme.ts` replaces the Phase 01 `colors.ts`.
4. **Text-only navigation labels, no icon package**. Icons can be added later if there is a clear need.
5. **Dashboard cards navigate with `router.navigate`** instead of `Link asChild`, because a function style on a `Pressable` inside `Link asChild` was dropped (found in a browser test).
6. **Short nav label "Sync"** for the Sync Center tab (screen title and accessibility label are "Sync Center") so five labels fit on a narrow phone.

## Phase 03
1. **Profile in SQLite, PIN verifier in SecureStore.** The profile is ordinary data and lives in `cadem.db` so Phase 04 adds tables to the same database instead of migrating. The verifier lives in Keystore-backed SecureStore, not in the SQLite file. Brought forward from Phase 04: only the database opener with migrations (`src/data/database.ts`, `schema.ts`) and one table, `local_profile`.
2. **One local profile per device.** `slot INTEGER PRIMARY KEY CHECK (slot = 1)` makes a second profile impossible at database level. The table is named `local_profile` to separate it from future rescuer records.
3. **PBKDF2-SHA256 via `@noble/hashes`.** `expo-crypto` only offers plain digests and random bytes. PBKDF2 is the lightest option in JavaScript; Argon2 and scrypt need much more memory. Trade-off: less resistant to GPU guessing than Argon2. **Tuned after a phone test:** 60,000 iterations took over a minute on the phone (about 1,000 iterations per second in Hermes), so the value is now 1,500 and a correct unlock re-hashes an older verifier with the current setting. Protection rests mainly on Keystore-backed SecureStore and the waiting time. A native PBKDF2 (development build) is the upgrade path.
4. **Access gate in the root layout, not redirects.** `AccessGate` in `src/app/_layout.tsx` renders setup, lock, recovery or the app shell. Protected routes are never mounted while locked, so deep links and the back button cannot reach them. Setup and lock are components, not routes.
5. **All rules in a plain TypeScript service** (`src/auth/authService.ts`) with injected storage, so it is testable without the app. `AuthProvider` is a thin React wrapper.
6. **Partial setup is rolled back.** The verifier is saved first, then the profile; if the profile fails, the verifier is deleted. No profile means setup, whatever is in SecureStore.
7. **Profile screen is a hidden tab trigger**, opened from the Dashboard, so the bar keeps five labels.
8. **No in-app reset or delete.** See `docs/SECURITY_NOTES.md`.
9. **Config plugins**: `expo install` added `expo-sqlite` and `expo-secure-store` to `app.json` plugins. They only matter for a development or release build, not for Expo Go.

## Phase 04
1. **Extend the existing database, no second one.** Phase 03 already created `cadem.db` (version 1). Phase 04 appends migration 2.
2. **Profile becomes a rescuer row plus a pointer.** `users_rescuers` holds rescuers (the device owner and, later, others); `device_profile` (one row) says which one owns this device. The old `local_profile` table is copied from, then kept unused, so a migration problem can never lose the profile. The profile code and the login flow did not change: `ProfileRepository` keeps the same interface.
3. **The PIN stays out of SQLite.** Verifier and attempt counter remain in SecureStore, as approved in Phase 03.
4. **Transactions on the main connection, with a queue.** `withExclusiveTransactionAsync` opens a new connection where foreign keys are off. `withTransaction()` uses the main connection (foreign keys on), and all calls run one at a time so nothing else can join a transaction.
5. **Migrations as an ordered list with `PRAGMA user_version`**, each atomic with its version bump; shipped entries are never edited (guarded by a hash test).
6. **Rules in the schema, not only in code**: CHECK constraints for enums, ranges, UTC timestamp shape, "closed_at set exactly when CLOSED", "DECEASED is never IN_CARE"; foreign keys with `ON DELETE RESTRICT`; unique supply name plus unit. The repositories check input first and give friendly errors.
7. **Integrity checks at start** (`quick_check`, `foreign_key_check`). On failure the app stops at the storage-problem screen and changes nothing.
8. **Tests without a test framework**: Node's built-in test runner, `node:sqlite` as a stand-in for `expo-sqlite`, and esbuild (one dev dependency) to bundle the TypeScript tests. esbuild is called from Node, with no shell and no `npx`, because the first attempt through `npx` failed on Windows. Tests live in `tests/` with their own `tsconfig`, which is why the root `tsconfig.json` excludes `tests`.
9. **`.gitignore` now ignores `.env` and `.env.*`** (except `.env.example`).

## Phase 05
1. **No schema change.** `victims_casualties` from Phase 04 already had everything. Only the repository grew (search, order, counts).
2. **Victims is a nested stack** (`src/app/victims/`: list, new, `[id]`, `[id]/edit`) inside the existing headless tab, so the bottom bar and the lock gate are untouched. The Victims tab stays selected on every Victims screen.
3. **`router.dismissTo` for going back to the list and after an edit.** `router.navigate` pushed a second copy of the list each time (found in a browser test: the stack grew with every "Back to victims"). `dismissTo` returns to the screen already in the stack.
4. **Triage is never chosen for the user**: no default value, no inference from age or notes. The form and the quick-update both need an explicit choice.
5. **Triage priority and record status stay separate fields.** The only link is the existing rule that a DECEASED record cannot be IN_CARE; the app shows a message and changes nothing automatically.
6. **List order is by triage group first** (most urgent first), then newest update. It is only an ordering; it does not decide anything medically.
7. **Search is a debounced (250 ms) SQL `LIKE` on the label**, escaped for `%` and `_`, combined with the priority filter in the same query. Late answers from older requests are ignored.
8. **No delete or archive** in this phase. The repository keeps `deleteVictim` for tests only; no screen calls it.
9. **No incident picker.** Incident management is a later phase, so the form does not offer one and never creates incidents. The details screen shows an incident title only if the stored link points to an incident that exists.
10. **Counts come from one `GROUP BY` query** on every screen load; nothing is cached or hardcoded.

## Phase 06
1. **No schema change and no migration.** `emergency_incidents` and `victims_casualties.incident_id` from Phase 04 already cover incidents and links.
2. **Existing status workflow kept** (OPEN, IN_PROGRESS, CLOSED) instead of the suggested ACTIVE, ON_HOLD, CLOSED. Reason: it is already documented and enforced by a CHECK rule, and changing that rule means rebuilding a table that other tables reference. See `docs/DATABASE_SCHEMA.md`.
3. **Incidents is a nested stack** (`src/app/incidents/`: list, new, `[id]`, `[id]/edit`, `[id]/link`), the same pattern as Victims, inside the existing headless tab and lock gate. It replaces the placeholder `src/app/incidents.tsx`, which must be deleted by hand when the ZIP is extracted over an older project.
4. **Status is changed only by an explicit action** on the details screen (choose, then press Update). The create and edit forms do not carry a status. Closing or reopening never touches victims.
5. **Linking uses the existing `incident_id` column.** `setVictimIncident` is one transaction that checks both records. The link picker offers only unassigned victims; moving a victim means removing it first, which asks for a second confirmation. Victims are never deleted by any incident action.
6. **Linked-victim counts and status counts come from SQL** (a subquery and a `GROUP BY`), never from cached or hardcoded numbers.
7. **Details screens that must refresh after their own actions use a `reload` counter in a normal `useEffect`.** A `useFocusEffect` callback whose only link to `reload` was its dependency list did not run again, because the React Compiler ignores a dependency that the body does not use (found in a browser test). Focus events just bump the counter.
8. **A shared `likePattern` helper** (in `src/data/validation.ts`) now serves victim and incident search.

## Phase 08 (sync)
1. **QR is for connecting, not for data.** It carries session id, sender id, local address and port, a one-time secret and an expiry. Records travel over the connection.
2. **Migration 3 adds only new tables** (device id, baseline, conflicts, history). Developer approved. Existing tables untouched.
3. **New packages, approved by the developer:** `@noble/ciphers` (XChaCha20-Poly1305; same author as `@noble/hashes` already used), `expo-camera` (~57.0.6, QR scanning, plugin in `app.json`), `qrcode-generator` (^2.0.4, pure JavaScript QR drawing).
4. **Encryption is application level**, key derived (HKDF) from the one-time secret that only travels in the QR code. TLS was not chosen because a self-signed certificate cannot be made on the phone with the current packages. No end-to-end claim.
5. **Rescuers travel with the records** (id, name, role, times) so authorship and foreign keys stay intact on the receiving phone. The device profile, PIN and SecureStore never travel.
6. **Decisions use content hashes and a per-peer baseline, never clocks.** Conflicts keep the local record and store the incoming one. Nothing is deleted; there are no tombstones.
7. **Transport behind interfaces** (`FrameListener`, `FrameConnector`). Expo Go cannot host a server socket, so the real transport needs a development build and a native TCP module; developer chose engine first, transport later. `getPhoneTransport()` returns `null` until then.
8. **Approve and start are one button** on the sender ("Approve and send").
9. **Transport: plain TCP with line framing, written against a small socket interface** so the same adapter runs on `react-native-tcp-socket` (phone) and Node's `net` (tests). Packages approved: `expo-dev-client`, `expo-network`, `react-native-tcp-socket`. Android package `com.cadem.app`, EAS development profile (APK). The development build is a separate app from Expo Go with its own storage.
10. **Two-way sync in one session (protocol 2).** The first design was one way and could not tell, at the original sender, that the other phone's edit was based on the sender's own version. Fix: both phones send and receive in one session, and every record travels with a base hint (the hash the sender last agreed on with the receiver). Either phone's own baseline or the sender's hint can serve as the common starting point. Conflicts keep the local version and are resolved by a person (Keep mine / Use theirs); baselines move on resolution. No schema change.
11. **Two-device tests.** The data layer is a singleton per process, so the tests bundle it twice (`tests/device/entry.ts`) to get two independent databases in one test process.
