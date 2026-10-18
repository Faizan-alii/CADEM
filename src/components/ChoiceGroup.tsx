import { Pressable, StyleSheet, Text, View } from "react-native";

import { FieldError } from "@/components/FieldError";
import { colors, radius, sizing, spacing, typography } from "@/constants/theme";

export type ChoiceOption<T extends string> = {
  value: T;
  label: string;
  // Small colored marker next to the label. The label text always states the choice.
  color?: string;
};

type ChoiceGroupProps<T extends string> = {
  label: string;
  options: readonly ChoiceOption<T>[];
  value: T | null;
  onChange: (value: T) => void;
  error?: string | null;
  disabled?: boolean;
  // Smaller buttons for filters; full-size (64 dp) for choices on forms.
  compact?: boolean;
  // Keep the label for screen readers only.
  hideLabel?: boolean;
};

// A row of mutually exclusive choices. The selected one has a thick yellow border, a check mark
// and a bold label (not color alone).
export function ChoiceGroup<T extends string>({
  label,
  options,
  value,
  onChange,
  error,
  disabled = false,
  compact = false,
  hideLabel = false,
}: ChoiceGroupProps<T>) {
  return (
    <View style={styles.container}>
      {hideLabel ? null : <Text style={styles.label}>{label}</Text>}
      <View role="radiogroup" aria-label={label} style={styles.options}>
        {options.map((option) => {
          const selected = option.value === value;
          return (
            <Pressable
              key={option.value}
              role="radio"
              aria-label={option.label}
              aria-checked={selected}
              aria-disabled={disabled}
              disabled={disabled}
              onPress={() => onChange(option.value)}
              style={({ pressed }) => [
                styles.option,
                compact ? styles.compact : styles.full,
                selected && styles.selected,
                pressed && !disabled && styles.pressed,
              ]}
            >
              {option.color ? <View style={[styles.dot, { backgroundColor: option.color }]} /> : null}
              <Text style={[styles.optionText, selected && styles.optionTextSelected]}>
                {selected ? "\u2713 " : ""}
                {option.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {error ? <FieldError message={error} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: spacing.sm },
  label: { ...typography.supporting, fontWeight: "700", color: colors.textPrimary },
  options: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  option: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderWidth: sizing.border,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
  },
  full: { minHeight: sizing.touchTarget, minWidth: 140 },
  compact: { minHeight: 48 },
  selected: { borderColor: colors.yellow, borderWidth: 3, backgroundColor: colors.surfaceRaised },
  pressed: { backgroundColor: colors.surfaceRaised },
  dot: { width: 14, height: 14, borderRadius: 7 },
  optionText: { ...typography.supporting, color: colors.textPrimary },
  optionTextSelected: { fontWeight: "800" },
});
