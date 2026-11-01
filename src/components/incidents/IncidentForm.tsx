import { useState } from "react";
import { View } from "react-native";

import { Button } from "@/components/Button";
import { StatusIndicator } from "@/components/StatusIndicator";
import { TextField } from "@/components/TextField";
import { spacing } from "@/constants/theme";
import { INCIDENT_LIMITS, type Incident } from "@/data/models";
import {
  type IncidentFormData,
  type IncidentFormErrors,
  type IncidentFormValues,
  validateIncidentForm,
} from "@/incidents/incidentForm";

type IncidentFormProps = {
  initial?: Incident;
  submitLabel: string;
  // Saves the incident. Resolves only after the database has answered.
  onSubmit: (data: IncidentFormData) => Promise<{ ok: true } | { ok: false; message: string }>;
  onCancel: () => void;
};

// Used for both creating and editing. The status is not part of this form: it is changed on the
// details screen with its own explicit action.
export function IncidentForm({ initial, submitLabel, onSubmit, onCancel }: IncidentFormProps) {
  const [values, setValues] = useState<IncidentFormValues>({
    title: initial?.title ?? "",
    description: initial?.description ?? "",
  });
  const [errors, setErrors] = useState<IncidentFormErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (busy) return;
    setFailure(null);
    const result = validateIncidentForm(values);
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
        label="Incident title (required)"
        helper="For example: Flood near the river bridge"
        value={values.title}
        onChangeText={(text) => setValues((current) => ({ ...current, title: text }))}
        error={errors.title}
        maxLength={INCIDENT_LIMITS.titleMax + 20}
        autoCapitalize="sentences"
        autoComplete="off"
      />
      <TextField
        label="Description (optional)"
        helper={`${values.description.length} of ${INCIDENT_LIMITS.descriptionMax} characters`}
        value={values.description}
        onChangeText={(text) => setValues((current) => ({ ...current, description: text }))}
        error={errors.description}
        multiline
        autoComplete="off"
      />
      {failure ? <StatusIndicator label={failure} variant="alert" /> : null}
      <Button label={submitLabel} onPress={submit} busy={busy} />
      <Button label="Cancel" variant="secondary" onPress={onCancel} disabled={busy} />
    </View>
  );
}
