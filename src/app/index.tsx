import { ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { colors } from "@/constants/colors";

export default function Index() {
  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.accentBar} />
        <Text style={styles.title} accessibilityRole="header">
          CADEM
        </Text>
        <Text style={styles.fullName}>Context-Aware Disaster Emergency Mesh</Text>
        <Text style={styles.description}>
          An offline-first emergency response application for rescue teams working without internet.
        </Text>
        <View style={styles.status}>
          <View style={styles.statusDot} />
          <Text style={styles.statusText}>Foundation is running</Text>
        </View>
        <Text style={styles.note}>Phase 01 placeholder. No features are implemented yet.</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.black,
  },
  content: {
    flexGrow: 1,
    justifyContent: "center",
    paddingHorizontal: 24,
    paddingVertical: 32,
  },
  accentBar: {
    width: 56,
    height: 6,
    backgroundColor: colors.red,
    marginBottom: 20,
  },
  title: {
    color: colors.yellow,
    fontSize: 52,
    fontWeight: "800",
    letterSpacing: 2,
  },
  fullName: {
    color: colors.white,
    fontSize: 20,
    fontWeight: "600",
    marginTop: 8,
  },
  description: {
    color: colors.mutedText,
    fontSize: 16,
    lineHeight: 24,
    marginTop: 16,
  },
  status: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    borderWidth: 2,
    borderColor: colors.yellow,
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginTop: 32,
  },
  statusDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: colors.yellow,
    marginRight: 10,
  },
  statusText: {
    color: colors.yellow,
    fontSize: 16,
    fontWeight: "700",
  },
  note: {
    color: colors.mutedText,
    fontSize: 14,
    marginTop: 16,
  },
});
