# CADEM

**Context-Aware Disaster Emergency Mesh** — an offline-first Android application for emergency rescue teams.

Status: Phase 01 foundation only (Expo + React Native + TypeScript project with a placeholder screen). No application features are implemented yet.

## Stack (Phase 01)

- Expo SDK 57, React Native 0.86, TypeScript, Expo Router
- Planned for later phases (not installed yet): SQLite, QR/local-network sync, NestJS, PostgreSQL

## Run locally

Requires Node.js 22.13 or newer and npm. From the project root:

```powershell
npm install
npx expo start
```

Open Expo Go on your Android phone (same Wi-Fi as the PC) and scan the QR code.
See `docs/DEVELOPMENT_SETUP.md` for details and troubleshooting.

## Layout

- `src/app/` — screens and routes (Expo Router)
- `src/constants/` — shared constants (brand colors)
- `assets/` — images and icons from the Expo template
- `docs/` — setup notes, development log, phase checklist
