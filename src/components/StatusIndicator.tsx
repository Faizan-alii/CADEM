import { StyleSheet, Text, View } from "react-native";

import { colors, radius, sizing, spacing, typography } from "@/constants/theme";

type StatusIndicatorProps = {
  label: string;
  // "info" = yellow marker, "alert" = red marker. The text always states the status,
  // so meaning never depends on color alone.
  variant?: "info" | "alert";
};

export function StatusIndicator({ label, variant = "info" }: StatusIndicatorProps) {
  const markerColor = variant === "alert" ? colors.red : colors.yellow;
  return (
    <View style={[styles.container, { borderColor: markerColor }]} accessible accessibilityLabel={label}>
      <View style={[styles.marker, { backgroundColor: markerColor }]} />
      <Text style={styles.label}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: spacing.sm,
    borderWidth: sizing.border,
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  marker: { width: 12, height: 12, borderRadius: 6 },
  label: { ...typography.supporting, fontWeight: "700", color: colors.textPrimary, flexShrink: 1 },
});
