# Development Log

## Phase 01 — Project foundation

Project generated and prepared outside the developer PC (in an assistant sandbox), then delivered as a zip.

Verified in the sandbox (not on the developer PC):
- `npm install` completed and produced `package-lock.json`
- `npx tsc --noEmit` exited with code 0
- `expo-doctor`: 19 of 21 checks passed; the 2 failures were network checks that could not reach the Expo API from the sandbox

Files changed from the template:
- `src/app/_layout.tsx` — plain Stack, no header, light status bar, black background
- `src/app/index.tsx` — CADEM placeholder screen
- `src/constants/colors.ts` — brand colors (new)
- `package.json` — removed the `reset-project` script
- `README.md` — replaced with CADEM readme
- `docs/` — setup, log, checklist (new)

No dependencies were added beyond the template's own.

Not yet verified (pending on the developer PC): `npm install`, `npx expo start`, opening the app on the phone, Git baseline.

## Phase 01 — update from the developer
After `npm ci` and `npx expo start -c`, the developer reported the Phase 01 app working on the phone via Expo Go. (Reported by the developer; no screenshot was provided.)

## Phase 02 — Design system, app shell and navigation

Scope: design tokens, reusable components, bottom navigation, Dashboard, and four placeholder module screens. No data, database, QR, sync or auth.

Changes:
- New `src/constants/theme.ts` (replaces `colors.ts`), `src/components/` (8 components), `docs/DESIGN_SYSTEM.md`, `docs/ARCHITECTURE_DECISIONS.md`.
- `src/app/_layout.tsx` now builds the shell with headless tabs; new routes `victims`, `incidents`, `inventory`, `sync`; `index` is the Dashboard.
- No dependencies added or changed; `package.json` and `package-lock.json` are byte-identical to Phase 01.

Tests actually run (in an assistant sandbox, NOT on the developer PC or phone):
- `npm ci` from the lockfile on a clean extraction of the final ZIP: passed.
- `npx tsc --noEmit`: exit code 0.
- `npx expo export --platform android` (Metro bundle): succeeded.
- `npx expo export --platform web` (static render): all 5 routes rendered with the expected text and no invented statistics.
- Headless Chromium on the web build at 360 px wide: each nav item and each Dashboard card opened the right screen, the selected tab was correct, no horizontal overflow, no clipped labels. Tab size 64 x 72.
- Bugs found and fixed by these tests: cards lost their styling inside `Link asChild`; nav label was clipped and not centered.
- Known limit: at 320 px wide the "Dashboard" label is clipped in the web render. On Android `adjustsFontSizeToFit` should shrink it, but this is unverified.
- Lint: not run (the project has no ESLint configuration and adding it would add dependencies).
- Physical Android phone: NOT tested for Phase 02 yet.
