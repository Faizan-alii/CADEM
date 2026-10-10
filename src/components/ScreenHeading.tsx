import { StyleSheet, Text, View } from "react-native";

import { colors, spacing, typography } from "@/constants/theme";

type ScreenHeadingProps = {
  title: string;
  description?: string;
  // Small label above the title, used for the CADEM brand line.
  eyebrow?: string;
};

export function ScreenHeading({ title, description, eyebrow }: ScreenHeadingProps) {
  return (
    <View style={styles.container}>
      {eyebrow ? <Text style={styles.eyebrow}>{eyebrow}</Text> : null}
      <Text style={styles.title} role="heading">
        {title}
      </Text>
      {description ? <Text style={styles.description}>{description}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: spacing.sm },
  eyebrow: { ...typography.meta, color: colors.yellow, letterSpacing: 2 },
  title: { ...typography.screenTitle, color: colors.textPrimary },
  description: { ...typography.body, color: colors.textSecondary },
});
