import { useWindowDimensions } from "react-native";

// Responsive rules (phone first, tablet and landscape supported). Only the arrangement changes on a wide screen: text sizes,
// touch targets (64 dp, 72 dp navigation items), colors and wording stay exactly the same as on a phone.

// Content never grows wider than this, so lines stay readable and controls stay close together on a tablet.
export const CONTENT_MAX_WIDTH = 900;
// The bottom navigation items share at most this width, centered, so they are not stretched across a tablet.
export const NAV_MAX_WIDTH = 720;
// From this screen width a list of cards uses two columns.
export const TWO_COLUMN_MIN_WIDTH = 720;

export type LayoutInfo = {
  width: number;
  columns: 1 | 2;
  // Space on each side of the navigation items so they stay within NAV_MAX_WIDTH.
  navSideInset: number;
};

export function layoutFor(width: number): LayoutInfo {
  return {
    width,
    columns: width >= TWO_COLUMN_MIN_WIDTH ? 2 : 1,
    navSideInset: width > NAV_MAX_WIDTH ? Math.floor((width - NAV_MAX_WIDTH) / 2) : 0,
  };
}

export function useLayout(): LayoutInfo {
  const { width } = useWindowDimensions();
  return layoutFor(width);
}
