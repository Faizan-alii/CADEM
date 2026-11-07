import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, StyleSheet, Text, View } from "react-native";

import { describeAlert, stateLabel } from "@/alerts/describe";
import { getNotificationPermission, requestNotificationPermission, sendTestNotification, type NotificationPermission } from "@/alerts/notifications";
import { refreshAlertsAndNotify } from "@/alerts/service";
import { Button } from "@/components/Button";
import { Screen } from "@/components/Screen";
import { ScreenHeading } from "@/components/ScreenHeading";
import { SectionHeading } from "@/components/SectionHeading";
import { StatusIndicator } from "@/components/StatusIndicator";
import { colors, radius, sizing, spacing, typography } from "@/constants/theme";
import { acknowledgeAlert, dismissAlert, listAlerts, markAllOpenNotified, type AlertItem } from "@/data/alertRepository";
import { alertPrefsStore } from "@/security/alertPrefsStore";

type Lists = { active: AlertItem[]; acknowledged: AlertItem[]; history: AlertItem[] };

// Alerts worked out from the real records on this phone (victim triage, stock, sync). Acknowledge and Dismiss change only
// the alert, never the victim, the supply or the sync. An alert ends (Resolved) only when its condition really ends.
export default function Alerts() {
  const router = useRouter();
  const [lists, setLists] = useState<Lists | null>(null);
  const [problem, setProblem] = useState(false);
  const [reload, setReload] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [notifications, setNotifications] = useState<{ enabled: boolean; permission: NotificationPermission } | null>(null);
  const latest = useRef(0);

  useFocusEffect(
    useCallback(() => {
      setReload((count) => count + 1);
    }, []),
  );

  useEffect(() => {
    const request = ++latest.current;
    (async () => {
      const refreshed = await refreshAlertsAndNotify();
      if (refreshed.notifyError) setNotice(`Notification problem: ${refreshed.notifyError}`);
      const [active, acknowledged, history, enabled, permission] = await Promise.all([
        listAlerts("ACTIVE"),
        listAlerts("ACKNOWLEDGED"),
        listAlerts("HISTORY", 30),
        alertPrefsStore.loadNotificationsEnabled(),
        getNotificationPermission().catch((): NotificationPermission => "denied-blocked"),
      ]);
      if (request !== latest.current) return;
      setLists({ active, acknowledged, history });
      setNotifications({ enabled, permission });
      setProblem(false);
    })().catch(() => {
      if (request === latest.current) setProblem(true);
    });
  }, [reload]);

  const act = async (work: () => Promise<boolean>, done: string) => {
    try {
      const changed = await work();
      setNotice(changed ? done : "That alert had already changed.");
    } catch {
      setNotice("The change could not be saved. Please try again.");
    }
    setReload((count) => count + 1);
  };

  // Explains WHY before Android asks, and asks only when the user presses the button.
  const turnOnNotifications = () => {
    Alert.alert(
      "Turn on notifications?",
      "CADEM can show a short Android notification when a NEW alert is found, for example a high-priority victim or a supply that ran out. It only counts alerts (no names), and it can only do this while CADEM is open.",
      [
        { text: "Not now", style: "cancel" },
        {
          text: "Continue",
          onPress: async () => {
            try {
              const permission = await requestNotificationPermission();
              if (permission === "granted") {
                await markAllOpenNotified(); // alerts that already exist are not announced
                await alertPrefsStore.saveNotificationsEnabled(true);
                setNotice("Notifications are on.");
              } else {
                setNotice(permission === "denied-blocked" ? "Notifications are blocked. You can allow them in Android settings." : "Notifications were not allowed.");
              }
            } catch {
              setNotice("Notifications could not be turned on.");
            }
            setReload((count) => count + 1);
          },
        },
      ],
    );
  };

  const testNotification = async () => {
    try {
      await sendTestNotification();
      setNotice("Test notification sent. Pull down the Android notification bar to see it.");
    } catch (error) {
      setNotice(`Test failed: ${(error instanceof Error ? error.message : "unknown error").slice(0, 160)}`);
    }
  };

  const turnOffNotifications = async () => {
    await alertPrefsStore.saveNotificationsEnabled(false).catch(() => undefined);
    setNotice("Notifications are off.");
    setReload((count) => count + 1);
  };

  const row = (alert: AlertItem, actions: "both" | "dismiss" | "none") => {
    const view = describeAlert(alert);
    return (
      <View key={alert.id} style={[styles.row, alert.state === "ACTIVE" && styles.rowActive]}>
        <Text style={styles.title}>{view.title}</Text>
        {view.lines.map((line) => (
          <Text key={line} style={styles.text}>
            {line}
          </Text>
        ))}
        <Text style={styles.meta}>{stateLabel(alert)}</Text>
        {alert.state === "ACTIVE" || alert.state === "ACKNOWLEDGED" ? (
          <View style={styles.actions}>
            <Button label={view.openLabel} onPress={() => router.navigate(view.href)} />
            {actions === "both" ? <Button label="Acknowledge" variant="secondary" onPress={() => act(() => acknowledgeAlert(alert.id), "Alert acknowledged. The condition itself has not changed.")} /> : null}
            <Button label="Dismiss" variant="secondary" onPress={() => act(() => dismissAlert(alert.id), "Alert dismissed. The condition itself has not changed.")} />
          </View>
        ) : null}
      </View>
    );
  };

  return (
    <Screen>
      <ScreenHeading title="Alerts" description="Checked from the records on this phone when you open this screen. Works without internet." />
      {problem ? (
        <>
          <StatusIndicator label="The alerts could not be loaded." variant="alert" />
          <Button label="Try again" variant="secondary" onPress={() => setReload((count) => count + 1)} />
        </>
      ) : null}
      {notice ? <StatusIndicator label={notice} variant="info" /> : null}
      {lists === null && !problem ? <Text style={styles.text}>Loading...</Text> : null}

      {lists ? (
        <>
          <SectionHeading title={`Active (${lists.active.length})`} />
          {lists.active.length === 0 ? <Text style={styles.text}>No active alerts.</Text> : lists.active.map((a) => row(a, "both"))}

          {lists.acknowledged.length > 0 ? (
            <>
              <SectionHeading title={`Acknowledged (${lists.acknowledged.length})`} />
              {lists.acknowledged.map((a) => row(a, "dismiss"))}
            </>
          ) : null}

          {lists.history.length > 0 ? (
            <>
              <SectionHeading title="History" />
              {lists.history.map((a) => row(a, "none"))}
            </>
          ) : null}
        </>
      ) : null}

      <SectionHeading title="Notifications" />
      {notifications === null ? null : notifications.enabled && notifications.permission === "granted" ? (
        <>
          <Text style={styles.text}>On. CADEM shows a short notification for a new alert, only while the app is open.</Text>
          <Button label="Send test notification" variant="secondary" onPress={testNotification} />
          <Button label="Turn off notifications" variant="secondary" onPress={turnOffNotifications} />
        </>
      ) : notifications.permission === "denied-blocked" ? (
        <Text style={styles.text}>Notifications are blocked for CADEM. You can allow them in Android settings, under Apps, CADEM, Notifications.</Text>
      ) : (
        <>
          <Text style={styles.text}>Off. Alerts are always listed here, even with notifications off.</Text>
          <Button label="Turn on notifications" variant="secondary" onPress={turnOnNotifications} />
        </>
      )}
      <Text style={styles.meta}>
        Notifications cannot appear while CADEM is closed: it does not watch your records in the background. Open CADEM to check for new alerts.
      </Text>
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: {
    gap: spacing.xs,
    backgroundColor: colors.surface,
    borderWidth: sizing.border,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  rowActive: { borderColor: colors.red, borderWidth: 3 },
  actions: { gap: spacing.sm, marginTop: spacing.sm },
  title: { ...typography.body, color: colors.textPrimary, fontWeight: "700" },
  text: { ...typography.body, color: colors.textSecondary },
  meta: { ...typography.meta, color: colors.textMuted },
});
