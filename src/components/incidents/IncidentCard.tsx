import { Pressable, StyleSheet, Text, View } from "react-native";

import { IncidentStatusBadge } from "@/components/incidents/IncidentStatusBadge";
import { colors, incidentStatusColors, radius, sizing, spacing, typography } from "@/constants/theme";
import type { IncidentSummary } from "@/data/models";
import { formatTime } from "@/victims/format";

type IncidentCardProps = { incident: IncidentSummary; onPress: () => void };

// One row of the incident list. Nothing is shown that was not saved.
export function IncidentCard({ incident, onPress }: IncidentCardProps) {
  const linked =
    incident.victimCount === 0
      ? "No victims linked"
      : `${incident.victimCount} ${incident.victimCount === 1 ? "victim" : "victims"} linked`;
  return (
    <Pressable
      role="button"
      aria-label={`Open incident: ${incident.title}`}
      onPress={onPress}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
    >
      <View style={[styles.bar, { backgroundColor: incidentStatusColors[incident.status] }]} />
      <View style={styles.body}>
        <Text style={styles.title} numberOfLines={2}>
          {incident.title}
        </Text>
        <IncidentStatusBadge status={incident.status} />
        {incident.description ? (
          <Text style={styles.description} numberOfLines={2}>
            {incident.description}
          </Text>
        ) : null}
        <Text style={styles.line}>{linked}</Text>
        <Text style={styles.meta}>Updated {formatTime(incident.updatedAt)}</Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    minHeight: sizing.touchTarget,
    flexDirection: "row",
    backgroundColor: colors.surface,
    borderWidth: sizing.border,
    borderColor: colors.border,
    borderRadius: radius.md,
    overflow: "hidden",
  },
  pressed: { backgroundColor: colors.surfaceRaised, borderColor: colors.yellow },
  bar: { width: 8 },
  body: { flex: 1, gap: spacing.sm, padding: spacing.md },
  title: { ...typography.sectionTitle, color: colors.textPrimary },
  description: { ...typography.supporting, color: colors.textSecondary },
  line: { ...typography.supporting, color: colors.textSecondary },
  meta: { ...typography.meta, color: colors.textMuted },
});
