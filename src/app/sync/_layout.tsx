import { Stack } from "expo-router";

import { colors } from "@/constants/theme";

// Sync Center has its own small stack: the start screen, Send Data and Receive Data. The lock gate in
// the root layout still wraps it, so none of these screens exist while the app is locked.
export default function SyncLayout() {
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }} />;
}
