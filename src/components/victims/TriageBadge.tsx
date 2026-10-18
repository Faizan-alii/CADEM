import { StyleSheet, Text, View } from "react-native";

import { colors, radius, sizing, spacing, triageColors, typography } from "@/constants/theme";
import { TRIAGE_LABELS, type TriagePriority } from "@/data/models";

// Triage category as colored marker plus the category name in text.
export function TriageBadge({ priority }: { priority: TriagePriority }) {
  const color = triageColors[priority];
  return (
    <View style={[styles.badge, { borderColor: color }]} accessible aria-label={`Triage priority ${TRIAGE_LABELS[priority]}`}>
      <View style={[styles.dot, { backgroundColor: color }]} />
      <Text style={styles.text}>{TRIAGE_LABELS[priority].toUpperCase()}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: spacing.sm,
    borderWidth: sizing.border,
    borderRadius: radius.sm,
    backgroundColor: colors.background,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
  },
  dot: { width: 12, height: 12, borderRadius: 6 },
  text: { ...typography.meta, color: colors.textPrimary, fontWeight: "800", letterSpacing: 1 },
});
