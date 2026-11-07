import { Stack } from "expo-router";

import { colors } from "@/constants/theme";

// Security has its own small stack: settings and the audit history. The lock gate in the root layout wraps it.
export default function SecurityLayout() {
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }} />;
}
