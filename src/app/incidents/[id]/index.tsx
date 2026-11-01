import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { Button } from "@/components/Button";
import { ChoiceGroup, type ChoiceOption } from "@/components/ChoiceGroup";
import { EmptyState } from "@/components/EmptyState";
import { IncidentStatusBadge } from "@/components/incidents/IncidentStatusBadge";
import { LinkedVictimRow } from "@/components/incidents/LinkedVictimRow";
import { Screen } from "@/components/Screen";
import { ScreenHeading } from "@/components/ScreenHeading";
import { SectionHeading } from "@/components/SectionHeading";
import { StatusIndicator } from "@/components/StatusIndicator";
import { colors, incidentStatusColors, radius, sizing, spacing, typography } from "@/constants/theme";
import { toDataError } from "@/data/errors";
import { getIncident, updateIncident } from "@/data/incidentRepository";
import {
  INCIDENT_STATUSES,
  INCIDENT_STATUS_LABELS,
  type Incident,
  type IncidentStatus,
  type Victim,
} from "@/data/models";
import { getRescuer } from "@/data/rescuerRepository";
import { listVictims, setVictimIncident } from "@/data/victimRepository";
import { formatTime } from "@/victims/format";

const STATUS_OPTIONS: readonly ChoiceOption<IncidentStatus>[] = INCIDENT_STATUSES.map((value) => ({
  value,
  label: INCIDENT_STATUS_LABELS[value],
  color: incidentStatusColors[value],
}));

const SAVED_MESSAGES: Record<string, string> = {
  created: "Incident saved on this phone.",
  updated: "Changes saved.",
  linked: "Victim linked to this incident.",
};

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={styles.rowValue} selectable>
        {value}
      </Text>
    </View>
  );
}

export default function IncidentDetails() {
  const router = useRouter();
  const params = useLocalSearchParams<{ id: string; saved?: string }>();
  const id = Array.isArray(params.id) ? params.id[0] : params.id;
  const saved = Array.isArray(params.saved) ? params.saved[0] : params.saved;

  const [incident, setIncident] = useState<Incident | null | undefined>(undefined); // undefined = loading, null = missing
  const [victims, setVictims] = useState<Victim[]>([]);
  const [reporter, setReporter] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [newStatus, setNewStatus] = useState<IncidentStatus | null>(null);
  const [feedback, setFeedback] = useState<{ text: string; ok: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  // Come back into view (after an edit or after linking a victim): read everything again.
  useFocusEffect(
    useCallback(() => {
      setReload((count) => count + 1);
    }, []),
  );

  // Always reads the saved record, so it is never stale. Runs again whenever `reload` changes,
  // for example after a victim is removed from this incident.
  useEffect(() => {
    let cancelled = false;
    setLoadError(null);
    getIncident(id)
      .then(async (found) => {
        if (cancelled) return;
        setIncident(found);
        setNewStatus(found?.status ?? null);
        if (!found) return;
        const [linked, rescuer] = await Promise.all([
          listVictims({ incidentId: found.id, orderBy: "priority", limit: 500 }),
          getRescuer(found.reportedBy),
        ]);
        if (cancelled) return;
        setVictims(linked);
        setReporter(rescuer?.displayName ?? null);
      })
      .catch((failure: unknown) => {
        if (!cancelled) setLoadError(toDataError(failure).userMessage);
      });
    return () => {
      cancelled = true;
    };
  }, [id, reload]);

  // dismissTo goes back to the list that is already in the stack instead of adding another copy.
  const goToList = () => router.dismissTo("/incidents");

  async function updateStatus() {
    if (!incident || newStatus === null || busy) return;
    setFeedback(null);
    setBusy(true);
    try {
      const updated = await updateIncident(incident.id, { status: newStatus });
      setIncident(updated);
      setFeedback({ text: `Status changed to ${INCIDENT_STATUS_LABELS[updated.status]}.`, ok: true });
    } catch {
      setFeedback({ text: "The status could not be changed. The incident was not changed. Please try again.", ok: false });
    }
    setBusy(false);
  }

  async function removeVictim(victim: Victim) {
    setFeedback(null);
    try {
      await setVictimIncident(victim.id, null);
      setFeedback({ text: "Victim removed from this incident. The victim record is kept.", ok: true });
      setReload((count) => count + 1);
    } catch {
      setFeedback({ text: "The victim could not be removed from this incident. Nothing was changed.", ok: false });
    }
  }

  if (loadError) {
    return (
      <Screen>
        <ScreenHeading title="Incident" />
        <StatusIndicator label={loadError} variant="alert" />
        <Button label="Back to incidents" variant="secondary" onPress={goToList} />
      </Screen>
    );
  }
  if (incident === undefined) {
    return (
      <Screen>
        <ScreenHeading title="Incident" description="Loading..." />
      </Screen>
    );
  }
  if (incident === null) {
    return (
      <Screen>
        <ScreenHeading title="Incident" />
        <EmptyState title="Incident not found" message="This incident no longer exists on this phone." />
        <Button label="Back to incidents" onPress={goToList} />
      </Screen>
    );
  }

  return (
    <Screen keyboardAware>
      <ScreenHeading title={incident.title} />
      {saved && SAVED_MESSAGES[saved] ? <StatusIndicator label={SAVED_MESSAGES[saved]} /> : null}
      <IncidentStatusBadge status={incident.status} />
      <View style={styles.card}>
        {incident.description ? <Row label="Description" value={incident.description} /> : null}
        <Row label="Reported by" value={reporter ?? "Unknown rescuer"} />
        <Row label="Created" value={formatTime(incident.createdAt)} />
        <Row label="Last updated" value={formatTime(incident.updatedAt)} />
        {incident.closedAt ? <Row label="Closed" value={formatTime(incident.closedAt)} /> : null}
        <Row label="Linked victims" value={String(victims.length)} />
        <Row label="Incident ID" value={incident.id} />
      </View>
      <Button label="Edit incident" onPress={() => router.push({ pathname: "/incidents/[id]/edit", params: { id: incident.id } })} />

      <SectionHeading title="Change status" />
      <Text style={styles.hint}>
        Choose the new status, then press Update. Closing an incident does not delete or change its victims.
      </Text>
      <ChoiceGroup label="New incident status" hideLabel options={STATUS_OPTIONS} value={newStatus} onChange={setNewStatus} disabled={busy} />
      <Button
        label="Update status"
        variant="secondary"
        onPress={updateStatus}
        busy={busy}
        disabled={newStatus === null || newStatus === incident.status}
      />

      <SectionHeading title="Linked victims" />
      {victims.length === 0 ? (
        <EmptyState title="No victims linked" message="Link an existing victim to show who belongs to this incident." />
      ) : (
        victims.map((victim) => <LinkedVictimRow key={victim.id} victim={victim} onRemove={() => removeVictim(victim)} disabled={busy} />)
      )}
      {feedback ? <StatusIndicator label={feedback.text} variant={feedback.ok ? "info" : "alert"} /> : null}
      <Button label="Link a victim" onPress={() => router.push({ pathname: "/incidents/[id]/link", params: { id: incident.id } })} />
      <Button label="Back to incidents" variant="secondary" onPress={goToList} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: spacing.md,
    backgroundColor: colors.surface,
    borderWidth: sizing.border,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  row: { gap: spacing.xs },
  rowLabel: { ...typography.meta, color: colors.textMuted },
  rowValue: { ...typography.body, color: colors.textPrimary },
  hint: { ...typography.supporting, color: colors.textSecondary },
});
