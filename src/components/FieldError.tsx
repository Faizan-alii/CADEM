import { StyleSheet, Text, View } from "react-native";

import { colors, sizing, spacing, typography } from "@/constants/theme";

// Error line: red bar plus white text, so it is not color-only.
export function FieldError({ message }: { message: string }) {
  return (
    <View style={styles.row} aria-live="polite">
      <View style={styles.marker} />
      <Text style={styles.text}>{message}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "stretch", gap: spacing.sm },
  marker: { width: sizing.indicator, backgroundColor: colors.red, borderRadius: 2 },
  text: { ...typography.supporting, color: colors.textPrimary, flexShrink: 1 },
});
