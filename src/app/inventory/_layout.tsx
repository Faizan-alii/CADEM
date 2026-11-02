import { Stack } from "expo-router";

import { colors } from "@/constants/theme";

// Inventory has its own small stack: list, add, details and edit. The lock gate in the root layout
// still wraps it, so none of these screens exist while the app is locked.
export default function InventoryLayout() {
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }} />;
}
