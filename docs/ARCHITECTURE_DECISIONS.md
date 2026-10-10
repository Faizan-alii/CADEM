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
