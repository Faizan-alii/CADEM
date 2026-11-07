import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { refreshAlertsAndNotify } from "@/alerts/service";
import { useAuth } from "@/auth/AuthProvider";
import { Button } from "@/components/Button";
import { AlertRow, MetricRow, RecentRow, SyncRow } from "@/components/dashboard/DashboardParts";
import { Screen } from "@/components/Screen";
import { ScreenHeading } from "@/components/ScreenHeading";
import { SectionHeading } from "@/components/SectionHeading";
import { StatusIndicator } from "@/components/StatusIndicator";
import { colors, spacing, typography } from "@/constants/theme";
import { incidentsHref, inventoryHref, recentHref, syncHref, victimsHref } from "@/dashboard/links";
import { describeSync, loadDashboardSummary, type DashboardSummary } from "@/dashboard/summary";
import { formatTime } from "@/victims/format";

// The Dashboard: a short overview. Three key figures, alerts only when something needs attention, three recent records
// and one sync line. Details live in the Victims, Incidents and Inventory tabs; every item here opens one of them.
export default function Dashboard() {
  const { state, lock } = useAuth();
  const router = useRouter();
  const profile = state.status === "unlocked" ? state.profile : null;
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [activeAlerts, setActiveAlerts] = useState<number | null>(null);
  const latestRequest = useRef(0);

  // Read the numbers again every time this screen comes back into view (after adding or editing a record or after a
  // sync). There is no timer and no polling.
  useFocusEffect(
    useCallback(() => {
      setReload((count) => count + 1);
    }, []),
  );

  useEffect(() => {
    const request = ++latestRequest.current;
    loadDashboardSummary()
      .then((result) => {
        if (request !== latestRequest.current) return; // an older answer arrived late
        setSummary(result);
        setProblem(null);
      })
      .catch(() => {
        if (request !== latestRequest.current) return;
        setProblem("The dashboard could not be loaded.");
      });
  }, [reload]);

  // Look at the real records for alerts each time the dashboard is shown. The same condition never makes a second alert.
  useEffect(() => {
    let cancelled = false;
    refreshAlertsAndNotify()
      .then((result) => {
        if (!cancelled) setActiveAlerts(result.active);
      })
      .catch(() => {
        if (!cancelled) setActiveAlerts(null);
      });
    return () => {
      cancelled = true;
    };
  }, [reload]);

  const stamp = () => String(Date.now());
  const today = new Date().toLocaleDateString(undefined, { weekday: "long", year: "numeric", month: "long", day: "numeric" });
  const openVictims = () => router.navigate(victimsHref(stamp()));
  const openIncidents = () => router.navigate(incidentsHref(stamp()));
  const openInventory = () => router.navigate(inventoryHref);
  const openSync = () => router.navigate(syncHref);

  const victims = summary?.victims.ok ? summary.victims.data : null;
  const incidents = summary?.incidents.ok ? summary.incidents.data : null;
  const inventory = summary?.inventory.ok ? summary.inventory.data : null;
  const sync = summary?.sync.ok ? summary.sync.data : null;
  const syncView = sync ? describeSync(sync, formatTime) : null;

  const nothingRecorded = victims?.total === 0 && incidents?.total === 0 && inventory?.total === 0;

  return (
    <Screen>
      <ScreenHeading eyebrow="CADEM" title="Dashboard" description={today} />

      {problem ? (
        <>
          <StatusIndicator label={problem} variant="alert" />
          <Button label="Try again" variant="secondary" onPress={() => setReload((count) => count + 1)} />
        </>
      ) : null}
      {summary === null && !problem ? <Text style={styles.text}>Loading...</Text> : null}

      {summary ? (
        <>
          {activeAlerts !== null && activeAlerts > 0 ? (
            <AlertRow
              text={`${activeAlerts} active ${activeAlerts === 1 ? "alert needs" : "alerts need"} attention`}
              action="View alerts"
              onPress={() => router.navigate("/alerts")}
            />
          ) : null}

          <View style={styles.group}>
            <MetricRow label="Active Incidents" value={incidents ? incidents.active : null} onPress={openIncidents} />
            <MetricRow
              label="High-Priority Victims"
              value={victims ? victims.highPriority : null}
              color={victims && victims.highPriority > 0 ? colors.red : undefined}
              onPress={openVictims}
            />
            <MetricRow
              label="Low-Stock Items"
              value={inventory ? inventory.low : null}
              color={inventory && inventory.low > 0 ? colors.yellow : undefined}
              onPress={openInventory}
            />
            <Text style={styles.meta}>High priority means Immediate or Urgent. Low stock means at or below the minimum.</Text>
          </View>

          {nothingRecorded ? (
            <Text style={styles.text}>Nothing has been recorded yet. Use the tabs below to add victims, incidents or supplies.</Text>
          ) : null}

          <SectionHeading title="Recent Activity" />
          {!summary.recent.ok ? (
            <StatusIndicator label="Recent activity could not be read." variant="alert" />
          ) : summary.recent.data.length === 0 ? (
            <Text style={styles.text}>No activity yet.</Text>
          ) : (
            <View>
              {summary.recent.data.map((entry) => (
                <RecentRow key={`${entry.kind}-${entry.id}`} entry={entry} onPress={() => router.navigate(recentHref(entry.kind, entry.id))} />
              ))}
            </View>
          )}

          <SectionHeading title="Synchronization" />
          {sync && syncView ? (
            <SyncRow
              headline={syncView.headline}
              detail={sync.lastSyncedAt ? `Last successful sync: ${formatTime(sync.lastSyncedAt)}` : "No successful sync yet"}
              alert={syncView.tone === "alert"}
              onPress={openSync}
            />
          ) : (
            <StatusIndicator label="Synchronization status could not be read." variant="alert" />
          )}
        </>
      ) : null}

      <View style={styles.account}>
        {profile ? (
          <Text style={styles.meta}>
            Signed in as {profile.displayName}
            {profile.role ? `, ${profile.role}` : ""}
          </Text>
        ) : null}
        <Button label="Open profile" variant="secondary" onPress={() => router.navigate("/profile")} />
        <Button label="Alerts" variant="secondary" onPress={() => router.navigate("/alerts")} />
        <Button label="Reports" variant="secondary" onPress={() => router.navigate("/reports")} />
        <Button label="Security and audit history" variant="secondary" onPress={() => router.navigate("/security")} />
        <Button label="Lock app" variant="secondary" onPress={lock} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  group: { gap: spacing.sm },
  account: { gap: spacing.sm, marginTop: spacing.md },
  text: { ...typography.body, color: colors.textSecondary },
  meta: { ...typography.meta, color: colors.textMuted },
});
