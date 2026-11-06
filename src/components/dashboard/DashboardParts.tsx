import { Pressable, StyleSheet, Text, View } from "react-native";

import { colors, radius, sizing, spacing, typography } from "@/constants/theme";
import type { RecentEntry } from "@/dashboard/summary";
import { formatTime } from "@/victims/format";

// Small building blocks of the dashboard. Every pressable one opens a screen that already exists.

// One key figure: the number, its name and a hint that it opens a list. `value` is null when the figure could not be
// read; the tile then says so instead of showing a wrong number. `color` only marks a figure that needs attention; the
// name is always written, so the meaning never depends on color alone.
export function MetricRow({ label, value, color, onPress }: { label: string; value: number | null; color?: string; onPress: () => void }) {
  const text = value === null ? "Not available" : String(value);
  return (
    <Pressable
      role="button"
      aria-label={`${label}: ${value === null ? "not available" : value}. Open list`}
      onPress={onPress}
      style={({ pressed }) => [styles.metric, color ? { borderColor: color } : null, pressed && styles.pressed]}
    >
      <Text style={[styles.metricValue, color ? { color } : null]}>{text}</Text>
      <Text style={styles.metricLabel}>{label}</Text>
      <Text style={styles.chevron} aria-hidden>
        ›
      </Text>
    </Pressable>
  );
}

// A condition that needs attention now. Shown only when the data says so; it names the problem and where to go.
export function AlertRow({ text, action, onPress }: { text: string; action: string; onPress: () => void }) {
  return (
    <Pressable
      role="button"
      aria-label={`Alert: ${text}. ${action}`}
      onPress={onPress}
      style={({ pressed }) => [styles.alert, pressed && styles.pressed]}
    >
      <Text style={styles.alertText}>
        <Text style={styles.alertTag}>ALERT  </Text>
        {text}
      </Text>
      <Text style={styles.alertAction}>{action} ›</Text>
    </Pressable>
  );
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

// A compact status line that opens the Sync Center.
export function SyncRow({ headline, detail, alert, onPress }: { headline: string; detail: string; alert: boolean; onPress: () => void }) {
  return (
    <Pressable
      role="button"
      aria-label={`Synchronization: ${headline}. ${detail}. Open Sync Center`}
      onPress={onPress}
      style={({ pressed }) => [styles.sync, alert && { borderColor: colors.red }, pressed && styles.pressed]}
    >
      <View style={styles.syncText}>
        <Text style={styles.recentTitle}>{headline}</Text>
        <Text style={styles.recentMeta}>{detail}</Text>
      </View>
      <Text style={styles.chevron} aria-hidden>
        ›
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  metric: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    minHeight: sizing.touchTarget,
    backgroundColor: colors.surface,
    borderWidth: sizing.border,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  metricValue: { ...typography.sectionTitle, color: colors.textPrimary, fontWeight: "800", minWidth: 56 },
  metricLabel: { ...typography.body, color: colors.textPrimary, flex: 1 },
  chevron: { ...typography.sectionTitle, color: colors.textMuted },
  alert: {
    gap: spacing.xs,
    minHeight: sizing.touchTarget,
    backgroundColor: colors.surface,
    borderWidth: 3,
    borderColor: colors.red,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  alertTag: { fontWeight: "800", color: colors.red },
  alertText: { ...typography.body, color: colors.textPrimary },
  alertAction: { ...typography.supporting, color: colors.yellow },
  pressed: { backgroundColor: colors.surfaceRaised, borderColor: colors.yellow },
  recent: {
    minHeight: sizing.touchTarget,
    justifyContent: "center",
    gap: spacing.xs,
    borderBottomWidth: sizing.border,
    borderBottomColor: colors.border,
    paddingVertical: spacing.sm,
  },
  recentTitle: { ...typography.body, color: colors.textPrimary, fontWeight: "700" },
  recentMeta: { ...typography.meta, color: colors.textMuted },
  sync: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: sizing.touchTarget,
    backgroundColor: colors.surface,
    borderWidth: sizing.border,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  syncText: { flex: 1, gap: spacing.xs },
});
