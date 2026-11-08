import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { useCloud } from "@/cloud/CloudProvider";
import { STATUS_LABEL } from "@/cloud/eligibility";
import { Button } from "@/components/Button";
import { CardGrid } from "@/components/CardGrid";
import { Screen } from "@/components/Screen";
import { ScreenHeading } from "@/components/ScreenHeading";
import { SectionHeading } from "@/components/SectionHeading";
import { StatusIndicator } from "@/components/StatusIndicator";
import { colors, radius, sizing, spacing, typography } from "@/constants/theme";
import { toDataError } from "@/data/errors";
import { failStaleSyncRuns, listOpenConflicts, readLocalRecord, type OpenConflict } from "@/data/syncRepository";
import { describeRecord } from "@/sync/describe";
import { resolveConflict } from "@/sync/importer";
import { getPhoneTransport } from "@/sync/phoneTransport";
import { SYNC_TYPE_LABELS, validateRecord, type SyncRecordData } from "@/sync/records";
import { TRANSPORT_UNAVAILABLE_MESSAGE } from "@/sync/transport";

export default function SyncCenter() {
  const router = useRouter();
  const cloud = useCloud();
  const [conflicts, setConflicts] = useState<OpenConflict[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const transportReady = getPhoneTransport() !== null;

  // A sync that was still running when the app last stopped did not finish: mark it failed.
  useEffect(() => {
    failStaleSyncRuns().catch(() => undefined);
  }, []);

  useFocusEffect(
    useCallback(() => {
      setReload((count) => count + 1);
    }, []),
  );

  useEffect(() => {
    let cancelled = false;
    listOpenConflicts()
      .then((list) => {
        if (!cancelled) setConflicts(list);
      })
      .catch((failure: unknown) => {
        if (!cancelled) setError(toDataError(failure).userMessage);
      });
    return () => {
      cancelled = true;
    };
  }, [reload]);

  return (
    <Screen>
      <ScreenHeading title="Sync Center" description="Exchange records with another CADEM phone over the same Wi-Fi. No internet is needed." />
      <Text style={styles.text}>
        Both phones send and receive in one session, so a change made on either phone reaches the other. Each phone asks its own person
        before anything is saved. Nothing is ever deleted.
      </Text>
      {transportReady ? null : <StatusIndicator label={TRANSPORT_UNAVAILABLE_MESSAGE} variant="alert" />}
      <Button label="Start sync (show QR code)" onPress={() => router.push("/sync/host")} />
      <Button label="Join sync (scan QR code)" onPress={() => router.push("/sync/join")} />

      <SectionHeading title="Cloud Sync" />
      <Text style={styles.text}>Optional: keep a shared copy of your records in your own cloud account, for your other devices. Needs internet.</Text>
      <View style={styles.card}>
        <Text style={styles.cardLine}>Status: {STATUS_LABEL[cloud.status]}</Text>
      </View>
      <Button label="Open Cloud Sync" variant="secondary" onPress={() => router.navigate("/cloud")} />

      <SectionHeading title="Conflicts to review" />
      {error ? <StatusIndicator label={error} variant="alert" /> : null}
      {conflicts === null ? (
        <Text style={styles.text}>Loading...</Text>
      ) : conflicts.length === 0 ? (
        <Text style={styles.text}>No conflicts. A record that was changed on both phones is listed here. Your own version is always kept until you decide.</Text>
      ) : (
        <>
          <StatusIndicator label={`${conflicts.length} ${conflicts.length === 1 ? "conflict" : "conflicts"} need review`} variant="alert" />
          <CardGrid>
            {conflicts.slice(0, 20).map((conflict) => (
              <ConflictCard key={conflict.id} conflict={conflict} onResolved={() => setReload((count) => count + 1)} />
            ))}
          </CardGrid>
        </>
      )}
    </Screen>
  );
}

function Versions({ title, lines }: { title: string; lines: [string, string][] | null }) {
  return (
    <View style={styles.version}>
      <Text style={styles.versionTitle}>{title}</Text>
      {lines === null ? <Text style={styles.meta}>This phone has no such record.</Text> : lines.map(([label, value]) => (
        <Text key={label} style={styles.line}>
          {label}: {value}
        </Text>
      ))}
    </View>
  );
}

// One record that was changed on both phones. The person decides: keep this phone's version, or take the other one.
function ConflictCard({ conflict, onResolved }: { conflict: OpenConflict; onResolved: () => void }) {
  const [mine, setMine] = useState<[string, string][] | null | undefined>(undefined); // undefined = loading
  const [theirs, setTheirs] = useState<[string, string][] | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    readLocalRecord(conflict.type, conflict.recordId)
      .then((local) => {
        if (!cancelled) setMine(local ? describeRecord(conflict.type, local as SyncRecordData) : null);
      })
      .catch(() => {
        if (!cancelled) setMine(null);
      });
    try {
      const checked = validateRecord(conflict.type, JSON.parse(conflict.incomingJson));
      setTheirs(checked.ok ? describeRecord(conflict.type, checked.data as SyncRecordData) : null);
    } catch {
      setTheirs(null);
    }
    return () => {
      cancelled = true;
    };
  }, [conflict]);

  async function choose(choice: "mine" | "theirs") {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    const result = await resolveConflict(conflict.id, choice);
    setBusy(false);
    if (result.ok) onResolved();
    else setMessage(result.message);
  }

  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>{SYNC_TYPE_LABELS[conflict.type].replace(/s$/, "")} conflict</Text>
      <Text style={styles.text}>{conflict.reason}</Text>
      <Versions title="This phone (kept for now)" lines={mine ?? null} />
      <Versions title="The other phone" lines={theirs} />
      {message ? <StatusIndicator label={message} variant="alert" /> : null}
      <Button label="Keep my version" variant="secondary" onPress={() => void choose("mine")} busy={busy} />
      <Button label="Use the other phone's version" variant="secondary" onPress={() => void choose("theirs")} disabled={busy || theirs === null} />
      <Text style={styles.meta}>The choice is applied to this phone at once and reaches the other phone at the next sync.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  text: { ...typography.body, color: colors.textSecondary },
  line: { ...typography.body, color: colors.textPrimary },
  cardLine: { ...typography.body, color: colors.textPrimary, fontWeight: "700" },
  meta: { ...typography.meta, color: colors.textMuted },
  card: {
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderWidth: sizing.border,
    borderColor: colors.yellow,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  cardTitle: { ...typography.sectionTitle, color: colors.textPrimary },
  version: { gap: spacing.xs, borderTopWidth: 1, borderTopColor: colors.separator, paddingTop: spacing.sm },
  versionTitle: { ...typography.meta, color: colors.yellow, fontWeight: "800" },
});
