import { Stack } from "expo-router";

import { colors } from "@/constants/theme";

// Incidents has its own small stack: list, create, details, edit and link-a-victim. The lock gate in
// the root layout still wraps it, so none of these screens exist while the app is locked.
export default function IncidentsLayout() {
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }} />;
}
