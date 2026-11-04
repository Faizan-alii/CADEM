import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { useAuth } from "@/auth/AuthProvider";
import { Button } from "@/components/Button";
import { DashboardCard, RecentRow, SectionProblem, StatTile, TileGrid } from "@/components/dashboard/DashboardParts";
import { ModuleCard } from "@/components/ModuleCard";
import { Screen } from "@/components/Screen";
import { ScreenHeading } from "@/components/ScreenHeading";
import { SectionHeading } from "@/components/SectionHeading";
import { StatusIndicator } from "@/components/StatusIndicator";
import { colors, incidentStatusColors, radius, sizing, spacing, triageColors, typography } from "@/constants/theme";
import { INCIDENT_STATUSES, INCIDENT_STATUS_LABELS, TRIAGE_LABELS, TRIAGE_PRIORITIES, type IncidentStatus, type TriagePriority } from "@/data/models";
import { incidentsHref, inventoryHref, recentHref, syncHref, victimsHref } from "@/dashboard/links";
import { describeSync, loadDashboardSummary, type DashboardSummary, type IncidentSummary, type VictimSummary } from "@/dashboard/summary";
import { formatTime } from "@/victims/format";

// Triage categories that need action now or an answer (not found yet) are drawn with their color border when they
// have records. The others stay plain.
const ATTENTION: readonly TriagePriority[] = ["IMMEDIATE", "URGENT", "MISSING"];

export default function Dashboard() {
  const { state, lock } = useAuth();
  const router = useRouter();
  const profile = state.status === "unlocked" ? state.profile : null;
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [reload, setReload] = useState(0);
  const latestRequest = useRef(0);

  // Read the numbers again every time this screen comes back into view (after adding or editing a victim, an incident or
  // a supply, or after a sync). There is no timer and no polling.
  useFocusEffect(
    useCallback(() => {
      setReload((count) => count + 1);
    }, []),
  );

  useEffect(() => {
    const request = ++latestRequest.current;
    setRefreshing(true);
    loadDashboardSummary()
      .then((result) => {
        if (request !== latestRequest.current) return; // an older answer arrived late
        setSummary(result);
        setProblem(null);
        setRefreshing(false);
      })
      .catch(() => {
        if (request !== latestRequest.current) return;
        setProblem("The overview could not be loaded.");
        setRefreshing(false);
      });
  }, [reload]);

  const stamp = () => String(Date.now());
  const today = new Date().toLocaleDateString(undefined, { weekday: "long", year: "numeric", month: "long", day: "numeric" });
  const openVictims = (priority?: TriagePriority) => router.navigate(victimsHref(stamp(), priority));
  const openIncidents = (status?: IncidentStatus) => router.navigate(incidentsHref(stamp(), status));

  return (
    <Screen>
      <ScreenHeading eyebrow="CADEM" title="Emergency Overview" description={today} />
      <StatusIndicator label="Works offline. Every figure below comes from this phone's own database." />
      {profile ? (
        <View style={styles.rescuer}>
          <Text style={styles.rescuerLabel}>Local profile on this device</Text>
          <Text style={styles.rescuerName}>{profile.displayName}</Text>
          {profile.role ? <Text style={styles.rescuerRole}>{profile.role}</Text> : null}
          <Button label="Open profile" onPress={() => router.navigate("/profile")} />
          <Button label="Lock app" variant="secondary" onPress={lock} />
        </View>
      ) : null}

      <View style={styles.refreshRow}>
        <Text style={styles.meta}>
          {refreshing ? "Refreshing..." : summary ? `Updated ${formatTime(summary.loadedAt)}` : ""}
        </Text>
        <Button label="Refresh now" variant="secondary" onPress={() => setReload((count) => count + 1)} disabled={refreshing} />
      </View>

      {problem ? <StatusIndicator label={problem} variant="alert" /> : null}
      {summary === null && !problem ? <Text style={styles.text}>Loading the overview...</Text> : null}

      {summary ? (
        <>
          <DashboardCard title="Victims and triage">
            {!summary.victims.ok ? (
              <SectionProblem message={summary.victims.message} />
            ) : (
              <>
                {summary.victims.data.total === 0 ? (
                  <Text style={styles.text}>No victims have been recorded yet.</Text>
                ) : (
                  <StatusIndicator
                    label={
                      summary.victims.data.needsAttention > 0
                        ? `${summary.victims.data.needsAttention} need attention (Immediate, Urgent or Missing)`
                        : "No victim is Immediate, Urgent or Missing"
                    }
                    variant={summary.victims.data.needsAttention > 0 ? "alert" : "info"}
                  />
                )}
                <VictimTiles data={summary.victims.data} onOpen={openVictims} />
              </>
            )}
          </DashboardCard>

          <DashboardCard title="Incidents">
            {!summary.incidents.ok ? (
              <SectionProblem message={summary.incidents.message} />
            ) : (
              <>
                <Text style={styles.text}>
                  {summary.incidents.data.total === 0
                    ? "No incidents have been recorded yet."
                    : `${summary.incidents.data.active} active (Open and In progress) of ${summary.incidents.data.total}`}
                </Text>
                <IncidentTiles data={summary.incidents.data} onOpen={openIncidents} />
              </>
            )}
          </DashboardCard>

          <DashboardCard title="Emergency inventory">
            {!summary.inventory.ok ? (
              <SectionProblem message={summary.inventory.message} />
            ) : summary.inventory.data.total === 0 ? (
              <>
                <Text style={styles.text}>No supplies have been recorded yet.</Text>
                <Button label="Open Inventory" variant="secondary" onPress={() => router.navigate(inventoryHref)} />
              </>
            ) : (
              <>
                <Text style={styles.text}>
                  Low stock means the quantity is at or below the minimum stock of that supply. Items with nothing left are included.
                </Text>
                <TileGrid>
                  <StatTile label="All supplies" value={summary.inventory.data.total} onPress={() => router.navigate(inventoryHref)} />
                  <StatTile label="Stock OK" value={summary.inventory.data.ok} onPress={() => router.navigate(inventoryHref)} />
                  <StatTile
                    label="Low stock"
                    value={summary.inventory.data.low}
                    color={summary.inventory.data.low > 0 ? colors.yellow : undefined}
                    onPress={() => router.navigate(inventoryHref)}
                  />
                  <StatTile
                    label="Out of stock"
                    value={summary.inventory.data.out}
                    color={summary.inventory.data.out > 0 ? colors.red : undefined}
                    onPress={() => router.navigate(inventoryHref)}
                  />
                </TileGrid>
              </>
            )}
          </DashboardCard>

          <DashboardCard title="Recent activity">
            {!summary.recent.ok ? (
              <SectionProblem message={summary.recent.message} />
            ) : summary.recent.data.length === 0 ? (
              <Text style={styles.text}>No records yet. New and changed records appear here.</Text>
            ) : (
              <>
                {summary.recent.data.map((entry) => (
                  <RecentRow key={`${entry.kind}-${entry.id}`} entry={entry} onPress={() => router.navigate(recentHref(entry.kind, entry.id))} />
                ))}
                <Text style={styles.meta}>Based on the saved created and update times of the records.</Text>
              </>
            )}
          </DashboardCard>

          <DashboardCard title="Synchronization">
            {!summary.sync.ok ? (
              <SectionProblem message={summary.sync.message} />
            ) : (
              <SyncCard sync={summary.sync.data} />
            )}
            <Button label="Open Sync Center" variant="secondary" onPress={() => router.navigate(syncHref)} />
          </DashboardCard>
        </>
      ) : null}

      <SectionHeading title="Modules" />
      <ModuleCard title="Victims" description="Record victims and assign triage status." href="/victims" statusText="Ready to use" />
      <ModuleCard title="Incidents" description="Log emergency incidents and their status." href="/incidents" statusText="Ready to use" />
      <ModuleCard title="Inventory" description="Track emergency supplies and stock." href="/inventory" statusText="Ready to use" />
      <ModuleCard
        title="Sync Center"
        description="Copy records to another CADEM phone over the same Wi-Fi."
        href="/sync"
        statusText="Needs a development build"
      />
    </Screen>
  );
}

