# CADEM

**Context-Aware Disaster Emergency Mesh**: an offline-first Android app for emergency rescue teams.

**Status: Phase 05.** Victim management and rapid triage work: you can register, search, filter, view and edit victims, and set their triage priority. Everything is saved in the local SQLite database on the phone and needs no internet. Incidents, Inventory and Sync Center are still placeholder screens. The profile, PIN lock and database from earlier phases work as before.

## Stack

Expo SDK 57, React Native 0.86, TypeScript, Expo Router, npm. SQLite (`expo-sqlite`) holds the profile and the operational tables, SecureStore holds the PIN verifier, PBKDF2 (`@noble/hashes`) hashes the PIN. Later phases: QR and local-network sync, NestJS, PostgreSQL.

## Run it (step by step)

1. **Extract** the ZIP into `E:\Projects` so that `package.json` is directly inside `E:\Projects\CADEM` (not `E:\Projects\CADEM\CADEM`). Choose "Replace the files".
2. Open **PowerShell**: `cd E:\Projects\CADEM`, then `code .` to open VS Code.
3. In the VS Code terminal install the exact locked packages: `npm ci` (no new packages this phase, but it is the safe command)
4. Start the server: `npx expo start -c`
5. On your Android phone open **Expo Go** (same Wi-Fi as the PC) and scan the QR code.

## Victim management (Phase 05)

Open the **Victims** tab. What you can do:

- **Add Victim**: name or temporary label (required), triage priority (required, you must choose it), record status, age and notes (optional). Triage priority is always chosen by the rescuer; the app never picks it.
- **List**: most urgent first (Immediate, Urgent, Delayed, Deceased), newest first inside a group. The filter buttons show real counts from the database.
- **Search**: type part of a name; spaces at the start or end are ignored. Search and the priority filter work together.
- **Details**: tap a record. Use **Edit victim** to change its fields, or **Change triage priority** to pick a new priority and press Update.
- Triage priority (how urgent) and record status (where the case stands) are two separate fields. A DECEASED record cannot be "In care".
- There is no delete button on purpose: emergency records should not disappear by accident.

### Try it on the phone

1. Unlock the app and open the **Victims** tab. With no records you see "No victims registered yet".
2. Press **Add Victim**, press **Save victim** with nothing filled in: you see errors for the name and the priority.
3. Fill in a name, choose a priority, save. You land on the details screen with "Victim saved on this phone."
4. Add two or three more with different priorities. Check the order, the counts on the filter buttons, and that each card shows the priority as a word as well as a color.
5. Type part of a name in the search box; press a priority filter; use both together; clear the search.
6. Open a record, press **Edit victim**, change the age, save. Open **Change triage priority**, choose another one, press **Update priority**.
7. Turn on airplane mode and repeat steps 3 to 6: everything still works.
8. Close Expo Go completely, open the app again, unlock: the records are still there.

## Check the database on the phone (Phase 04)

1. Start the app and unlock it as usual. Your profile must still be there; you do not need to create it again. The database upgrades itself on the first start.
2. On the Dashboard press "Open profile". The "Local database" row must say **Schema version 2, foreign keys on**.
3. If instead you see the "Storage problem" screen, send a screenshot. Nothing was deleted; the upgrade is all-or-nothing.

## Run the database tests (on your PC)

In the VS Code terminal: `npm run test:db`. It checks the tables, rules, saving and reading, restarts, and the upgrade from the Phase 03 database, and prints PASS or FAIL for each step. Needs Node 22.13 or newer. The small build tool it uses (esbuild) is installed by `npm ci`. It was written and passed on Linux. The first run on Windows failed because `npx` passes long arguments badly there, so the runner was rewritten to avoid the shell; it still needs a re-run on Windows. `npm run typecheck:tests` type-checks the tests.

## Try the Phase 03 features on the phone

- **First-time setup:** a fresh install shows "Set up your profile". Try an empty name, a short PIN, repeated digits (111111) and two different PINs: each shows an error. Then enter a name and a 6-digit PIN twice.
- **Unlock and lock:** press "Lock app" on the Dashboard. Enter a wrong PIN (message with tries left), then the right one. Switch to another app and come back: the PIN is asked again. Five wrong PINs start a waiting time (30 seconds first).
- **Restart:** close Expo Go completely and open the project again: the profile is still there and the lock screen asks for the PIN.
- **Profile:** Dashboard, "Open profile": edit the name or role and save. The Local ID and the created time do not change.
- **Change PIN:** on the profile screen enter the current PIN, then the new PIN twice. After that the old PIN must fail.
- **Offline:** switch on airplane mode and repeat unlock. Nothing needs the internet.
- **Speed:** creating a PIN, unlocking and changing the PIN should each take only a few seconds. If you already created a profile with the first Phase 03 ZIP, your next unlock is still slow once (about a minute) and then it upgrades itself. Or clear the Expo Go storage in Android settings (deletes the test profile) and set up again.

## If it fails

- Do not run `npm audit fix --force`. The "vulnerabilities" message after install can be ignored.
- Red error about invalid JSON or an "Unable to resolve" file inside `node_modules`: the install is damaged. Stop the server (Ctrl+C), run `npm ci` again, then `npx expo start -c`.
- Phone cannot connect: same Wi-Fi, do not turn the firewall off, try `npx expo start --tunnel`.
- Send the full error text or a screenshot when asking for help.

## Limits and recovery precautions

- The PIN is a barrier against casual access, not strong authentication. A 6-digit PIN can be guessed if someone copies the stored verifier from a compromised device. See `docs/SECURITY_NOTES.md`.
- A forgotten PIN cannot be recovered. The only reset is clearing the app storage in Android settings, which deletes the local profile, the whole database and all local data. Use a test device. Never clear Expo Go storage when the database holds data you need.
- The profile is a local device profile, not a verified rescuer account.

## Layout

- `src/app/`: screens and routes; `_layout.tsx` holds the lock gate and the app shell; `victims/` has the list, add, details and edit screens.
- `src/victims/`: form rules and time formatting for the Victims screens.
- `src/auth/`: PIN and profile rules (`authService.ts`), React wrapper (`AuthProvider.tsx`), validation.
- `src/security/`: PIN hashing and storage (SecureStore).
- `src/data/`: database, schema and migrations, models, repositories. See `docs/DATABASE_SCHEMA.md`.
- `tests/`: database and auth tests (`npm run test:db`).
- `src/components/`, `src/screens/`, `src/constants/`: UI building blocks, setup and lock screens, design tokens and policy values.
- `docs/`: database schema, security notes, design system, architecture decisions, setup, development log, phase checklist, project state.

## Next: Phase 06 (not started).
