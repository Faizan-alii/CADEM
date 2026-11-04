# CADEM

**Context-Aware Disaster Emergency Mesh**: an offline-first Android app for emergency rescue teams.

**Status: Phase 08 in progress (the sync engine and the TCP transport code are built and tested on the PC; they have not run on a phone yet).** Phase 07 is complete: Inventory works: you can add, search, view and edit emergency supplies, and low-stock items are marked. Incident management works: you can create, search, filter, view and edit incidents, change their status, and link existing victims to them. Victim management (Phase 05), the profile and PIN lock, and the database work as before. The Sync tab has two-way sync (Start sync / Join sync) and a conflict review list; it needs the development build and has not been tested on two phones yet (see `docs/SYNC.md`). Everything is saved in the local SQLite database on the phone and needs no internet.

## Stack

Expo SDK 57, React Native 0.86, TypeScript, Expo Router, npm. SQLite (`expo-sqlite`) holds the profile and the operational tables, SecureStore holds the PIN verifier, PBKDF2 (`@noble/hashes`) hashes the PIN. Later phases: QR and local-network sync, NestJS, PostgreSQL.

## Run it (step by step)

**Before step 1 (Phase 06 only):** the old placeholder file `src\app\incidents.tsx` is replaced by the new folder `src\app\incidents\`. Extracting a ZIP never deletes old files, so **delete the old file** `E:\Projects\CADEM\src\app\incidents.tsx` by hand (in VS Code: right-click it, Delete). If both exist, the old placeholder wins and the Incidents tab shows no "Create Incident" button. Do not delete the `incidents` folder.


1. **Extract** the ZIP into `E:\Projects` so that `package.json` is directly inside `E:\Projects\CADEM` (not `E:\Projects\CADEM\CADEM`). Choose "Replace the files".
2. Open **PowerShell**: `cd E:\Projects\CADEM`, then `code .` to open VS Code.
3. In the VS Code terminal install the exact locked packages: `npm ci` (no new packages this phase, but it is the safe command)
4. Start the server: `npx expo start -c`
5. On your Android phone open **Expo Go** (same Wi-Fi as the PC) and scan the QR code.

## Emergency Overview (Phase 09)

The first tab now shows the situation at a glance: victims by triage (Immediate, Urgent, Delayed, Missing, Deceased), incidents by status, supplies that are low or out of stock, the latest created or changed records, and the sync status. Everything is read from this phone's own database, so it works without internet. Tap a figure to open the matching list (a triage or status tile opens that list already filtered); tap a recent entry to open the record. It refreshes when you come back to it, and with **Refresh now**. Details and limits: `docs/DASHBOARD.md`.

Try it: open the first tab (Dashboard); add a victim with triage Urgent and look again: Urgent goes up by one. Tap Urgent: the Victims list opens with the Urgent filter. Add a supply with quantity 0: Out of stock goes up. The Synchronization card says "No sync has been done on this phone yet" until a real sync finished.

## Sync Center (Phase 08, not finished)

Two-way sync between two phones over the same Wi-Fi, started by a QR code: both phones send and receive in one session, so a change made on either phone reaches the other (a change made on both is kept as a conflict for you to review). **What exists:** the sync engine, the encrypted protocol, the database tables (migration 3), the Start sync / Join sync screens and conflict review, all tested on the PC, including between two separate databases. **What is missing:** running it on phones. The connection between two phones needs a CADEM development build (a separate app made with EAS; Expo Go cannot host the connection), so in Expo Go the sync screens only say that. The TCP transport code exists and is tested on real sockets on one computer. Details, rules and limits: `docs/SYNC.md`.

After `git pull` / copying this version run `npm ci` (new packages: `@noble/ciphers`, `expo-camera`, `qrcode-generator`) and delete the old `src\app\sync.tsx` if it is still there. The database is upgraded to version 3 the first time the app starts; existing records are not touched.

## Inventory (Phase 07)

- **List**: all saved supplies in alphabetical order, each with quantity, unit, minimum stock and a **LOW STOCK** or **STOCK OK** label. Search looks at the supply name; spaces at the ends are ignored.
- **Low stock rule**: an item is low when its quantity is **equal to or below** its minimum stock.
- **Add / Edit**: name, unit, quantity and minimum stock are all required. Quantities are whole numbers (no decimals, no negatives). Editing changes the same record and refreshes the update time and the updater.
- **Duplicates**: the same name and unit (upper or lower case does not matter) cannot be saved twice. The app shows a message and changes nothing. The same name with another unit is allowed.
- There is no delete button on purpose.

### Try it on the phone (Inventory)

1. Open the **Inventory** tab: with no supplies it says "No supplies yet".
2. **Add Supply**: leave a field empty, then type `abc` or a decimal: you must see an error and nothing is saved. Then save "Bandages", unit "box", quantity 20, minimum 5: the details screen shows STOCK OK.
3. Add "Water", unit "pack", quantity 3, minimum 10: the list shows LOW STOCK. Try the same name and unit again: it is refused.
4. Open an item, **Edit supply**, change the quantity to equal the minimum: it becomes LOW STOCK. Go back: the list shows the new value.
5. Search part of a name; search something that does not exist ("No matching items").
6. Airplane mode on, close and reopen the app: the supplies are still there.

## Incident management (Phase 06)

Open the **Incidents** tab. What you can do:

- **Create Incident**: a title (required) and a description (optional). A new incident starts as **Open**. The reporter is the local profile.
- **List**: open and in-progress incidents first, closed ones last. The filter buttons show real counts. Search looks at the title and the description; spaces at the ends are ignored; search and the status filter work together. Each card shows the status as a word, a short description and how many victims are linked.
- **Details**: tap an incident. **Edit incident** changes the title and description (the ID, creation time and status stay). **Change status** lets you pick Open, In progress or Closed and press Update. Closing sets a closed time, reopening clears it. Closing an incident never deletes or changes its victims.
- **Link a victim**: on the incident details press **Link a victim**, pick a victim that is not in any incident yet, then confirm. The linked victims are listed on the incident. **Remove from incident** asks for a second confirmation and only removes the link; the victim record is kept. To move a victim to another incident, remove it from the first one, then link it again.
- A victim never needs an incident. There is no delete button for incidents on purpose.

### Try it on the phone

1. Open the **Incidents** tab. With no incidents you see "No incidents yet".
2. Press **Create Incident**, then **Save incident** with the title empty: you see an error.
3. Enter a title and a description, save. You land on the details with "Incident saved on this phone." and the status OPEN.
4. Press **Edit incident**, change the title, save. Press **Change status**, choose In progress, press Update; then Closed (a Closed time appears); then Open (it disappears).
5. Create two more incidents. Check the order and the counts on the filter buttons. Use the filter buttons, the search box (try a word from a description), and both together.
6. Register two or three victims in the **Victims** tab first. Then open an incident, press **Link a victim**, pick one, confirm. Check the linked count on the incident and on the list card.
7. Press **Remove from incident**, press Cancel (still linked), then remove and confirm (the victim is not deleted, check the Victims tab).
8. Close an incident that has victims: they stay linked and stay in the Victims tab.
9. In **Victims > Add victim**, the optional **Incident** field lists existing incidents. Pick one and save: the victim appears on that incident. Press **Clear incident** to go back to none. With no incidents, the form says so and saves normally.
9. Turn on airplane mode and repeat steps 3 to 7. Then close Expo Go completely, open the app, unlock: everything is still there.
10. Try the Android back button on each Incidents screen.

**Reload tip:** after replacing files, restart the server with `npx expo start -c` and also reload the app on the phone (close Expo Go completely and scan the QR code again). The phone keeps the old app code until you do.

## Victim management (Phase 05)

Open the **Victims** tab. What you can do:

- **Add Victim**: name or temporary label (required), triage priority (required, you must choose it), record status, age and notes (optional). Triage priority is always chosen by the rescuer; the app never picks it.
- **List**: most urgent first (Immediate, Urgent, Delayed, Deceased), newest first inside a group. The filter buttons show real counts from the database.
- **Search**: type part of a name; spaces at the start or end are ignored. Search and the priority filter work together.
- **Details**: tap a record. Use **Edit victim** to change its fields, or **Change triage priority** to pick a new priority and press Update.
- Triage priority (how urgent, or Missing / Deceased) and record status (where the case stands) are two separate fields. A DECEASED record cannot be "In care". A **MISSING** record (the person has not been found) can only be "Registered" or "Closed"; when the person is found, change the triage priority to a real category.
- **Area** (optional): where the person was found, or last seen if missing (up to 80 characters). It is shown on the list, the details and is kept when records are synced.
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
2. On the Dashboard press "Open profile". The "Local database" row must say **Schema version 4, foreign keys on**.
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

- `src/app/`: screens and routes; `_layout.tsx` holds the lock gate and the app shell; `sync/` has the Sync Center screens; `victims/`, `incidents/` and `inventory/` have the list, create, details and edit screens (incidents also has the link-a-victim screen).
- `src/sync/`: sync records and hashing, manifest and batches, decision rule and plan, importer, encryption, sessions, transport interfaces. `src/data/syncRepository.ts`: sync tables.
- `src/victims/`, `src/incidents/`, `src/inventory/`: form rules (and time formatting) for the Victims and Incidents screens.
- `src/auth/`: PIN and profile rules (`authService.ts`), React wrapper (`AuthProvider.tsx`), validation.
- `src/security/`: PIN hashing and storage (SecureStore).
- `src/data/`: database, schema and migrations, models, repositories. See `docs/DATABASE_SCHEMA.md`.
- `tests/`: database and auth tests (`npm run test:db`).
- `src/components/`, `src/screens/`, `src/constants/`: UI building blocks, setup and lock screens, design tokens and policy values.
- `docs/`: database schema, security notes, design system, architecture decisions, setup, development log, phase checklist, project state.

## Removed files

Phase 08 replaces the placeholder `src/app/sync.tsx` with the `src/app/sync/` folder; delete the old file by hand if it is still there. Phase 07 replaces the placeholder `src/app/inventory.tsx` with the `src/app/inventory/` folder. If you copy this project over an older one by hand, delete the old `inventory.tsx` yourself, otherwise it hides the new screens.

## Next: finish Phase 08 (transport), then Phase 09 (not started).
