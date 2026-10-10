import { StyleSheet, Text, View } from "react-native";

import { colors, radius, sizing, spacing, typography } from "@/constants/theme";

type EmptyStateProps = { title: string; message: string };

export function EmptyState({ title, message }: EmptyStateProps) {
  return (
    <View style={styles.container}>
      <Text style={styles.title}>{title}</Text>
      <Text style={styles.message}>{message}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: spacing.sm,
    borderWidth: sizing.border,
    borderColor: colors.border,
    borderStyle: "dashed",
    borderRadius: radius.md,
    padding: spacing.lg,
  },
  title: { ...typography.sectionTitle, color: colors.textPrimary },
  message: { ...typography.supporting, color: colors.textMuted },
});
