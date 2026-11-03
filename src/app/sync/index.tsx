import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { Button } from "@/components/Button";
import { Screen } from "@/components/Screen";
import { ScreenHeading } from "@/components/ScreenHeading";
import { SectionHeading } from "@/components/SectionHeading";
import { StatusIndicator } from "@/components/StatusIndicator";
import { colors, radius, sizing, spacing, typography } from "@/constants/theme";
import { toDataError } from "@/data/errors";
import { failStaleSyncRuns, listOpenConflicts, type OpenConflict } from "@/data/syncRepository";
import { SYNC_TYPE_LABELS } from "@/sync/records";
import { TRANSPORT_UNAVAILABLE_MESSAGE, getPhoneTransport } from "@/sync/transport";

export default function SyncCenter() {
  const router = useRouter();
  const [conflicts, setConflicts] = useState<OpenConflict[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const transportReady = getPhoneTransport() !== null;

  // A sync that was still running when the app last stopped did not finish: mark it failed.
  useEffect(() => {
    failStaleSyncRuns().catch(() => undefined);
  }, []);

  useFocusEffect(
    useCallback(() => {
      setReload((count) => count + 1);
    }, []),
  );

  useEffect(() => {
    let cancelled = false;
    listOpenConflicts()
      .then((list) => {
        if (!cancelled) setConflicts(list);
      })
      .catch((failure: unknown) => {
        if (!cancelled) setError(toDataError(failure).userMessage);
      });
    return () => {
      cancelled = true;
    };
  }, [reload]);

  return (
    <Screen>
      <ScreenHeading title="Sync Center" description="Copy records from one phone to another over the same Wi-Fi. No internet is needed." />
      <Text style={styles.text}>
        One direction only: the phone that sends is not changed. The phone that receives shows a preview and asks you
        before anything is saved. Nothing is ever deleted.
      </Text>
      {transportReady ? null : <StatusIndicator label={TRANSPORT_UNAVAILABLE_MESSAGE} variant="alert" />}
      <Button label="Send Data" onPress={() => router.push("/sync/send")} />
      <Button label="Receive Data" onPress={() => router.push("/sync/receive")} />

      <SectionHeading title="Conflicts to review" />
      {error ? <StatusIndicator label={error} variant="alert" /> : null}
      {conflicts === null ? (
        <Text style={styles.text}>Loading...</Text>
      ) : conflicts.length === 0 ? (
        <Text style={styles.text}>No conflicts. Records that changed on both phones are listed here; your own version is always kept.</Text>
      ) : (
        <>
          <StatusIndicator label={`${conflicts.length} ${conflicts.length === 1 ? "conflict" : "conflicts"} need review`} variant="alert" />
          {conflicts.slice(0, 20).map((conflict) => (
            <View key={conflict.id} style={styles.card}>
              <Text style={styles.cardTitle}>{SYNC_TYPE_LABELS[conflict.type]}</Text>
              <Text style={styles.text}>{conflict.reason}</Text>
              <Text style={styles.meta}>Your version was kept. The other phone's version is saved for review.</Text>
            </View>
          ))}
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  text: { ...typography.body, color: colors.textSecondary },
  meta: { ...typography.meta, color: colors.textMuted },
  card: {
    gap: spacing.xs,
    backgroundColor: colors.surface,
    borderWidth: sizing.border,
    borderColor: colors.yellow,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  cardTitle: { ...typography.sectionTitle, color: colors.textPrimary },
});
