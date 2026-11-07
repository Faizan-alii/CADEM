import { Ionicons } from "@expo/vector-icons";
import { Pressable, type PressableProps, StyleSheet, Text, View } from "react-native";

import { colors, sizing, spacing, typography } from "@/constants/theme";

type IconName = keyof typeof Ionicons.glyphMap;

type NavItemProps = PressableProps & {
  label: string;
  // A familiar picture next to the word. The word is always shown too (an icon alone is never the only clue).
  icon?: IconName;
  // Provided by the tab trigger in the root layout.
  isFocused?: boolean;
};

// One item of the bottom navigation bar. Selected state = yellow bar + bold yellow
// label + raised background (not color alone). The whole item (full bar height, equal share of the width) is the
// touch area, so it is much larger than the picture and the word inside it.
export function NavItem({ label, icon, isFocused = false, accessibilityLabel, ...rest }: NavItemProps) {
  const tint = isFocused ? colors.yellow : colors.textMuted;
  return (
    <Pressable
      {...rest}
      role="tab"
      aria-label={accessibilityLabel ?? label}
      aria-selected={isFocused}
      style={[styles.item, isFocused && styles.itemSelected]}
    >
      <View style={[styles.bar, isFocused && styles.barSelected]} />
      <View style={styles.content}>
        {icon ? <Ionicons name={icon} size={24} color={tint} accessible={false} /> : null}
        <Text style={[styles.label, isFocused && styles.labelSelected]} numberOfLines={1} maxFontSizeMultiplier={1.3}>
          {label}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  item: {
    flex: 1,
    // Taller than the 48 dp Android minimum: these are the most used controls.
    minHeight: sizing.navItem,
    alignItems: "center",
    justifyContent: "flex-start",
  },
  itemSelected: { backgroundColor: colors.surfaceRaised },
  bar: { alignSelf: "stretch", height: sizing.indicator, backgroundColor: "transparent" },
  barSelected: { backgroundColor: colors.selected },
  content: { flex: 1, alignItems: "center", justifyContent: "center", gap: 2, paddingHorizontal: spacing.xs },
  label: { ...typography.navLabel, color: colors.textMuted },
  labelSelected: { color: colors.yellow, fontWeight: "800" },
});
