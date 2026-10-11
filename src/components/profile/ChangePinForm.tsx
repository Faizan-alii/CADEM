import { useState } from "react";
import { View } from "react-native";

import { useAuth } from "@/auth/AuthProvider";
import { isPinFormat, validatePin, validatePinConfirmation } from "@/auth/validation";
import { Button } from "@/components/Button";
import { PinField } from "@/components/PinField";
import { StatusIndicator } from "@/components/StatusIndicator";
import { PIN_LENGTH } from "@/constants/policy";
import { spacing } from "@/constants/theme";

type Errors = { current?: string | null; next?: string | null; confirm?: string | null };

export function ChangePinForm() {
  const { changePin } = useAuth();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [feedback, setFeedback] = useState<{ text: string; ok: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (busy) return;
    const found: Errors = {
      current: isPinFormat(current) ? null : `Enter your current ${PIN_LENGTH}-digit PIN.`,
      next: validatePin(next),
      confirm: validatePinConfirmation(next, confirmation),
    };
    setErrors(found);
    setFeedback(null);
    if (found.current || found.next || found.confirm) return;

    setBusy(true);
    const result = await changePin(current, next, confirmation);
    setBusy(false);
    // PIN fields are always cleared, so a PIN never stays on screen.
    setCurrent("");
    setNext("");
    setConfirmation("");
    setFeedback(result.ok ? { text: "PIN changed.", ok: true } : { text: result.message, ok: false });
  }

  return (
    <View style={{ gap: spacing.md }}>
      <PinField label="Current PIN" value={current} onChangeText={setCurrent} error={errors.current} />
      <PinField label="New PIN" value={next} onChangeText={setNext} error={errors.next} />
      <PinField label="Confirm new PIN" value={confirmation} onChangeText={setConfirmation} error={errors.confirm} />
      {feedback ? <StatusIndicator label={feedback.text} variant={feedback.ok ? "info" : "alert"} /> : null}
      <Button label="Change PIN" onPress={submit} busy={busy} />
    </View>
  );
}
