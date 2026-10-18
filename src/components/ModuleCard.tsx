import { type Href, useRouter } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { colors, radius, sizing, spacing, typography } from "@/constants/theme";

type ModuleCardProps = {
  title: string;
  description: string;
  href: Href;
  // Shown under the description. Defaults to "Not yet implemented".
  statusText?: string;
};

// Dashboard entry that opens a module. Whole card is the touch target.
export function ModuleCard({ title, description, href, statusText = "Not yet implemented" }: ModuleCardProps) {
  const router = useRouter();

  return (
    <Pressable
      role="button"
      aria-label={`Open ${title}. ${description}`}
      onPress={() => router.navigate(href)}
      style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
    >
      <View style={styles.text}>
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.description}>{description}</Text>
        <Text style={styles.meta}>{statusText}</Text>
      </View>
      <Text style={styles.open}>Open</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    minHeight: sizing.touchTarget,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    backgroundColor: colors.surface,
    borderWidth: sizing.border,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  cardPressed: { backgroundColor: colors.surfaceRaised, borderColor: colors.yellow },
  text: { flex: 1, gap: spacing.xs },
  title: { ...typography.sectionTitle, color: colors.textPrimary },
  description: { ...typography.supporting, color: colors.textSecondary },
  meta: { ...typography.meta, color: colors.textMuted },
  open: { ...typography.buttonLabel, color: colors.yellow },
});
