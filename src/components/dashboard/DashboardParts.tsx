import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { StatusIndicator } from "@/components/StatusIndicator";
import { colors, radius, sizing, spacing, typography } from "@/constants/theme";
import type { RecentEntry } from "@/dashboard/summary";
import { formatTime } from "@/victims/format";

// Small building blocks of the Emergency Overview. Every pressable one opens a screen that already exists.

export function DashboardCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle} accessibilityRole="header">
        {title}
      </Text>
      {children}
    </View>
  );
}

// A figure and its name. When `color` is given the border and the number use it; the name is always written, so the
// meaning never depends on color alone.
export function StatTile({
  label,
  value,
  color,
  onPress,
  hint,
}: {
  label: string;
  value: number;
  color?: string;
  onPress: () => void;
  hint?: string;
}) {
  return (
    <Pressable
      role="button"
      aria-label={`${label}: ${value}. ${hint ?? "Open"}`}
      onPress={onPress}
      style={({ pressed }) => [styles.tile, color ? { borderColor: color, borderWidth: 3 } : null, pressed && styles.pressed]}
    >
      <Text style={[styles.tileValue, color ? { color } : null]}>{value}</Text>
      <Text style={styles.tileLabel}>{label}</Text>
    </Pressable>
  );
}

export function TileGrid({ children }: { children: ReactNode }) {
  return <View style={styles.grid}>{children}</View>;
}

export function SectionProblem({ message }: { message: string }) {
  return <StatusIndicator label={`This section could not be read. ${message}`} variant="alert" />;
}

const ACTION_WORDS = { added: "Added", updated: "Updated", changed: "Added or updated" } as const;

export function RecentRow({ entry, onPress }: { entry: RecentEntry; onPress: () => void }) {
  return (
    <Pressable
      role="button"
      aria-label={`${entry.title}. ${ACTION_WORDS[entry.action]} ${formatTime(entry.updatedAt)}. Open`}
      onPress={onPress}
      style={({ pressed }) => [styles.recent, pressed && styles.pressed]}
    >
      <Text style={styles.recentTitle} numberOfLines={2}>
        {entry.title}
      </Text>
      <Text style={styles.recentMeta}>
        {ACTION_WORDS[entry.action]} {formatTime(entry.updatedAt)}
      </Text>
    </Pressable>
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
  cardTitle: { ...typography.sectionTitle, color: colors.textPrimary },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  tile: {
    flexGrow: 1,
    flexBasis: "47%",
    minHeight: sizing.touchTarget,
    justifyContent: "center",
    gap: spacing.xs,
    backgroundColor: colors.background,
    borderWidth: sizing.border,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  tileValue: { ...typography.sectionTitle, color: colors.textPrimary, fontWeight: "800" },
  tileLabel: { ...typography.supporting, color: colors.textSecondary },
  pressed: { backgroundColor: colors.surfaceRaised, borderColor: colors.yellow },
  recent: {
    minHeight: sizing.touchTarget,
    justifyContent: "center",
    gap: spacing.xs,
    backgroundColor: colors.background,
    borderWidth: sizing.border,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  recentTitle: { ...typography.body, color: colors.textPrimary, fontWeight: "700" },
  recentMeta: { ...typography.meta, color: colors.textMuted },
});
