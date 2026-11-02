import { StyleSheet, Text, View } from "react-native";

import { colors, radius, sizing, spacing, typography } from "@/constants/theme";

// Stock status as a colored square plus words, never color alone. Yellow, not red: a notice, not an alarm.
export function StockBadge({ low }: { low: boolean }) {
  const color = low ? colors.yellow : colors.border;
  const text = low ? "LOW STOCK" : "STOCK OK";
  return (
    <View style={[styles.badge, { borderColor: color }]} accessible aria-label={low ? "Low stock" : "Stock is above the minimum"}>
      <View style={[styles.marker, { backgroundColor: color }]} />
      <Text style={styles.text}>{text}</Text>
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
  marker: { width: 12, height: 12, borderRadius: 2 },
  text: { ...typography.meta, color: colors.textPrimary, fontWeight: "800", letterSpacing: 1 },
});
