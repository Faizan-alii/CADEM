import { useState } from "react";
import { Text, StyleSheet } from "react-native";

import { useAuth } from "@/auth/AuthProvider";
import {
  validateDisplayName,
  validatePin,
  validatePinConfirmation,
  validateRole,
} from "@/auth/validation";
import { Button } from "@/components/Button";
import { PinField } from "@/components/PinField";
import { Screen } from "@/components/Screen";
import { ScreenHeading } from "@/components/ScreenHeading";
import { StatusIndicator } from "@/components/StatusIndicator";
import { TextField } from "@/components/TextField";
import { NAME_MAX_LENGTH, PIN_LENGTH, ROLE_MAX_LENGTH } from "@/constants/policy";
import { colors, typography } from "@/constants/theme";

type Errors = { name?: string | null; role?: string | null; pin?: string | null; confirm?: string | null };

export function SetupScreen() {
  const { setup } = useAuth();
  const [displayName, setDisplayName] = useState("");
  const [role, setRole] = useState("");
  const [pin, setPin] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (busy) return;
    const found: Errors = {
      name: validateDisplayName(displayName),
      role: validateRole(role),
      pin: validatePin(pin),
      confirm: validatePinConfirmation(pin, confirmation),
    };
    setErrors(found);
    setFailure(null);
    if (found.name || found.role || found.pin || found.confirm) return;

    setBusy(true);
    const result = await setup({ displayName, role, pin, pinConfirmation: confirmation });
    setBusy(false);
    if (!result.ok) setFailure(result.message);
    // On success the app switches to the main screen by itself.
  }

  return (
    <Screen standalone keyboardAware>
      <ScreenHeading
        eyebrow="CADEM"
        title="Set up your profile"
        description="This creates a rescuer profile stored only on this device. It is not a verified rescuer account, and nothing is sent over the internet."
      />
      <Text style={styles.note}>
        Your {PIN_LENGTH}-digit PIN keeps casual users out of the app. A short PIN gives limited protection and is not
        organizational authentication. If you forget the PIN it cannot be recovered.
      </Text>
      <TextField
        label="Display name"
        value={displayName}
        onChangeText={setDisplayName}
        error={errors.name}
        maxLength={NAME_MAX_LENGTH + 10}
        autoCapitalize="words"
        autoComplete="off"
        returnKeyType="next"
      />
      <TextField
        label="Role (optional)"
        helper={`For example: Medic, Team lead. Up to ${ROLE_MAX_LENGTH} characters.`}
        value={role}
        onChangeText={setRole}
        error={errors.role}
        maxLength={ROLE_MAX_LENGTH + 10}
        autoComplete="off"
      />
      <PinField label={`Create ${PIN_LENGTH}-digit PIN`} value={pin} onChangeText={setPin} error={errors.pin} />
      <PinField label="Confirm PIN" value={confirmation} onChangeText={setConfirmation} error={errors.confirm} />
      {failure ? <StatusIndicator label={failure} variant="alert" /> : null}
      <Button label="Create profile" onPress={submit} busy={busy} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  note: { ...typography.supporting, color: colors.textSecondary },
});
