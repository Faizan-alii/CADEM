import { useEffect, useState } from "react";
import { Text, View } from "react-native";

import { Button } from "@/components/Button";
import { ChoiceGroup, type ChoiceOption } from "@/components/ChoiceGroup";
import { StatusIndicator } from "@/components/StatusIndicator";
import { TextField } from "@/components/TextField";
import { colors, incidentStatusColors, spacing, triageColors, typography } from "@/constants/theme";
import { listIncidents } from "@/data/incidentRepository";
import {
  INCIDENT_STATUS_LABELS,
  TRIAGE_LABELS,
  TRIAGE_PRIORITIES,
  VICTIM_LIMITS,
  VICTIM_STATUSES,
  VICTIM_STATUS_LABELS,
  type IncidentSummary,
  type Victim,
} from "@/data/models";
import {
  type VictimFormData,
  type VictimFormErrors,
  type VictimFormValues,
  validateVictimForm,
} from "@/victims/victimForm";

export const TRIAGE_OPTIONS: readonly ChoiceOption<(typeof TRIAGE_PRIORITIES)[number]>[] = TRIAGE_PRIORITIES.map(
  (value) => ({ value, label: TRIAGE_LABELS[value], color: triageColors[value] }),
);
const STATUS_OPTIONS: readonly ChoiceOption<(typeof VICTIM_STATUSES)[number]>[] = VICTIM_STATUSES.map((value) => ({
  value,
  label: VICTIM_STATUS_LABELS[value],
}));

type VictimFormProps = {
  initial?: Victim;
  // Adds the optional Incident field. Used by the Add screen only; editing leaves the link alone.
  offerIncident?: boolean;
  submitLabel: string;
  // Saves the record. Resolves only after the database has answered.
  onSubmit: (data: VictimFormData) => Promise<{ ok: true } | { ok: false; message: string }>;
  onCancel: () => void;
};

// Used for both adding and editing. Nothing is pre-selected for triage priority on a new record:
// the rescuer must choose it.
export function VictimForm({ initial, offerIncident = false, submitLabel, onSubmit, onCancel }: VictimFormProps) {
  const [values, setValues] = useState<VictimFormValues>({
    label: initial?.label ?? "",
    ageText: initial?.ageYears != null ? String(initial.ageYears) : "",
    area: initial?.area ?? "",
    triagePriority: initial?.triagePriority ?? null,
    status: initial?.status ?? "REGISTERED",
    notes: initial?.notes ?? "",
  });
  const [errors, setErrors] = useState<VictimFormErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // undefined = loading. The same existing rules as the incident list: no status is excluded.
  const [incidents, setIncidents] = useState<IncidentSummary[] | null | undefined>(undefined);
  const [incidentId, setIncidentId] = useState<string | null>(null);

  useEffect(() => {
    if (!offerIncident) return;
    let cancelled = false;
    listIncidents({ orderBy: "active-first", limit: 100 })
      .then((list) => {
        if (!cancelled) setIncidents(list);
      })
      .catch(() => {
        if (!cancelled) setIncidents(null);
      });
    return () => {
      cancelled = true;
    };
  }, [offerIncident]);

  function change<K extends keyof VictimFormValues>(key: K, value: VictimFormValues[K]) {
    setValues((current) => ({ ...current, [key]: value }));
  }

  async function submit() {
    if (busy) return;
    setFailure(null);
    const result = validateVictimForm(values);
    if (!result.ok) {
      setErrors(result.errors);
      return;
    }
    setErrors({});
    setBusy(true);
    const saved = await onSubmit(offerIncident ? { ...result.data, incidentId } : result.data);
    setBusy(false);
    // On success the screen navigates away; on failure everything typed stays.
    if (!saved.ok) setFailure(saved.message);
  }

  return (
    <View style={{ gap: spacing.lg }}>
      <TextField
        label="Name or temporary label (required)"
        helper="For example: Unknown male, blue jacket"
        value={values.label}
        onChangeText={(text) => change("label", text)}
        error={errors.label}
        maxLength={VICTIM_LIMITS.labelMax + 20}
        autoCapitalize="sentences"
        autoComplete="off"
      />
      <TextField
        label="Area (optional)"
        helper="Where the person was found, or last seen if missing. For example: Block C, Camp 2"
        value={values.area}
        onChangeText={(text) => change("area", text)}
        error={errors.area}
        maxLength={VICTIM_LIMITS.areaMax + 20}
        autoCapitalize="sentences"
        autoComplete="off"
      />
      <ChoiceGroup
        label="Triage priority (required)"
        options={TRIAGE_OPTIONS}
        value={values.triagePriority}
        onChange={(value) => change("triagePriority", value)}
        error={errors.triagePriority}
        disabled={busy}
      />
      {values.triagePriority === "MISSING" ? (
        <Text style={{ ...typography.supporting, color: colors.textSecondary }}>
          Missing means the person has not been found. The record can only be Registered or Closed. When the person is found, change the triage priority.
        </Text>
      ) : null}
      <ChoiceGroup
        label="Record status"
        options={STATUS_OPTIONS}
        value={values.status}
        onChange={(value) => change("status", value)}
        error={errors.status}
        disabled={busy}
      />
      <TextField
        label="Age (optional)"
        helper="Leave empty if unknown"
        value={values.ageText}
        onChangeText={(text) => change("ageText", text.replace(/[^0-9]/g, "").slice(0, 3))}
        error={errors.age}
        keyboardType="number-pad"
        inputMode="numeric"
        maxLength={3}
        autoComplete="off"
      />
      <TextField
        label="Notes (optional)"
        helper={`${values.notes.length} of ${VICTIM_LIMITS.notesMax} characters`}
        value={values.notes}
        onChangeText={(text) => change("notes", text)}
        error={errors.notes}
        multiline
        autoComplete="off"
      />
      {offerIncident ? (
        <View style={{ gap: spacing.sm }}>
          {incidents === undefined ? (
            <Text style={{ ...typography.supporting, color: colors.textSecondary }}>Incident (optional): loading...</Text>
          ) : incidents === null ? (
            <Text style={{ ...typography.supporting, color: colors.textSecondary }}>
              Incident (optional): the list could not be loaded. You can still save the victim without one.
            </Text>
          ) : incidents.length === 0 ? (
            <>
              <Text style={{ ...typography.supporting, fontWeight: "700", color: colors.textPrimary }}>Incident (optional)</Text>
              <Text style={{ ...typography.supporting, color: colors.textSecondary }}>
                No incidents available. You can save the victim without one and link it later.
              </Text>
            </>
          ) : (
            <>
              <ChoiceGroup
                label="Incident (optional)"
                options={incidents.map((incident) => ({
                  value: incident.id,
                  label: `${incident.title} (${INCIDENT_STATUS_LABELS[incident.status]})`,
                  color: incidentStatusColors[incident.status],
                }))}
                value={incidentId}
                onChange={setIncidentId}
                disabled={busy}
              />
              <Text style={{ ...typography.supporting, color: colors.textSecondary }}>
                {incidentId === null ? "No incident selected." : "Incident selected."}
              </Text>
              {incidentId !== null ? (
                <Button label="Clear incident" variant="secondary" onPress={() => setIncidentId(null)} disabled={busy} />
              ) : null}
            </>
          )}
        </View>
      ) : null}
      {failure ? <StatusIndicator label={failure} variant="alert" /> : null}
      <Button label={submitLabel} onPress={submit} busy={busy} />
      <Button label="Cancel" variant="secondary" onPress={onCancel} disabled={busy} />
    </View>
  );
}
