import { useState } from "react";
import { StyleSheet, Text, TextInput, type TextInputProps, View } from "react-native";

import { FieldError } from "@/components/FieldError";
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
        style={[styles.input, inputProps.multiline && styles.multiline, { borderColor }]}
      />
      {helper && !error ? <Text style={styles.helper}>{helper}</Text> : null}
      {error ? <FieldError message={error} /> : null}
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
  multiline: { minHeight: 120, textAlignVertical: "top", paddingVertical: spacing.md },
  helper: { ...typography.meta, color: colors.textMuted },
});
