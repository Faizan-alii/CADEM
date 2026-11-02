import { Pressable, StyleSheet, Text, View } from "react-native";

import { StockBadge } from "@/components/inventory/StockBadge";
import { colors, radius, sizing, spacing, typography } from "@/constants/theme";
import { type Supply, isLowStock } from "@/data/models";

type SupplyCardProps = { supply: Supply; onPress: () => void };

// One row of the inventory list. Nothing is shown that was not saved.
export function SupplyCard({ supply, onPress }: SupplyCardProps) {
  const low = isLowStock(supply);
  return (
    <Pressable
      role="button"
      aria-label={`Open supply: ${supply.name}`}
      onPress={onPress}
      style={({ pressed }) => [styles.card, low && styles.low, pressed && styles.pressed]}
    >
      <View style={styles.body}>
        <Text style={styles.name} numberOfLines={2}>
          {supply.name}
        </Text>
        <Text style={styles.quantity}>
          {supply.quantity} {supply.unit}
        </Text>
        <Text style={styles.line}>Minimum stock: {supply.minStock}</Text>
        <StockBadge low={low} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    minHeight: sizing.touchTarget,
    backgroundColor: colors.surface,
    borderWidth: sizing.border,
    borderColor: colors.border,
    borderRadius: radius.md,
  },
  low: { borderColor: colors.yellow },
  pressed: { backgroundColor: colors.surfaceRaised, borderColor: colors.yellow },
  body: { gap: spacing.sm, padding: spacing.md },
  name: { ...typography.sectionTitle, color: colors.textPrimary },
  quantity: { ...typography.body, color: colors.textPrimary, fontWeight: "800" },
  line: { ...typography.supporting, color: colors.textSecondary },
});
