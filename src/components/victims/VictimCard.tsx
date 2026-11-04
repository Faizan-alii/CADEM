import { Pressable, StyleSheet, Text, View } from "react-native";

import { TriageBadge } from "@/components/victims/TriageBadge";
import { colors, radius, sizing, spacing, triageColors, typography } from "@/constants/theme";
import { VICTIM_STATUS_LABELS, type Victim } from "@/data/models";
import { formatTime } from "@/victims/format";

type VictimCardProps = { victim: Victim; onPress: () => void };

// One row of the victim list. Missing values are left out, never replaced by made-up ones.
export function VictimCard({ victim, onPress }: VictimCardProps) {
  const name = victim.label ?? "Unlabelled record";
  return (
    <Pressable
      role="button"
      aria-label={`Open record: ${name}`}
      onPress={onPress}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
    >
      <View style={[styles.bar, { backgroundColor: triageColors[victim.triagePriority] }]} />
      <View style={styles.body}>
        <Text style={[styles.name, victim.label === null && styles.unnamed]} numberOfLines={2}>
          {name}
        </Text>
        <TriageBadge priority={victim.triagePriority} />
        <Text style={styles.line}>
          Status: {VICTIM_STATUS_LABELS[victim.status]}
          {victim.ageYears !== null ? `  |  Age ${victim.ageYears}` : ""}
        </Text>
        {victim.area ? <Text style={styles.line}>Area: {victim.area}</Text> : null}
        <Text style={styles.meta}>Updated {formatTime(victim.updatedAt)}</Text>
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
  name: { ...typography.sectionTitle, color: colors.textPrimary },
  unnamed: { fontStyle: "italic", color: colors.textSecondary },
  line: { ...typography.supporting, color: colors.textSecondary },
  meta: { ...typography.meta, color: colors.textMuted },
});
