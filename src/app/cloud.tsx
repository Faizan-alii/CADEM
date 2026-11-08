import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { Alert, StyleSheet, Text, View } from "react-native";

import { Button } from "@/components/Button";
import { ChoiceGroup } from "@/components/ChoiceGroup";
import { Screen } from "@/components/Screen";
import { ScreenHeading } from "@/components/ScreenHeading";
import { SectionHeading } from "@/components/SectionHeading";
import { StatusIndicator } from "@/components/StatusIndicator";
import { TextField } from "@/components/TextField";
import { colors, radius, sizing, spacing, typography } from "@/constants/theme";
import { useCloud, type LinkPreview } from "@/cloud/CloudProvider";
import { STATUS_HELP, STATUS_LABEL } from "@/cloud/eligibility";
import { formatTime } from "@/victims/format";

const ON_OFF = [
  { value: "off", label: "Off" },
  { value: "on", label: "On" },
];
const WIFI = [
  { value: "wifi", label: "Wi-Fi only" },
  { value: "any", label: "Wi-Fi or mobile data" },
];

function previewText(p: LinkPreview): string {
  return [
    "On this phone:",
    `  Incidents ${p.local.incidents}, Victims ${p.local.victims}, Supplies ${p.local.supplies}`,
    "In the cloud:",
    `  Incidents ${p.cloud.incidents}, Victims ${p.cloud.victims}, Supplies ${p.cloud.supplies}`,
    "",
    "CADEM will add what is missing on each side, keep both versions of anything that differs, and never erase either side.",
  ].join("\n");
}

