import { ActivityIndicator, StyleSheet, Text, View } from "react-native";

import { Button } from "@/components/Button";
import { Screen } from "@/components/Screen";
import { ScreenHeading } from "@/components/ScreenHeading";
import { StatusIndicator } from "@/components/StatusIndicator";
import { colors, spacing, typography } from "@/constants/theme";

export function LoadingScreen() {
  return (
    <Screen standalone>
      <View style={styles.center}>
        <ActivityIndicator size="large" color={colors.yellow} />
        <Text style={styles.text}>Opening CADEM</Text>
      </View>
    </Screen>
  );
}

export function StorageErrorScreen({ onRetry }: { onRetry: () => void }) {
  return (
    <Screen standalone>
      <ScreenHeading eyebrow="CADEM" title="Storage problem" description="CADEM could not open its data on this device. Nothing was changed or deleted." />
      <StatusIndicator label="Storage could not be opened" variant="alert" />
      <Button label="Try again" onPress={onRetry} />
    </Screen>
  );
}

// Shown when a profile exists but its PIN data is missing or unreadable.
// There is no bypass: the app stays locked.
const REASON_TEXT = {
  missing: "No PIN data is stored for this profile.",
  unreadable: "PIN data is stored but is damaged.",
  storage: "The phone's secure storage could not be read.",
} as const;

export function RecoveryScreen({ onRetry, reason, detail }: { onRetry: () => void; reason?: keyof typeof REASON_TEXT; detail?: string }) {
  return (
    <Screen standalone>
      <ScreenHeading
        eyebrow="CADEM"
        title="PIN data unavailable"
        description="A profile exists on this device, but its PIN data cannot be read. The app stays locked to protect it."
      />
      <StatusIndicator label="Cannot verify your PIN" variant="alert" />
      {reason ? (
        <Text style={styles.text}>
          Cause: {REASON_TEXT[reason]}
          {detail ? ` (${detail})` : ""}
        </Text>
      ) : null}
      <Text style={styles.text}>
        First try again. If it keeps failing, the profile can only be reset by clearing CADEM data in Android settings
        (for a development build this means clearing the Expo Go app storage). That deletes the local profile.
      </Text>
      <Button label="Try again" onPress={onRetry} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: "center", justifyContent: "center", gap: spacing.md },
  text: { ...typography.supporting, color: colors.textSecondary },
});
