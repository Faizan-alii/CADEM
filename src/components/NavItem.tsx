import { Pressable, type PressableProps, StyleSheet, Text, View } from "react-native";

import { colors, sizing, typography } from "@/constants/theme";

type NavItemProps = PressableProps & {
  label: string;
  // Provided by the tab trigger in the root layout.
  isFocused?: boolean;
};

// One item of the bottom navigation bar. Selected state = yellow bar + bold yellow
// label + raised background (not color alone).
export function NavItem({ label, isFocused = false, accessibilityLabel, ...rest }: NavItemProps) {
  return (
    <Pressable
      {...rest}
      role="tab"
      aria-label={accessibilityLabel ?? label}
      aria-selected={isFocused}
      style={[styles.item, isFocused && styles.itemSelected]}
    >
      <View style={[styles.bar, isFocused && styles.barSelected]} />
      <View style={styles.labelBox}>
        <Text
          style={[styles.label, isFocused && styles.labelSelected]}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.8}
        >
          {label}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  item: {
    flex: 1,
    minHeight: sizing.touchTarget,
    alignItems: "center",
    justifyContent: "flex-start",
    paddingHorizontal: 0,
  },
  itemSelected: { backgroundColor: colors.surfaceRaised },
  bar: { alignSelf: "stretch", height: sizing.indicator, backgroundColor: "transparent" },
  barSelected: { backgroundColor: colors.selected },
  labelBox: { flex: 1, justifyContent: "center", alignSelf: "stretch", alignItems: "center" },
  label: { ...typography.navLabel, color: colors.textMuted },
  labelSelected: { color: colors.yellow, fontWeight: "800" },
});
