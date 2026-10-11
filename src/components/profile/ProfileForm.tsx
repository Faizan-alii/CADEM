import { useState } from "react";

import { useAuth } from "@/auth/AuthProvider";
import { normalizeText, validateDisplayName, validateRole } from "@/auth/validation";
import { Button } from "@/components/Button";
import { StatusIndicator } from "@/components/StatusIndicator";
import { TextField } from "@/components/TextField";
import { NAME_MAX_LENGTH, ROLE_MAX_LENGTH } from "@/constants/policy";
import type { RescuerProfile } from "@/data/types";
import { View } from "react-native";
import { spacing } from "@/constants/theme";

// Edits the only two changeable fields: display name and role.
export function ProfileForm({ profile }: { profile: RescuerProfile }) {
  const { updateProfile } = useAuth();
  const [displayName, setDisplayName] = useState(profile.displayName);
  const [role, setRole] = useState(profile.role ?? "");
  const [errors, setErrors] = useState<{ name?: string | null; role?: string | null }>({});
  const [feedback, setFeedback] = useState<{ text: string; ok: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  const changed =
    normalizeText(displayName) !== profile.displayName || normalizeText(role) !== (profile.role ?? "");

  async function save() {
    if (busy) return;
    const found = { name: validateDisplayName(displayName), role: validateRole(role) };
    setErrors(found);
    setFeedback(null);
    if (found.name || found.role) return;

    setBusy(true);
    const result = await updateProfile({ displayName, role });
    setBusy(false);
    if (result.ok) {
      setDisplayName(result.profile.displayName);
      setRole(result.profile.role ?? "");
      setFeedback({ text: "Profile saved.", ok: true });
    } else {
      setFeedback({ text: result.message, ok: false });
    }
  }

  function discard() {
    setDisplayName(profile.displayName);
    setRole(profile.role ?? "");
    setErrors({});
    setFeedback(null);
  }

  return (
    <View style={{ gap: spacing.md }}>
      <TextField
        label="Display name"
        value={displayName}
        onChangeText={setDisplayName}
        error={errors.name}
        maxLength={NAME_MAX_LENGTH + 10}
        autoCapitalize="words"
        autoComplete="off"
      />
      <TextField
        label="Role (optional)"
        value={role}
        onChangeText={setRole}
        error={errors.role}
        maxLength={ROLE_MAX_LENGTH + 10}
        autoComplete="off"
      />
      {changed ? <StatusIndicator label="Unsaved changes" /> : null}
      {feedback ? <StatusIndicator label={feedback.text} variant={feedback.ok ? "info" : "alert"} /> : null}
      <Button label="Save profile" onPress={save} busy={busy} disabled={!changed} />
      {changed ? <Button label="Discard changes" variant="secondary" onPress={discard} disabled={busy} /> : null}
    </View>
  );
}
