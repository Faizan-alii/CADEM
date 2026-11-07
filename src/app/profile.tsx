import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { useAuth } from "@/auth/AuthProvider";
import { Button } from "@/components/Button";
import { ProfileForm } from "@/components/profile/ProfileForm";
import { Screen } from "@/components/Screen";
import { ScreenHeading } from "@/components/ScreenHeading";
import { SectionHeading } from "@/components/SectionHeading";
import { colors, radius, sizing, spacing, typography } from "@/constants/theme";
import { getDatabaseStatus } from "@/data/database";

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={styles.rowValue} selectable>
        {value}
      </Text>
    </View>
  );
}

export default function Profile() {
  const { state, lock } = useAuth();
  const router = useRouter();
  const [databaseInfo, setDatabaseInfo] = useState("Checking...");

  // Shows that the local database opened, which schema version it has, and that foreign keys are on.
  useEffect(() => {
    getDatabaseStatus()
      .then((status) =>
        setDatabaseInfo(
          `Schema version ${status.schemaVersion}, foreign keys ${status.foreignKeysEnabled ? "on" : "OFF"}`,
        ),
      )
      .catch(() => setDatabaseInfo("Not available"));
  }, []);

  if (state.status !== "unlocked") return null; // the lock gate normally prevents this

  const { profile } = state;
  return (
    <Screen keyboardAware>
      <ScreenHeading
        title="Rescuer profile"
        description="This is a local profile stored only on this device. It is not a verified rescuer account."
      />
      <View style={styles.card}>
        <InfoRow label="Display name" value={profile.displayName} />
        <InfoRow label="Role" value={profile.role ?? "Not set"} />
        <InfoRow label="Local ID" value={profile.id} />
        <InfoRow label="Created (UTC)" value={profile.createdAt} />
        <InfoRow label="Last updated (UTC)" value={profile.updatedAt} />
        <InfoRow label="Local database" value={databaseInfo} />
      </View>
      <SectionHeading title="Edit profile" />
      <ProfileForm profile={profile} />
      <SectionHeading title="PIN and security" />
      <Button label="Open Security (change PIN, auto-lock, audit history)" variant="secondary" onPress={() => router.navigate("/security")} />
      <SectionHeading title="Lock" />
      <Button label="Lock app now" variant="secondary" onPress={lock} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: spacing.md,
    backgroundColor: colors.surface,
    borderWidth: sizing.border,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  row: { gap: spacing.xs },
  rowLabel: { ...typography.meta, color: colors.textMuted },
  rowValue: { ...typography.body, color: colors.textPrimary },
});
