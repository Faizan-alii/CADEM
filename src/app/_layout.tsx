import { Tabs, TabList, TabSlot, TabTrigger } from "expo-router/ui";
import { StatusBar } from "expo-status-bar";
import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AuthProvider, useAuth } from "@/auth/AuthProvider";
import { NavItem } from "@/components/NavItem";
import { colors, sizing } from "@/constants/theme";
import { LockScreen } from "@/screens/LockScreen";
import { LoadingScreen, RecoveryScreen, StorageErrorScreen } from "@/screens/StatusScreen";
import { SetupScreen } from "@/screens/SetupScreen";

export default function RootLayout() {
  return (
    <View style={styles.root}>
      <StatusBar style="light" />
      <AuthProvider>
        <AccessGate />
      </AuthProvider>
    </View>
  );
}

// Access control. The app shell (and every screen in it) is only rendered while the session is
// unlocked. In every other state a standalone screen is shown instead, so a locked user has no
// route, tab or back button that leads to protected content.
function AccessGate() {
  const { state, retry } = useAuth();

  switch (state.status) {
    case "loading":
      return <LoadingScreen />;
    case "error":
      return <StorageErrorScreen onRetry={retry} />;
    case "recovery":
      return <RecoveryScreen onRetry={retry} />;
    case "needs-setup":
      return <SetupScreen />;
    case "locked":
      return <LockScreen displayName={state.profile.displayName} />;
    case "unlocked":
      return <AppShell />;
  }
}

// Application shell: current screen on top, bottom navigation bar below.
// Uses Expo Router's headless tabs so the bar can follow the CADEM design system.
function AppShell() {
  const insets = useSafeAreaInsets();

  return (
    <Tabs style={styles.root}>
      <TabSlot />
      <TabList style={[styles.bar, { paddingBottom: insets.bottom }]}>
        <TabTrigger name="index" href="/" asChild>
          <NavItem label="Dashboard" />
        </TabTrigger>
        <TabTrigger name="victims" href="/victims" asChild>
          <NavItem label="Victims" />
        </TabTrigger>
        <TabTrigger name="incidents" href="/incidents" asChild>
          <NavItem label="Incidents" />
        </TabTrigger>
        <TabTrigger name="inventory" href="/inventory" asChild>
          <NavItem label="Inventory" />
        </TabTrigger>
        <TabTrigger name="sync" href="/sync" asChild>
          <NavItem label="Sync" accessibilityLabel="Sync Center" />
        </TabTrigger>
        {/* Profile and Security are opened from the Dashboard, not from the bar, so their triggers are hidden. */}
        <TabTrigger name="profile" href="/profile" style={styles.hidden} />
        <TabTrigger name="security" href="/security" style={styles.hidden} />
      </TabList>
    </Tabs>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  bar: {
    backgroundColor: colors.background,
    borderTopWidth: sizing.border,
    borderTopColor: colors.border,
  },
  hidden: { display: "none" },
});
