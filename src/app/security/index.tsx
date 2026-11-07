import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { Alert, StyleSheet, Text, View } from "react-native";

import { useAuth } from "@/auth/AuthProvider";
import { lockTimeoutLabel } from "@/auth/lockPolicy";
import { Button } from "@/components/Button";
import { ChoiceGroup } from "@/components/ChoiceGroup";
import { ChangePinForm } from "@/components/profile/ChangePinForm";
import { Screen } from "@/components/Screen";
import { ScreenHeading } from "@/components/ScreenHeading";
import { SectionHeading } from "@/components/SectionHeading";
import { StatusIndicator } from "@/components/StatusIndicator";
import { LOCK_TIMEOUT_OPTIONS_MS } from "@/constants/policy";
import { colors, radius, sizing, spacing, typography } from "@/constants/theme";
import { shortId } from "@/audit/describe";
import { getOrCreateDeviceId } from "@/data/syncRepository";

const OPTIONS = LOCK_TIMEOUT_OPTIONS_MS.map((ms) => ({ value: String(ms), label: lockTimeoutLabel(ms) }));

// Only what really exists is offered: the PIN lock is always on (it cannot be switched off), how soon the app locks after
// it was left, PIN change, and the audit history. There is no biometric unlock in this version.
export default function Security() {
  const { state, lockTimeoutMs, setLockTimeout, lock } = useAuth();
  const router = useRouter();
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    getOrCreateDeviceId()
      .then(setDeviceId)
      .catch(() => setDeviceId(null));
  }, []);

  if (state.status !== "unlocked") return null; // the lock gate normally prevents this

  const choose = (value: string) => {
    const ms = Number(value);
    if (ms === lockTimeoutMs) return;
    const save = async () => {
      const ok = await setLockTimeout(ms);
      setMessage(ok ? `Auto-lock set: ${lockTimeoutLabel(ms)}.` : "Could not save this setting. Please try again.");
    };
    // A longer wait weakens protection, so it asks first. Going back to a shorter wait needs no question.
    if (ms > lockTimeoutMs) {
      Alert.alert(
        "Lock later?",
        `If someone picks up your phone within that time after you leave CADEM, they will see the records without a PIN. Set auto-lock to "${lockTimeoutLabel(ms)}"?`,
        [
          { text: "Cancel", style: "cancel" },
          { text: "Yes, change", onPress: () => void save() },
        ],
      );
    } else {
      void save();
    }
  };

  return (
    <Screen keyboardAware>
      <ScreenHeading title="Security" description="Works without internet. Everything here is stored on this phone." />

      <SectionHeading title="App lock" />
      <View style={styles.card}>
        <Text style={styles.strong}>PIN lock: On</Text>
        <Text style={styles.text}>CADEM asks for your 6-digit PIN every time it starts. This cannot be switched off.</Text>
        <Text style={styles.text}>After 5 wrong PINs you must wait (30 seconds, growing to 15 minutes). You are never locked out for good, and no data is deleted.</Text>
      </View>

      <SectionHeading title="Auto-lock" />
      <Text style={styles.text}>When you leave the app and come back, CADEM asks for the PIN again:</Text>
      <ChoiceGroup label="Ask for the PIN" options={OPTIONS} value={String(lockTimeoutMs)} onChange={choose} hideLabel />
      {message ? <StatusIndicator label={message} variant="info" /> : null}
      <Button label="Lock app now" variant="secondary" onPress={lock} />

      <SectionHeading title="Change PIN" />
      <ChangePinForm />

      <SectionHeading title="Audit history" />
      <Text style={styles.text}>See who changed a victim, incident or supply, what changed, and when.</Text>
      <Button label="Open audit history" onPress={() => router.navigate("/security/audit")} />

      <SectionHeading title="Backup & Restore" />
      <Text style={styles.text}>Save your records to a password-protected file, or put a saved backup back on this phone.</Text>
      <Button label="Open Backup & Restore" onPress={() => router.navigate("/backup")} />

      <SectionHeading title="This device" />
      <View style={styles.card}>
        <Text style={styles.label}>Device ID (short)</Text>
        <Text style={styles.text} selectable>
          {deviceId ? shortId(deviceId) : "Not available"}
        </Text>
      </View>

      <SectionHeading title="What this does not do" />
      <Text style={styles.text}>
        The PIN keeps casual users out. The database file itself is not encrypted, and the audit history is not tamper-proof. If you forget your PIN there is no reset that keeps your data, so write it down somewhere safe.
      </Text>
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderWidth: sizing.border,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  strong: { ...typography.body, color: colors.textPrimary, fontWeight: "700" },
  label: { ...typography.meta, color: colors.textMuted },
  text: { ...typography.body, color: colors.textSecondary },
});
