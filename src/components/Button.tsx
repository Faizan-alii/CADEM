import { Pressable, type PressableProps, StyleSheet, Text } from "react-native";

import { colors, radius, sizing, spacing, typography } from "@/constants/theme";

type ButtonProps = Omit<PressableProps, "children" | "style"> & {
  label: string;
  variant?: "primary" | "secondary";
  // Shows "Working..." and blocks repeated taps while an action runs.
  busy?: boolean;
};

export function Button({ label, variant = "primary", busy = false, disabled, ...rest }: ButtonProps) {
  const inactive = Boolean(disabled) || busy;
  const primary = variant === "primary";

  return (
    <Pressable
      {...rest}
      role="button"
      aria-label={label}
      aria-disabled={inactive}
      aria-busy={busy}
      disabled={inactive}
      style={({ pressed }) => [
        styles.base,
        primary ? styles.primary : styles.secondary,
        pressed && !inactive && (primary ? styles.primaryPressed : styles.secondaryPressed),
        inactive && styles.disabled,
      ]}
    >
      <Text style={[styles.label, primary ? styles.primaryLabel : styles.secondaryLabel, inactive && styles.disabledLabel]}>
        {busy ? "Working..." : label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    minHeight: sizing.touchTarget,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.md,
    borderWidth: sizing.border,
    paddingHorizontal: spacing.lg,
  },
  primary: { backgroundColor: colors.yellow, borderColor: colors.yellow },
  primaryPressed: { backgroundColor: colors.textPrimary, borderColor: colors.textPrimary },
  secondary: { backgroundColor: "transparent", borderColor: colors.yellow },
  secondaryPressed: { backgroundColor: colors.surfaceRaised },
  disabled: { backgroundColor: colors.disabledSurface, borderColor: colors.border },
  label: { ...typography.buttonLabel, textAlign: "center" },
  primaryLabel: { color: colors.textOnYellow },
  secondaryLabel: { color: colors.yellow },
  disabledLabel: { color: colors.disabledText },
});
