import { Tabs, TabList, TabSlot, TabTrigger } from "expo-router/ui";
import { StatusBar } from "expo-status-bar";
import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { NavItem } from "@/components/NavItem";
import { colors, sizing } from "@/constants/theme";

// Application shell: current screen on top, bottom navigation bar below.
// Uses Expo Router's headless tabs so the bar can follow the CADEM design system.
export default function RootLayout() {
  const insets = useSafeAreaInsets();

  return (
    <View style={styles.root}>
      <StatusBar style="light" />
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
        </TabList>
      </Tabs>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  bar: {
    backgroundColor: colors.background,
    borderTopWidth: sizing.border,
    borderTopColor: colors.border,
  },
});
