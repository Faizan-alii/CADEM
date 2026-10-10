# Phase Checklist

## Phase 00 — Environment audit: complete (report approved)

## Phase 01 — Project foundation

- [x] Expo SDK 57 + TypeScript project generated (sandbox)
- [x] Type check passes (sandbox, `tsc` exit 0)
- [x] Placeholder CADEM screen written
- [x] Docs created
- [x] Project placed at `E:\Projects\CADEM` and opened in VS Code (developer-reported)
- [x] Dependencies installed on the developer PC (after a clean `npm ci`)
- [x] `npx expo start` runs without blocking errors (developer-reported)
- [x] App opens on the Android phone via Expo Go (developer-reported)
- [x] Placeholder screen works on the phone (developer-reported, no screenshot)
- [ ] Git repository initialised, status reviewed, first commit approved by the developer


## Phase 02 — Design system, shell and navigation

Verified in the sandbox (see `docs/DEVELOPMENT_LOG.md`):
- [x] Design tokens centralized in `src/constants/theme.ts`
- [x] Reusable components created, only those the screens use
- [x] Dashboard and four placeholder screens exist and render
- [x] Bottom navigation opens each screen and shows the selected state (web test)
- [x] TypeScript check passes; Android bundle builds
- [x] Documentation updated; no dependencies added
- [x] No invented statistics or fake records

Still to do on the developer side:
- [ ] Run the Phase 02 app on the physical phone and check layout, nav bar and system bars
- [ ] Check the "Dashboard" nav label on the phone (narrow-screen risk)
- [ ] Git repository initialised and first commit approved

Not applicable: lint (no ESLint config in the project).
