import type { ReactNode } from "react";
import { KeyboardAvoidingView, ScrollView, StyleSheet } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { colors, spacing } from "@/constants/theme";

type ScreenProps = {
  children: ReactNode;
  // true when no navigation bar sits below (setup, lock screen): protects the bottom edge too.
  standalone?: boolean;
  // true for screens with text fields, so the keyboard does not cover them.
  keyboardAware?: boolean;
};

// Shared screen container: safe area, vertical scrolling and standard padding.
export function Screen({ children, standalone = false, keyboardAware = false }: ScreenProps) {
  const scroll = (
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      {children}
    </ScrollView>
  );

  return (
    <SafeAreaView
      style={styles.safeArea}
      edges={standalone ? ["top", "bottom", "left", "right"] : ["top", "left", "right"]}
    >
      {keyboardAware ? (
        <KeyboardAvoidingView style={styles.flex} behavior="padding">
          {scroll}
        </KeyboardAvoidingView>
      ) : (
        scroll
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  flex: { flex: 1 },
  content: {
    flexGrow: 1,
    padding: spacing.md,
    paddingBottom: spacing.xl,
    gap: spacing.lg,
  },
});
