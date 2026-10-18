import { useState } from "react";
import { View } from "react-native";

import { Button } from "@/components/Button";
import { ChoiceGroup, type ChoiceOption } from "@/components/ChoiceGroup";
import { StatusIndicator } from "@/components/StatusIndicator";
import { TextField } from "@/components/TextField";
import { spacing, triageColors } from "@/constants/theme";
import {
  TRIAGE_LABELS,
  TRIAGE_PRIORITIES,
  VICTIM_LIMITS,
  VICTIM_STATUSES,
  VICTIM_STATUS_LABELS,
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
  submitLabel: string;
  // Saves the record. Resolves only after the database has answered.
  onSubmit: (data: VictimFormData) => Promise<{ ok: true } | { ok: false; message: string }>;
  onCancel: () => void;
};

// Used for both adding and editing. Nothing is pre-selected for triage priority on a new record:
// the rescuer must choose it.
export function VictimForm({ initial, submitLabel, onSubmit, onCancel }: VictimFormProps) {
  const [values, setValues] = useState<VictimFormValues>({
    label: initial?.label ?? "",
    ageText: initial?.ageYears != null ? String(initial.ageYears) : "",
    triagePriority: initial?.triagePriority ?? null,
    status: initial?.status ?? "REGISTERED",
    notes: initial?.notes ?? "",
  });
  const [errors, setErrors] = useState<VictimFormErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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
    const saved = await onSubmit(result.data);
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
      <ChoiceGroup
        label="Triage priority (required)"
        options={TRIAGE_OPTIONS}
        value={values.triagePriority}
        onChange={(value) => change("triagePriority", value)}
        error={errors.triagePriority}
        disabled={busy}
      />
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
      {failure ? <StatusIndicator label={failure} variant="alert" /> : null}
      <Button label={submitLabel} onPress={submit} busy={busy} />
      <Button label="Cancel" variant="secondary" onPress={onCancel} disabled={busy} />
    </View>
  );
}
