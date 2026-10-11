# CADEM

**Context-Aware Disaster Emergency Mesh**: an offline-first Android app for emergency rescue teams.

**Status: Phase 03.** Local rescuer profile and PIN lock work offline. Victims, Incidents, Inventory and Sync Center are still placeholders. No data other than the profile is stored, and nothing is sent over the internet.

## Stack

Expo SDK 57, React Native 0.86, TypeScript, Expo Router, npm. SQLite (`expo-sqlite`) holds the profile, SecureStore holds the PIN verifier, PBKDF2 (`@noble/hashes`) hashes the PIN. Later phases: QR and local-network sync, NestJS, PostgreSQL.

## Run it (step by step)

1. **Extract** the ZIP into `E:\Projects` so that `package.json` is directly inside `E:\Projects\CADEM` (not `E:\Projects\CADEM\CADEM`). Choose "Replace the files".
2. Open **PowerShell**: `cd E:\Projects\CADEM`, then `code .` to open VS Code.
3. In the VS Code terminal install the exact locked packages (new packages were added this phase): `npm ci`
4. Start the server: `npx expo start -c`
5. On your Android phone open **Expo Go** (same Wi-Fi as the PC) and scan the QR code.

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
- A forgotten PIN cannot be recovered. The only reset is clearing the app storage in Android settings, which deletes the local profile and all local data. Use a test device.
- The profile is a local device profile, not a verified rescuer account.

## Layout

- `src/app/`: screens and routes; `_layout.tsx` holds the lock gate and the app shell.
- `src/auth/`: PIN and profile rules (`authService.ts`), React wrapper (`AuthProvider.tsx`), validation.
- `src/security/`, `src/data/`: PIN hashing and storage, SQLite database and profile table.
- `src/components/`, `src/screens/`, `src/constants/`: UI building blocks, setup and lock screens, design tokens and policy values.
- `docs/`: security notes, design system, architecture decisions, setup, development log, phase checklist, project state.

## Next: Phase 04, local database for victims, incidents and inventory.
