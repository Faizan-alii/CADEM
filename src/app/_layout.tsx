import { useRouter } from "expo-router";
import { Tabs, TabList, TabSlot, TabTrigger } from "expo-router/ui";
import { useEffect } from "react";
import { StatusBar } from "expo-status-bar";
import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { configureNotifications, onNotificationOpened } from "@/alerts/notifications";
import { AuthProvider, useAuth } from "@/auth/AuthProvider";
import { CloudProvider } from "@/cloud/CloudProvider";
import { NavItem } from "@/components/NavItem";
import { useLayout } from "@/components/useLayout";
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
      return <RecoveryScreen onRetry={retry} reason={state.reason} detail={state.detail} />;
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
  const router = useRouter();
  const { navSideInset } = useLayout();

  // Show notifications while the app is open, and open the Alerts screen when one is tapped. The shell only exists while
  // the app is unlocked, so a tap on a locked phone first asks for the PIN.
  useEffect(() => {
    configureNotifications();
    return onNotificationOpened(() => router.navigate("/alerts"));
  }, [router]);

  return (
    <CloudProvider>
    <Tabs style={styles.root}>
      <TabSlot />
      <TabList
        style={[
          styles.bar,
          // On a tablet the navigation items stay in a centered group; the line above them still spans the screen.
          { paddingBottom: insets.bottom + sizing.navBottomGap, paddingHorizontal: navSideInset },
        ]}
      >
        <TabTrigger name="index" href="/" asChild>
          <NavItem label="Dashboard" icon="home-outline" />
        </TabTrigger>
        <TabTrigger name="victims" href="/victims" asChild>
          <NavItem label="Victims" icon="people-outline" />
        </TabTrigger>
        <TabTrigger name="incidents" href="/incidents" asChild>
          <NavItem label="Incidents" icon="flag-outline" />
        </TabTrigger>
        <TabTrigger name="inventory" href="/inventory" asChild>
          <NavItem label="Inventory" icon="cube-outline" />
        </TabTrigger>
        <TabTrigger name="sync" href="/sync" asChild>
          <NavItem label="Sync" icon="sync-outline" accessibilityLabel="Sync Center" />
        </TabTrigger>
        {/* Profile and Security are opened from the Dashboard, not from the bar, so their triggers are hidden. */}
        <TabTrigger name="profile" href="/profile" style={styles.hidden} />
        <TabTrigger name="security" href="/security" style={styles.hidden} />
        <TabTrigger name="alerts" href="/alerts" style={styles.hidden} />
        <TabTrigger name="reports" href="/reports" style={styles.hidden} />
        <TabTrigger name="backup" href="/backup" style={styles.hidden} />
        <TabTrigger name="cloud" href="/cloud" style={styles.hidden} />
      </TabList>
    </Tabs>
    </CloudProvider>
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