// Cloud account and synchronization. Separate from the phone-to-phone Sync Center. CADEM works fully without any of this.
export default function CloudScreen() {
  const cloud = useCloud();
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [working, setWorking] = useState<"in" | "up" | "link" | null>(null);
  const [notice, setNotice] = useState<{ text: string; ok: boolean } | null>(null);

  useFocusEffect(
    useCallback(() => {
      void cloud.refresh();
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []),
  );

  const authenticate = async (mode: "in" | "up") => {
    setWorking(mode);
    setNotice(null);
    const result = mode === "in" ? await cloud.signIn(email, password) : await cloud.signUp(email, password);
    setWorking(null);
    if (!result.ok) {
      setNotice({ text: result.message, ok: false });
      return;
    }
    setPassword("");
    if (result.needsConfirmation) setNotice({ text: "Account created. Check your email to confirm it, then sign in.", ok: true });
  };

  const link = async () => {
    setWorking("link");
    setNotice(null);
    const result = await cloud.previewLink();
    setWorking(null);
    if (!result.ok) {
      setNotice({ text: result.message, ok: false });
      return;
    }
    Alert.alert("Initial cloud synchronization", previewText(result.preview), [
      { text: "Cancel", style: "cancel" },
      {
        text: "Link and synchronize",
        onPress: async () => {
          const done = await cloud.confirmLink(result.preview.workspaceId);
          setNotice(done.ok ? { text: "Linked. The first synchronization is starting.", ok: true } : { text: done.message ?? "Could not link.", ok: false });
        },
      },
    ]);
  };

  const unlink = () =>
    Alert.alert("Unlink this phone?", "This phone stops using the cloud workspace. Every record on this phone stays, and nothing is deleted in the cloud. Linking again later starts with a comparison.", [
      { text: "Cancel", style: "cancel" },
      { text: "Unlink", style: "destructive", onPress: () => void cloud.unlink() },
    ]);

  const signOut = () =>
    Alert.alert("Sign out of the cloud?", "Your records and pending changes stay on this phone. Cloud sync pauses until you sign in again with the same account.", [
      { text: "Cancel", style: "cancel" },
      { text: "Sign out", onPress: () => void cloud.signOut() },
    ]);

  const canSync = cloud.status === "pending" || cloud.status === "synced" || cloud.status === "failed" || cloud.status === "needs-review";
  const last = cloud.lastOutcome;

  return (
    <Screen keyboardAware>
      <ScreenHeading title="Cloud Sync" description="Optional. CADEM works fully offline; the cloud only adds a shared copy for your own devices." />

      <View style={styles.card}>
        <Text style={styles.strong}>{STATUS_LABEL[cloud.status]}</Text>
        <Text style={styles.text}>{STATUS_HELP[cloud.status]}</Text>
        {cloud.configProblem ? <Text style={styles.hint}>{cloud.configProblem}</Text> : null}
      </View>

      {cloud.configured ? (
        <>
          <SectionHeading title="Cloud account" />
          {cloud.user ? (
            <>
              <Text style={styles.text}>Signed in as {cloud.user.email ?? "your account"}.</Text>
              <Button label="Sign out" variant="secondary" onPress={signOut} />
            </>
          ) : (
            <>
              <Text style={styles.text}>This is separate from your PIN. Your records stay on this phone either way.</Text>
              <TextField label="Email" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} autoComplete="email" />
              <TextField label="Password" value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" autoCorrect={false} helper="At least 8 characters." />
              <Button label="Sign in" onPress={() => void authenticate("in")} busy={working === "in"} disabled={!email || !password || working !== null} />
              <Button label="Create account" variant="secondary" onPress={() => void authenticate("up")} busy={working === "up"} disabled={!email || password.length < 8 || working !== null} />
            </>
          )}

          {cloud.user && !cloud.link ? (
            <>
              <SectionHeading title="Link this phone" />
              <Text style={styles.text}>Before anything is copied you will see how many records are on each side and confirm.</Text>
              <Button label="Link this phone" onPress={() => void link()} busy={working === "link"} disabled={working !== null} />
            </>
          ) : null}

          {cloud.link ? (
            <>
              <SectionHeading title="Cloud synchronization" />
              <ChoiceGroup label="Cloud sync" options={ON_OFF} value={cloud.prefs.enabled ? "on" : "off"} onChange={(v) => void cloud.setEnabled(v === "on")} />
              <ChoiceGroup label="Network to use" options={WIFI} value={cloud.prefs.wifiOnly ? "wifi" : "any"} onChange={(v) => void cloud.setWifiOnly(v === "wifi")} />
              <Text style={styles.hint}>Wi-Fi only means mobile data is never used for the cloud. Phone-to-phone sync is not affected.</Text>

              <View style={styles.card}>
                <Text style={styles.label}>Pending changes</Text>
                <Text style={styles.text}>{cloud.pending}</Text>
                <Text style={styles.label}>Last successful cloud sync</Text>
                <Text style={styles.text}>{cloud.link.lastSyncedAt ? `${formatTime(cloud.link.lastSyncedAt)} (UTC)` : "Never"}</Text>
                {last && last.status !== "busy" ? (
                  <>
                    <Text style={styles.label}>Last run</Text>
                    <Text style={styles.text}>
                      {last.status === "failed"
                        ? (last.message ?? "Did not finish.")
                        : `Uploaded ${last.uploaded}, downloaded ${last.downloaded.inserted + last.downloaded.updated}, conflicts ${last.conflicts}.`}
                    </Text>
                  </>
                ) : cloud.link.lastError ? (
                  <Text style={styles.text}>{cloud.link.lastError}</Text>
                ) : null}
              </View>

              {cloud.progress ? <StatusIndicator label={cloud.progress} /> : null}
              {cloud.openConflicts > 0 ? (
                <>
                  <StatusIndicator label={`${cloud.openConflicts} record(s) changed here and in the cloud. Both versions are kept.`} variant="alert" />
                  <Button label="Review in Sync Center" variant="secondary" onPress={() => router.navigate("/sync")} />
                </>
              ) : null}

              <Button label="Sync now" onPress={() => void cloud.syncNow()} busy={cloud.syncing} disabled={!canSync || cloud.syncing} />
              {cloud.syncing ? <Button label="Cancel" variant="secondary" onPress={cloud.cancelSync} /> : null}
              {!canSync && !cloud.syncing ? <Text style={styles.hint}>Sync now is available when the status above is ready to synchronize.</Text> : null}
              <Button label="Unlink this phone" variant="secondary" onPress={unlink} />
            </>
          ) : null}
        </>
      ) : null}

      {notice ? <StatusIndicator label={notice.text} variant={notice.ok ? "info" : "alert"} /> : null}

      <SectionHeading title="Good to know" />
      <Text style={styles.text}>
        Cloud sync runs when CADEM is open: at start, when you return to it, and when internet comes back. It does not run while the app is closed. A cloud copy is not a backup: use Backup & Restore for that.
      </Text>
      <Button label="Back to Sync Center" variant="secondary" onPress={() => router.navigate("/sync")} />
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
  hint: { ...typography.supporting, color: colors.textMuted },
});
