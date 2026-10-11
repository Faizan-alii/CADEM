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

Checked on the developer side:
- [x] Phase 02 app runs on the physical phone (Expo Go). Developer screenshot of the Dashboard shows content clear of the status bar and the gesture bar, and the bottom nav fully visible. The other four screens were reported OK by the developer; no screenshots.
- [x] "Dashboard" nav label is fully visible on the developer phone (seen in the screenshot)
- Git: the developer uploads each finished phase to GitHub himself (not tracked here)

Not applicable: lint (no ESLint config in the project).

## Phase 03 — Rescuer profile, PIN, offline access

Verified in the sandbox (see `docs/DEVELOPMENT_LOG.md`):
- [x] First-run setup appears when no profile exists
- [x] Empty or invalid names and PINs rejected; mismatch rejected; nothing saved on invalid input
- [x] Profile and PIN verifier persisted; survive a restart (SQLite engine test, browser reload)
- [x] PIN not stored in plain text, not in logs, URLs or navigation parameters
- [x] Wrong PIN does not unlock; throttling persists across restart
- [x] Change PIN needs the current PIN; failed change keeps the old verifier
- [x] Locked users cannot reach protected screens (deep links and back button tested in the browser)
- [x] Profile edit validates and persists; id and created time stable; updated time moves
- [x] Manual lock and background lock work (browser)
- [x] Phase 02 navigation works after unlocking
- [x] TypeScript passes; Android bundle builds; no dependency beyond the four approved

Still to do on the developer side (phone):
- [ ] Setup, unlock, lock and restart on the phone with real SQLite and SecureStore
- [ ] Airplane-mode check of setup and unlock
- [ ] Switch to another app and back: PIN asked again
- [ ] Unlock, create PIN and change PIN each take only a few seconds on the phone (the first version took over a minute; now 1,500 iterations)
- [ ] Forms are usable with the Android keyboard open
- [ ] Upload the finished phase to GitHub

Not applicable: lint (no ESLint config).
