import { StyleSheet, Text } from "react-native";

import { colors, typography } from "@/constants/theme";

export function SectionHeading({ title }: { title: string }) {
  return (
    <Text style={styles.title} role="heading">
      {title}
    </Text>
  );
}

const styles = StyleSheet.create({
  title: { ...typography.sectionTitle, color: colors.textPrimary },
});
