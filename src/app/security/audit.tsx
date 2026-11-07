import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { describeHistoryItem } from "@/audit/describe";
import { Button } from "@/components/Button";
import { EmptyState } from "@/components/EmptyState";
import { Screen } from "@/components/Screen";
import { ScreenHeading } from "@/components/ScreenHeading";
import { StatusIndicator } from "@/components/StatusIndicator";
import { colors, spacing, typography } from "@/constants/theme";
import { type AuditHistory, listAuditHistory } from "@/data/auditRepository";
import { formatTime } from "@/victims/format";

const LIMIT = 100;

// Read-only list of important changes, newest first. Nothing on this screen can edit or delete an event.
export default function AuditHistoryScreen() {
  const router = useRouter();
  const [history, setHistory] = useState<AuditHistory | null>(null);
  const [problem, setProblem] = useState(false);
  const [reload, setReload] = useState(0);
  const latest = useRef(0);

  useFocusEffect(
    useCallback(() => {
      setReload((count) => count + 1);
    }, []),
  );

  useEffect(() => {
    const request = ++latest.current;
    listAuditHistory(LIMIT)
      .then((result) => {
        if (request !== latest.current) return;
        setHistory(result);
        setProblem(false);
      })
      .catch(() => {
        if (request === latest.current) setProblem(true);
      });
  }, [reload]);

  return (
    <Screen>
      <ScreenHeading title="Audit history" description="Important changes on this phone, newest first." />
      {problem ? (
        <>
          <StatusIndicator label="The history could not be loaded." variant="alert" />
          <Button label="Try again" variant="secondary" onPress={() => setReload((count) => count + 1)} />
        </>
      ) : null}
      {history === null && !problem ? <Text style={styles.text}>Loading...</Text> : null}
      {history && history.items.length === 0 ? (
        <EmptyState title="No history yet" message="Changes to victims, incidents and supplies appear here after they happen." />
      ) : null}
      {history
        ? history.items.map((item) => {
            const line = describeHistoryItem(item, history.localDeviceId);
            return (
              <View key={line.key} style={styles.row}>
                <Text style={styles.title}>{line.title}</Text>
                {line.record ? <Text style={styles.text}>{line.record}</Text> : null}
                {line.details.map((detail) => (
                  <Text key={detail} style={styles.text}>
                    {detail}
                  </Text>
                ))}
                <Text style={styles.meta}>
                  {line.device}
                  {line.by ? `, by ${line.by}` : ""} - {formatTime(line.at)}
                </Text>
              </View>
            );
          })
        : null}
      {history && history.items.length >= LIMIT ? <Text style={styles.meta}>Showing the newest {LIMIT} entries.</Text> : null}
      <Button label="Back to Security" variant="secondary" onPress={() => router.dismissTo("/security")} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { gap: spacing.xs, paddingVertical: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.border },
  title: { ...typography.body, color: colors.textPrimary, fontWeight: "700" },
  text: { ...typography.body, color: colors.textSecondary },
  meta: { ...typography.meta, color: colors.textMuted },
});
