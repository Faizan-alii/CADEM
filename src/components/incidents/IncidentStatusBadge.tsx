import { StyleSheet, Text, View } from "react-native";

import { colors, incidentStatusColors, radius, sizing, spacing, typography } from "@/constants/theme";
import { INCIDENT_STATUS_LABELS, type IncidentStatus } from "@/data/models";

// Incident status as a colored square plus the status name in text.
export function IncidentStatusBadge({ status }: { status: IncidentStatus }) {
  const color = incidentStatusColors[status];
  return (
    <View style={[styles.badge, { borderColor: color }]} accessible aria-label={`Incident status ${INCIDENT_STATUS_LABELS[status]}`}>
      <View style={[styles.marker, { backgroundColor: color }]} />
      <Text style={styles.text}>{INCIDENT_STATUS_LABELS[status].toUpperCase()}</Text>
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
