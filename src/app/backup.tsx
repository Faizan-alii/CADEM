import { useState } from "react";
import { Alert, StyleSheet, Text, View } from "react-native";

import { createBackupFile, pickBackupFile } from "@/backup/files";
import {
  BACKUP_TABLES,
  BACKUP_TABLE_LABELS,
  BackupError,
  checkBackupPassword,
  decryptBackup,
  type BackupPayload,
} from "@/backup/format";
import { Button } from "@/components/Button";
import { Screen } from "@/components/Screen";
import { ScreenHeading } from "@/components/ScreenHeading";
import { SectionHeading } from "@/components/SectionHeading";
import { StatusIndicator } from "@/components/StatusIndicator";
import { TextField } from "@/components/TextField";
import { colors, radius, sizing, spacing, typography } from "@/constants/theme";
import { previewOf, restoreBlocker, restoreTables, RestoreFailed } from "@/data/backupRepository";
import { createRestoreSafetyCopy } from "@/data/database";
import { formatTime } from "@/victims/format";

type Notice = { text: string; ok: boolean } | null;

// Backup and restore of the records on THIS phone. Works without internet. This is not synchronization: nothing is sent
// anywhere. The file is protected by a password the user chooses; CADEM does not store it, so it cannot be recovered.
export default function BackupScreen() {
  // Create
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [creating, setCreating] = useState(false);
  const [createNotice, setCreateNotice] = useState<Notice>(null);

  // Restore
  const [picked, setPicked] = useState<{ name: string; text: string } | null>(null);
  const [restorePassword, setRestorePassword] = useState("");
  const [checking, setChecking] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [payload, setPayload] = useState<BackupPayload | null>(null);
  const [restoreNotice, setRestoreNotice] = useState<Notice>(null);

  const passwordProblem = password.length > 0 ? checkBackupPassword(password) : null;
  const mismatch = again.length > 0 && again !== password ? "The two passwords are not the same." : null;
  const canCreate = password.length > 0 && !passwordProblem && again === password && !creating;

  const create = () => {
    Alert.alert(
      "Create a backup?",
      "The backup holds victim, incident and supply records. It is protected by your password. CADEM cannot recover this password: if you forget it, the backup cannot be opened.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Create backup",
          onPress: async () => {
            setCreating(true);
            setCreateNotice(null);
            const result = await createBackupFile(password);
            setCreating(false);
            if (result.ok) {
              setPassword("");
              setAgain("");
              setCreateNotice({
                text: result.shared ? `Backup created: ${result.fileName}. Keep the file and the password safe.` : `Backup created: ${result.fileName}, but this phone cannot share files.`,
                ok: true,
              });
            } else {
              setCreateNotice({ text: result.message, ok: false });
            }
          },
        },
      ],
    );
  };

  const choose = async () => {
    setRestoreNotice(null);
    setPayload(null);
    const result = await pickBackupFile();
    if (result.ok) {
      setPicked({ name: result.name, text: result.text });
      setRestorePassword("");
    } else if (!result.cancelled) {
      setRestoreNotice({ text: result.message, ok: false });
    }
  };

  const check = async () => {
    if (!picked) return;
    setChecking(true);
    setRestoreNotice(null);
    try {
      const opened = await decryptBackup(picked.text, restorePassword);
      const blocker = restoreBlocker(opened);
      if (blocker) {
        setPayload(null);
        setRestoreNotice({ text: blocker, ok: false });
      } else {
        setPayload(opened);
      }
    } catch (error) {
      setPayload(null);
      setRestoreNotice({ text: error instanceof BackupError ? error.message : "The backup could not be checked.", ok: false });
    }
    setChecking(false);
  };

  const restore = () => {
    if (!payload) return;
    Alert.alert(
      "Replace your data?",
      "This REPLACES the victims, incidents, supplies and audit history on this phone with the backup. Your current data is first copied to a safety file on this phone. This cannot be undone from inside CADEM.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Yes, replace",
          style: "destructive",
          onPress: async () => {
            setRestoring(true);
            try {
              await restoreTables(payload, createRestoreSafetyCopy);
              setRestoreNotice({ text: "Restore finished. Your previous data was copied to a safety file on this phone first.", ok: true });
              setPayload(null);
              setPicked(null);
              setRestorePassword("");
            } catch (error) {
              setRestoreNotice({
                text: error instanceof RestoreFailed ? error.message : "The restore failed. Your current data was not changed.",
                ok: false,
              });
            }
            setRestoring(false);
          },
        },
      ],
    );
  };

  const preview = payload ? previewOf(payload) : null;

  return (
    <Screen keyboardAware>
      <ScreenHeading title="Backup & Restore" description="Works without internet. Files stay on your phone unless you share them." />

      <SectionHeading title="Create a backup" />
      <Text style={styles.text}>
        Saves victims, incidents, supplies, rescuer names and the audit history in one protected file. It does not include your PIN, and it does not copy this phone's identity or its sync links.
      </Text>
      <TextField
        label="Backup password"
        helper="At least 8 characters. Write it down: it cannot be recovered."
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        error={passwordProblem}
      />
      <TextField label="Repeat password" value={again} onChangeText={setAgain} secureTextEntry autoCapitalize="none" autoCorrect={false} error={mismatch} />
      <Button label="Create backup" onPress={create} busy={creating} disabled={!canCreate} />
      {!canCreate && !creating ? <Text style={styles.hint}>Enter the same password twice to continue.</Text> : null}
      {createNotice ? <StatusIndicator label={createNotice.text} variant={createNotice.ok ? "info" : "alert"} /> : null}

      <SectionHeading title="Restore a backup" />
      <Text style={styles.text}>Choose a backup file made by CADEM. Nothing changes until you confirm.</Text>
      <Button label={picked ? "Choose a different file" : "Choose backup file"} variant="secondary" onPress={choose} />
      {picked ? (
        <View style={styles.card}>
          <Text style={styles.strong}>{picked.name}</Text>
          <TextField label="Backup password" value={restorePassword} onChangeText={setRestorePassword} secureTextEntry autoCapitalize="none" autoCorrect={false} />
          <Button label="Check backup" onPress={check} busy={checking} disabled={restorePassword.length === 0 || checking} />
        </View>
      ) : null}

      {preview ? (
        <View style={styles.card}>
          <Text style={styles.strong}>This backup is valid</Text>
          <Text style={styles.text}>Made on {formatTime(preview.createdAt)} (UTC) by CADEM {preview.appVersion}.</Text>
          {BACKUP_TABLES.map((table) => (
            <Text key={table} style={styles.text}>
              {BACKUP_TABLE_LABELS[table]}: {preview.counts[table]}
            </Text>
          ))}
          <StatusIndicator label="Restoring replaces the records on this phone." variant="alert" />
          <Button label="Replace my data with this backup" onPress={restore} busy={restoring} disabled={restoring} />
        </View>
      ) : null}
      {restoreNotice ? <StatusIndicator label={restoreNotice.text} variant={restoreNotice.ok ? "info" : "alert"} /> : null}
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
  text: { ...typography.body, color: colors.textSecondary },
  hint: { ...typography.supporting, color: colors.textMuted },
});
