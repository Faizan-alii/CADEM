import { useState } from "react";
import { View } from "react-native";

import { Button } from "@/components/Button";
import { StatusIndicator } from "@/components/StatusIndicator";
import { TextField } from "@/components/TextField";
import { spacing } from "@/constants/theme";
import { SUPPLY_LIMITS, type Supply } from "@/data/models";
import {
  type SupplyFormData,
  type SupplyFormErrors,
  type SupplyFormValues,
  validateSupplyForm,
} from "@/inventory/supplyForm";

type SupplyFormProps = {
  initial?: Supply;
  submitLabel: string;
  // Saves the supply. Resolves only after the database has answered.
  onSubmit: (data: SupplyFormData) => Promise<{ ok: true } | { ok: false; message: string }>;
  onCancel: () => void;
};

// Used for both adding and editing.
export function SupplyForm({ initial, submitLabel, onSubmit, onCancel }: SupplyFormProps) {
  const [values, setValues] = useState<SupplyFormValues>({
    name: initial?.name ?? "",
    unit: initial?.unit ?? "",
    quantityText: initial ? String(initial.quantity) : "",
    minStockText: initial ? String(initial.minStock) : "",
  });
  const [errors, setErrors] = useState<SupplyFormErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function change<K extends keyof SupplyFormValues>(key: K, value: SupplyFormValues[K]) {
    setValues((current) => ({ ...current, [key]: value }));
  }

  async function submit() {
    if (busy) return;
    setFailure(null);
    const result = validateSupplyForm(values);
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
        label="Supply name (required)"
        helper="For example: Bandages"
        value={values.name}
        onChangeText={(text) => change("name", text)}
        error={errors.name}
        maxLength={SUPPLY_LIMITS.nameMax + 20}
        autoCapitalize="sentences"
        autoComplete="off"
      />
      <TextField
        label="Unit (required)"
        helper="For example: box, bottle, pack"
        value={values.unit}
        onChangeText={(text) => change("unit", text)}
        error={errors.unit}
        maxLength={SUPPLY_LIMITS.unitMax + 10}
        autoCapitalize="none"
        autoComplete="off"
      />
      <TextField
        label="Quantity in stock (required)"
        helper="Whole number. Use 0 if there is none."
        value={values.quantityText}
        onChangeText={(text) => change("quantityText", text.replace(/[^0-9]/g, "").slice(0, 7))}
        error={errors.quantity}
        keyboardType="number-pad"
        inputMode="numeric"
        maxLength={7}
        autoComplete="off"
      />
      <TextField
        label="Minimum stock (required)"
        helper="The item shows LOW STOCK when the quantity is at or below this number."
        value={values.minStockText}
        onChangeText={(text) => change("minStockText", text.replace(/[^0-9]/g, "").slice(0, 7))}
        error={errors.minStock}
        keyboardType="number-pad"
        inputMode="numeric"
        maxLength={7}
        autoComplete="off"
      />
      {failure ? <StatusIndicator label={failure} variant="alert" /> : null}
      <Button label={submitLabel} onPress={submit} busy={busy} />
      <Button label="Cancel" variant="secondary" onPress={onCancel} disabled={busy} />
    </View>
  );
}
