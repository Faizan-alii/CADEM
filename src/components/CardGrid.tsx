import { Children, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { spacing } from "@/constants/theme";
import { useLayout } from "@/components/useLayout";

// A list of cards: one column on a phone, two columns on a tablet or a wide landscape screen. Every card keeps its own
// size, text and touch area; only the arrangement changes. The order stays the same (left to right, then down).
export function CardGrid({ children }: { children: ReactNode }) {
  const { columns } = useLayout();
  if (columns === 1) return <View style={styles.single}>{children}</View>;
  return (
    <View style={styles.grid}>
      {Children.map(children, (child) => (child === null || child === undefined || child === false ? null : <View style={styles.cell}>{child}</View>))}
    </View>
  );
}

const styles = StyleSheet.create({
  single: { gap: spacing.lg },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: spacing.lg },
  // Two equal columns with the gap between them.
  cell: { flexGrow: 1, flexShrink: 1, flexBasis: "45%", minWidth: 0 },
});
