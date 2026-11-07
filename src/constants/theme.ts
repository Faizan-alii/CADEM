// CADEM design tokens. Every color, size and text style lives here.
// Contrast ratios for these colors are documented in docs/DESIGN_SYSTEM.md.
import type { TextStyle } from "react-native";

export const colors = {
  // Brand
  black: "#000000",
  yellow: "#FFCC00",
  red: "#FF3333",
  // Surfaces
  background: "#000000",
  surface: "#111111",
  surfaceRaised: "#1C1C1C",
  // Text
  textPrimary: "#FFFFFF",
  textSecondary: "#D9D9D9",
  textMuted: "#B3B3B3",
  textOnYellow: "#000000",
  // Lines and states
  border: "#666666",
  separator: "#2E2E2E",
  disabledText: "#7A7A7A",
  disabledSurface: "#1C1C1C",
  focus: "#FFCC00",
  selected: "#FFCC00",
} as const;

// Triage category colors. A category is always shown with its text label as well; color alone
// never carries the meaning. DECEASED is neutral grey on purpose: it is a classification, not a level of alarm.
export const triageColors = {
  IMMEDIATE: colors.red,
  URGENT: "#FF8A00",
  DELAYED: colors.yellow,
  // Light blue: not a level of severity but "whereabouts unknown"; always shown with the word Missing.
  MISSING: "#6EB3FF",
  DECEASED: "#B3B3B3",
} as const;

// Incident status colors (shown as a square marker, never alone: the status name is always written).
export const incidentStatusColors = {
  OPEN: colors.yellow,
  IN_PROGRESS: "#FF8A00",
  CLOSED: "#B3B3B3",
} as const;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 16,
  lg: 24,
  xl: 32,
} as const;

export const radius = {
  sm: 8,
  md: 12,
  lg: 16,
} as const;

export const sizing = {
  // Minimum touch target for frequently used controls.
  touchTarget: 64,
  // Height of one bottom-navigation item (icon + label), above the system-bar padding.
  navItem: 72,
  // Extra space between the navigation items and the Android system navigation area.
  navBottomGap: 8,
  // Thickness of the selected-item bar and focus borders.
  indicator: 4,
  border: 2,
} as const;

export const typography = {
  screenTitle: { fontSize: 32, lineHeight: 40, fontWeight: "800" },
  sectionTitle: { fontSize: 22, lineHeight: 30, fontWeight: "700" },
  body: { fontSize: 18, lineHeight: 26, fontWeight: "400" },
  supporting: { fontSize: 16, lineHeight: 24, fontWeight: "400" },
  buttonLabel: { fontSize: 18, lineHeight: 24, fontWeight: "700" },
  meta: { fontSize: 14, lineHeight: 20, fontWeight: "600" },
  navLabel: { fontSize: 14, lineHeight: 18, fontWeight: "600" },
} as const satisfies Record<string, TextStyle>;