function VictimTiles({ data, onOpen }: { data: VictimSummary; onOpen: (priority?: TriagePriority) => void }) {
  return (
    <TileGrid>
      <StatTile label="All victims" value={data.total} onPress={() => onOpen()} />
      {TRIAGE_PRIORITIES.map((priority) => (
        <StatTile
          key={priority}
          label={TRIAGE_LABELS[priority]}
          value={data[priority]}
          color={data[priority] > 0 && ATTENTION.includes(priority) ? triageColors[priority] : undefined}
          onPress={() => onOpen(priority)}
          hint="Open these victims"
        />
      ))}
    </TileGrid>
  );
}

function IncidentTiles({ data, onOpen }: { data: IncidentSummary; onOpen: (status?: IncidentStatus) => void }) {
  return (
    <TileGrid>
      <StatTile label="All incidents" value={data.total} onPress={() => onOpen()} />
      {INCIDENT_STATUSES.map((status) => (
        <StatTile
          key={status}
          label={INCIDENT_STATUS_LABELS[status]}
          value={data[status]}
          color={status !== "CLOSED" && data[status] > 0 ? incidentStatusColors[status] : undefined}
          onPress={() => onOpen(status)}
          hint="Open these incidents"
        />
      ))}
    </TileGrid>
  );
}

function SyncCard({ sync }: { sync: Parameters<typeof describeSync>[0] }) {
  const view = describeSync(sync, formatTime);
  return (
    <>
      <StatusIndicator label={view.headline} variant={view.tone === "alert" ? "alert" : "info"} />
      {view.lines.map((line) => (
        <Text key={line} style={styles.text}>
          {line}
        </Text>
      ))}
    </>
  );
}

const styles = StyleSheet.create({
  rescuer: {
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderWidth: sizing.border,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  rescuerLabel: { ...typography.meta, color: colors.textMuted },
  rescuerName: { ...typography.sectionTitle, color: colors.textPrimary },
  rescuerRole: { ...typography.supporting, color: colors.textSecondary },
  refreshRow: { gap: spacing.sm },
  text: { ...typography.body, color: colors.textSecondary },
  meta: { ...typography.meta, color: colors.textMuted },
});
