# CADEM

**Context-Aware Disaster Emergency Mesh**: an offline-first Android app for emergency rescue teams.

**Status: Phase 02.** Design system, app shell and navigation are done. Every module screen is a placeholder. No data is stored, scanned or synchronized yet.

## Stack

Expo SDK 57, React Native 0.86, TypeScript, Expo Router, npm. Later phases will add SQLite, QR and local-network sync, NestJS and PostgreSQL (none are installed yet).

## Run it (step by step)

1. **Extract** the ZIP so that `package.json` is directly inside `E:\Projects\CADEM` (not `E:\Projects\CADEM\CADEM`).
2. Open **PowerShell**, then: `cd E:\Projects\CADEM` and `code .` to open the folder in VS Code.
3. In the VS Code terminal install the packages exactly as locked: `npm ci`
4. Start the server: `npx expo start`
5. On your Android phone open **Expo Go** (same Wi-Fi as the PC) and scan the QR code.

## If it fails

- Do not run `npm audit fix --force`. The "vulnerabilities" message after install can be ignored.
- Red error about invalid JSON or an "Unable to resolve" file inside `node_modules`: the install is damaged. Stop the server (Ctrl+C), run `npm ci` again, then `npx expo start -c`.
- Phone cannot connect: keep both on the same Wi-Fi, do not turn the firewall off, and try `npx expo start --tunnel`.
- Send the full error text or a screenshot when asking for help.

## What exists

- Dashboard with links to the modules.
- Placeholder screens (not implemented yet): Victims, Incidents, Inventory, Sync Center.
- Bottom navigation with a clear selected state.

## Layout

- `src/app/`: screens and routes (Expo Router), `_layout.tsx` is the app shell.
- `src/components/`: reusable UI components.
- `src/constants/theme.ts`: all design tokens.
- `docs/`: design system, architecture decisions, setup, development log, phase checklist.

## Next: Phase 03, Rescuer Profile and Offline Access.
