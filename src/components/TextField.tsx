import { useState } from "react";
import { StyleSheet, Text, TextInput, type TextInputProps, View } from "react-native";

import { colors, radius, sizing, spacing, typography } from "@/constants/theme";

export type TextFieldProps = Omit<TextInputProps, "style"> & {
  label: string;
  helper?: string;
  error?: string | null;
};

// Labelled text input. Errors show a red marker plus white text, so they are not color-only.
export function TextField({ label, helper, error, onFocus, onBlur, ...inputProps }: TextFieldProps) {
  const [focused, setFocused] = useState(false);
  const borderColor = error ? colors.red : focused ? colors.focus : colors.border;

  return (
    <View style={styles.container}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        {...inputProps}
        aria-label={label}
        aria-invalid={Boolean(error)}
        placeholderTextColor={colors.textMuted}
        onFocus={(event) => {
          setFocused(true);
          onFocus?.(event);
        }}
        onBlur={(event) => {
          setFocused(false);
          onBlur?.(event);
        }}
        style={[styles.input, { borderColor }]}
      />
      {helper && !error ? <Text style={styles.helper}>{helper}</Text> : null}
      {error ? (
        <View style={styles.errorRow} aria-live="polite">
          <View style={styles.errorMarker} />
          <Text style={styles.errorText}>{error}</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: spacing.sm },
  label: { ...typography.supporting, fontWeight: "700", color: colors.textPrimary },
  input: {
    minHeight: sizing.touchTarget,
    backgroundColor: colors.surface,
    borderWidth: sizing.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    color: colors.textPrimary,
    fontSize: 20,
  },
  helper: { ...typography.meta, color: colors.textMuted },
  errorRow: { flexDirection: "row", alignItems: "stretch", gap: spacing.sm },
  errorMarker: { width: sizing.indicator, backgroundColor: colors.red, borderRadius: 2 },
  errorText: { ...typography.supporting, color: colors.textPrimary, flexShrink: 1 },
});
