import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { Button } from "@/components/Button";
import { ChoiceGroup } from "@/components/ChoiceGroup";
import { EmptyState } from "@/components/EmptyState";
import { Screen } from "@/components/Screen";
import { ScreenHeading } from "@/components/ScreenHeading";
import { SectionHeading } from "@/components/SectionHeading";
import { StatusIndicator } from "@/components/StatusIndicator";
import { TRIAGE_OPTIONS } from "@/components/victims/VictimForm";
import { TriageBadge } from "@/components/victims/TriageBadge";
import { colors, radius, sizing, spacing, typography } from "@/constants/theme";
import { toDataError } from "@/data/errors";
import { getIncident } from "@/data/incidentRepository";
import { TRIAGE_LABELS, VICTIM_STATUS_LABELS, type TriagePriority, type Victim } from "@/data/models";
import { getVictim, updateVictim } from "@/data/victimRepository";
import { formatTime } from "@/victims/format";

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

export default function VictimDetails() {
  const router = useRouter();
  const params = useLocalSearchParams<{ id: string; saved?: string }>();
  const id = Array.isArray(params.id) ? params.id[0] : params.id;
  const saved = Array.isArray(params.saved) ? params.saved[0] : params.saved;

  const [victim, setVictim] = useState<Victim | null | undefined>(undefined); // undefined = loading, null = missing
  const [incidentTitle, setIncidentTitle] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [newPriority, setNewPriority] = useState<TriagePriority | null>(null);
  const [feedback, setFeedback] = useState<{ text: string; ok: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  // Always read the saved record again when the screen is shown, so it is never stale after an edit.
  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      setLoadError(null);
      getVictim(id)
        .then(async (found) => {
          if (cancelled) return;
          setVictim(found);
          setNewPriority(found?.triagePriority ?? null);
          // The incident is shown only when the link points at a record that really exists.
          const incident = found?.incidentId ? await getIncident(found.incidentId) : null;
          if (!cancelled) setIncidentTitle(incident?.title ?? null);
        })
        .catch((failure: unknown) => {
          if (!cancelled) setLoadError(toDataError(failure).userMessage);
        });
      return () => {
        cancelled = true;
      };
    }, [id]),
  );

  // dismissTo goes back to the list that is already in the stack instead of adding another copy.
  const goToList = () => router.dismissTo("/victims");

  async function updatePriority() {
    if (!victim || newPriority === null || busy) return;
    setFeedback(null);
    if (newPriority === "DECEASED" && victim.status === "IN_CARE") {
      setFeedback({
        text: "A DECEASED record cannot be In care. Use Edit to change the record status first.",
        ok: false,
      });
      return;
    }
    if (newPriority === "MISSING" && (victim.status === "IN_CARE" || victim.status === "TRANSFERRED")) {
      setFeedback({
        text: "A MISSING record can only be Registered or Closed. Use Edit to change the record status first.",
        ok: false,
      });
      return;
    }
    setBusy(true);
    try {
      const updated = await updateVictim(victim.id, { triagePriority: newPriority });
      setVictim(updated);
      setFeedback({ text: `Triage priority changed to ${TRIAGE_LABELS[updated.triagePriority]}.`, ok: true });
    } catch {
      setFeedback({ text: "The priority could not be changed. The record was not changed. Please try again.", ok: false });
    }
    setBusy(false);
  }

  if (loadError) {
    return (
      <Screen>
        <ScreenHeading title="Victim" />
        <StatusIndicator label={loadError} variant="alert" />
        <Button label="Back to victims" variant="secondary" onPress={goToList} />
      </Screen>
    );
  }
  if (victim === undefined) {
    return (
      <Screen>
        <ScreenHeading title="Victim" description="Loading..." />
      </Screen>
    );
  }
  if (victim === null) {
    return (
      <Screen>
        <ScreenHeading title="Victim" />
        <EmptyState title="Record not found" message="This record no longer exists on this phone." />
        <Button label="Back to victims" onPress={goToList} />
      </Screen>
    );
  }

  return (
    <Screen keyboardAware>
      <ScreenHeading title={victim.label ?? "Unlabelled record"} />
      {saved === "created" ? <StatusIndicator label="Victim saved on this phone." /> : null}
      {saved === "updated" ? <StatusIndicator label="Changes saved." /> : null}
      <TriageBadge priority={victim.triagePriority} />
      <View style={styles.card}>
        <Row label="Record status" value={VICTIM_STATUS_LABELS[victim.status]} />
        {victim.ageYears !== null ? <Row label="Age" value={String(victim.ageYears)} /> : null}
        {victim.area ? <Row label="Area" value={victim.area} /> : null}
        {victim.notes ? <Row label="Notes" value={victim.notes} /> : null}
        {incidentTitle ? <Row label="Incident" value={incidentTitle} /> : null}
        <Row label="Created" value={formatTime(victim.createdAt)} />
        <Row label="Last updated" value={formatTime(victim.updatedAt)} />
        <Row label="Record ID" value={victim.id} />
      </View>
      <Button label="Edit victim" onPress={() => router.push({ pathname: "/victims/[id]/edit", params: { id: victim.id } })} />
      <SectionHeading title="Change triage priority" />
      <Text style={styles.hint}>Choose the new priority, then press Update. Nothing changes until you do.</Text>
      <ChoiceGroup
        label="New triage priority"
        hideLabel
        options={TRIAGE_OPTIONS}
        value={newPriority}
        onChange={setNewPriority}
        disabled={busy}
      />
      {feedback ? <StatusIndicator label={feedback.text} variant={feedback.ok ? "info" : "alert"} /> : null}
      <Button
        label="Update priority"
        variant="secondary"
        onPress={updatePriority}
        busy={busy}
        disabled={newPriority === null || newPriority === victim.triagePriority}
      />
      <Button label="Back to victims" variant="secondary" onPress={goToList} />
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
