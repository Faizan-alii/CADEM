import { useRouter } from "expo-router";
import { StyleSheet, Text, View } from "react-native";

import { useAuth } from "@/auth/AuthProvider";
import { Button } from "@/components/Button";
import { Screen } from "@/components/Screen";
import { ScreenHeading } from "@/components/ScreenHeading";
import { SectionHeading } from "@/components/SectionHeading";
import { StatusIndicator } from "@/components/StatusIndicator";
import { ModuleCard } from "@/components/ModuleCard";
import { colors, radius, sizing, spacing, typography } from "@/constants/theme";

export default function Dashboard() {
  const { state, lock } = useAuth();
  const router = useRouter();
  const profile = state.status === "unlocked" ? state.profile : null;

  return (
    <Screen>
      <ScreenHeading
        eyebrow="CADEM"
        title="Dashboard"
        description="Context-Aware Disaster Emergency Mesh: an offline-first app for rescue teams working without internet."
      />
      <StatusIndicator label="Built for offline use. Storage and sync are not built yet." />
      {profile ? (
        <View style={styles.rescuer}>
          <Text style={styles.rescuerLabel}>Local profile on this device</Text>
          <Text style={styles.rescuerName}>{profile.displayName}</Text>
          {profile.role ? <Text style={styles.rescuerRole}>{profile.role}</Text> : null}
          <Button label="Open profile" onPress={() => router.navigate("/profile")} />
          <Button label="Lock app" variant="secondary" onPress={lock} />
        </View>
      ) : null}
      <SectionHeading title="Modules" />
      <ModuleCard
        title="Victims"
        description="Record victims and assign triage status."
        href="/victims"
        statusText="Ready to use"
      />
      <ModuleCard
        title="Incidents"
        description="Log emergency incidents and their status."
        href="/incidents"
        statusText="Ready to use"
      />
      <ModuleCard
        title="Inventory"
        description="Track emergency supplies and stock."
        href="/inventory"
        statusText="Ready to use"
      />
      <ModuleCard
        title="Sync Center"
        description="Copy records to another CADEM phone over the same Wi-Fi."
        href="/sync"
        statusText="Needs a development build"
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  rescuer: {
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderWidth: sizing.border,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  rescuerLabel: { ...typography.meta, color: colors.textMuted },
  rescuerName: { ...typography.sectionTitle, color: colors.textPrimary },
  rescuerRole: { ...typography.supporting, color: colors.textSecondary },
});
