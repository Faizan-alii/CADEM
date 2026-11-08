# CADEM Design System

All visual values live in one file: `src/constants/theme.ts`. Components never hard-code colors, sizes or text styles.

## Tokens

- **colors**: brand (`black #000000`, `yellow #FFCC00`, `red #FF3333`), surfaces (`background`, `surface #111111`, `surfaceRaised #1C1C1C`), text (`textPrimary`, `textSecondary`, `textMuted`, `textOnYellow`), lines and states (`border`, `separator`, `disabledText`, `disabledSurface`, `focus`, `selected`).
- **spacing**: xs 4, sm 8, md 16, lg 24, xl 32.
- **radius**: sm 8, md 12, lg 16.
- **sizing**: `touchTarget` 64, `indicator` 4, `border` 2.
- **typography**: screenTitle 32, sectionTitle 22, body 18, supporting 16, buttonLabel 18, meta 14, navLabel 13.

## Color rules

- Black is the base. Yellow marks emphasis, the selected navigation item and primary calls to action.
- Red is only for a real alert state (currently: "Synchronization is not available yet"). It is never decoration.
- Meaning is never carried by color alone: every status has a text label, and the selected nav item also has a bar and bold label.

## Contrast (WCAG ratios, computed from the exact colors)

| Foreground on background | Ratio | Result |
|---|---|---|
| White on black | 21.00:1 | passes 7:1 |
| White on surface / raised | 18.88:1 / 17.04:1 | passes |
| textSecondary on black / surface | 14.88:1 / 13.38:1 | passes |
| textMuted on black / surface / raised | 10.02:1 / 9.01:1 / 8.13:1 | passes |
| Yellow on black / surface / raised | 13.89:1 / 12.49:1 / 11.27:1 | passes |
| Black on yellow | 13.89:1 | passes |
| Border #666666 on black (not text) | 3.66:1 | meets the 3:1 guideline for UI lines |
| Red #FF3333 on black | 5.77:1 | **exception**: below 7:1, so red is used only as a marker (dot or border), never for body text |
| White on red | 3.64:1 | **exception**: red is never used as a text background |
| disabledText #7A7A7A on black | 4.89:1 | **exception**: disabled text is intentionally lower contrast; no disabled control exists yet |

## Components (`src/components/`)

- `Screen`: safe area (top and sides), vertical scrolling, standard padding.
- `ScreenHeading`, `SectionHeading`: titles (exposed as headings for screen readers).
- `StatusIndicator`: marker plus text, variants `info` (yellow) and `alert` (red).
- `EmptyState`: dashed box with a title and message.
- `ModuleCard`: dashboard entry, whole card is a 64 dp+ touch target.
- `ModulePlaceholder`: Screen + heading + status + empty state for modules that are not built yet.
- `NavItem`: one bottom-navigation item (64 dp touch target).
- `Button`: primary (yellow) and secondary (outline), 64 dp tall, shows "Working..." and ignores taps while busy.
- `TextField`: label, helper text and error. An error is a red bar plus white text, never red text.
- `PinField`: masked numeric `TextField` that keeps digits only.

`Screen` gained `standalone` (protects the bottom edge when no nav bar is shown) and `keyboardAware`. Not created on purpose: icons.

## Phase 05 additions

- `triageColors` in `theme.ts`: IMMEDIATE red, URGENT orange `#FF8A00`, DELAYED yellow, MISSING light blue `#6EB3FF` (not a severity level: the person has not been found), DECEASED grey. A category is always shown with its name in text; the color is only a marker (dot, card bar, border). Marker colors are not used as text colors. Orange on black is about 8.9:1 and grey about 10:1; red is 5.77:1, the same documented exception as before (marker only).
- `ChoiceGroup`: row of exclusive choices (radio buttons). The selected one has a thick yellow border, a check mark and a bold label. 64 dp tall on forms, 48 dp for filters.
- `TriageBadge`: marker plus the category in capital letters. `VictimCard`: list row with a colored bar, name, badge, status, age if known, updated time.
- `FieldError` (shared error line), and `TextField` now supports multiline notes.

## Phase 06 additions

- `incidentStatusColors` in `theme.ts`: OPEN yellow, IN_PROGRESS orange, CLOSED grey. The marker is a square (triage markers are circles) and the status name is always written next to it.
- `IncidentStatusBadge`, `IncidentCard` (colored bar, title, badge, short description, linked-victim count, updated time), `IncidentForm` (title and description; the status is changed on the details screen), `LinkedVictimRow` (victim with a two-step "Remove from incident").
- Reused as they were: `ChoiceGroup` (filters and the status chooser), `TextField`, `Button`, `StatusIndicator`, `EmptyState`, `VictimCard` (link picker).

## Responsive layout (tablet and landscape)

Only the arrangement changes with the screen width; type sizes, touch targets (64 dp, 72 dp navigation), colors and wording never change. Content is a centered column of at most 900 dp (`CONTENT_MAX_WIDTH`). Bottom navigation items share at most 720 dp, centered. From 720 dp width card lists use two columns (`CardGrid`); below that, one column exactly as on a phone. Rules live in `src/components/useLayout.ts`.
