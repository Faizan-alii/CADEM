import { CameraView, useCameraPermissions } from "expo-camera";
import { useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Linking, StyleSheet, Text, View } from "react-native";

import { useAuth } from "@/auth/AuthProvider";
import { Button } from "@/components/Button";
import { Screen } from "@/components/Screen";
import { ScreenHeading } from "@/components/ScreenHeading";
import { StatusIndicator } from "@/components/StatusIndicator";
import { colors, radius, sizing, spacing, typography } from "@/constants/theme";
import { SCHEMA_VERSION } from "@/data/schema";
import { getOrCreateDeviceId } from "@/data/syncRepository";
import { planImport, runImport } from "@/sync/importer";
import type { SyncPlan } from "@/sync/plan";
import { ReceiverSession, parseQr, type ReceiverState } from "@/sync/session";
import { TRANSPORT_UNAVAILABLE_MESSAGE, getPhoneTransport } from "@/sync/transport";

type Counts = { inserted: number; updated: number; unchanged: number; keptLocal: number; conflicts: number; failed: number };
type View_ = {
  state: ReceiverState;
  senderName: string | null;
  verificationCode: string | null;
  received: number;
  total: number;
  errorMessage: string | null;
  invalidCount: number;
};

function copyOf(session: ReceiverSession): View_ {
  return {
    state: session.state,
    senderName: session.sender?.name ?? null,
    verificationCode: session.verificationCode,
    received: session.progress.received,
    total: session.progress.total,
    errorMessage: session.errorMessage,
    invalidCount: session.invalid.length,
  };
}

type Phase = "intro" | "scan" | "session" | "preview" | "importing" | "report";

export default function ReceiveData() {
  const router = useRouter();
  const { state: auth } = useAuth();
  const deviceName = auth.status === "unlocked" ? auth.profile.displayName : "CADEM phone";
  const [permission, requestPermission] = useCameraPermissions();
  const sessionRef = useRef<ReceiverSession | null>(null);
  const scanned = useRef(false);
  const [phase, setPhase] = useState<Phase>("intro");
  const [view, setView] = useState<View_ | null>(null);
  const [plan, setPlan] = useState<SyncPlan | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [report, setReport] = useState<{ ok: boolean; message: string; counts: Counts | null }>({ ok: false, message: "", counts: null });

  useEffect(() => {
    return () => {
      void sessionRef.current?.cancel();
    };
  }, []);

  async function onScanned(text: string) {
    if (scanned.current) return; // the camera reports the same code many times
    scanned.current = true;
    const parsed = parseQr(text);
    if (!parsed.ok) {
      setProblem(parsed.reason);
      setPhase("intro");
      return;
    }
    const transport = getPhoneTransport();
    if (!transport) {
      setProblem(TRANSPORT_UNAVAILABLE_MESSAGE);
      setPhase("intro");
      return;
    }
    setProblem(null);
    setPhase("session");
    const session = new ReceiverSession({
      connector: transport.connector,
      deviceId: await getOrCreateDeviceId(),
      deviceName,
      schemaVersion: SCHEMA_VERSION,
      onChange: (changed) => setView(copyOf(changed)),
    });
    sessionRef.current = session;
    await session.start(parsed.data);
    if (session.state === "ready" && session.sender) {
      try {
        setPlan(await planImport(session.incoming, session.sender.deviceId));
        setPhase("preview");
      } catch {
        setProblem("This phone could not be checked against the incoming data. Nothing was changed.");
        await session.cancel();
        setPhase("intro");
      }
    }
  }

  async function confirmImport() {
    const session = sessionRef.current;
    if (!session || !plan || !session.sender || phase !== "preview") return;
    setPhase("importing");
    const outcome = await runImport(plan, session.sender.deviceId);
    if (outcome.ok) {
      await session.finish({ status: "SYNCED", ...outcome.counts });
      setReport({ ok: true, message: "Sync finished.", counts: outcome.counts });
    } else {
      await session.finish({ status: "SYNC_FAILED", inserted: 0, updated: 0, unchanged: 0, keptLocal: 0, conflicts: 0, failed: 0 });
      setReport({ ok: false, message: outcome.message, counts: null });
    }
    setPhase("report");
  }

  async function cancel() {
    await sessionRef.current?.cancel();
    sessionRef.current = null;
    router.back();
  }

  function again() {
    sessionRef.current = null;
    scanned.current = false;
    setView(null);
    setPlan(null);
    setProblem(null);
    setPhase("intro");
  }

  const failedState = view && ["failed", "denied", "cancelled"].includes(view.state);

  return (
    <Screen>
      <ScreenHeading title="Receive Data" description="Device B: scan the code on the sending phone." />

      {phase === "intro" ? (
        <>
          {problem ? <StatusIndicator label={problem} variant="alert" /> : null}
          <Text style={styles.text}>
            Both phones must be on the same Wi-Fi network. After scanning you will see a preview of what would change.
            Nothing is saved until you confirm.
          </Text>
          {permission === null ? null : permission.granted ? (
            <Button label="Scan QR code" onPress={() => { scanned.current = false; setPhase("scan"); }} />
          ) : permission.canAskAgain ? (
            <>
              <Text style={styles.text}>CADEM uses the camera only to read the sync QR code. Nothing is photographed or saved.</Text>
              <Button label="Allow camera" onPress={() => void requestPermission()} />
            </>
          ) : (
            <>
              <StatusIndicator label="Camera permission is turned off for this app." variant="alert" />
              <Text style={styles.text}>Open Android settings, choose Permissions, and allow Camera for Expo Go.</Text>
              <Button label="Open settings" onPress={() => void Linking.openSettings()} />
            </>
          )}
          <Button label="Back" variant="secondary" onPress={() => router.back()} />
        </>
      ) : null}

      {phase === "scan" ? (
        <>
          <View style={styles.cameraBox}>
            <CameraView style={styles.camera} facing="back" barcodeScannerSettings={{ barcodeTypes: ["qr"] }} onBarcodeScanned={(event) => void onScanned(event.data)} />
          </View>
          <Text style={styles.text}>Point the camera at the QR code on the sending phone.</Text>
          <Button label="Cancel" variant="secondary" onPress={() => setPhase("intro")} />
        </>
      ) : null}

      {phase === "session" ? (
        <>
          {failedState || view?.state === "failed" ? (
            <>
              <StatusIndicator
                label={view?.state === "denied" ? "The sender did not approve this phone." : (view?.errorMessage ?? "The transfer did not finish. Nothing was changed.")}
                variant="alert"
              />
              <Button label="Try again" onPress={again} />
              <Button label="Back" variant="secondary" onPress={() => router.back()} />
            </>
          ) : (
            <>
              <StatusIndicator
                label={
                  view?.state === "connecting" ? "Connecting to the sender..." :
                  view?.state === "awaiting-approval" ? "Waiting for the sender to approve..." :
                  `Receiving... ${view?.received ?? 0} of ${view?.total ?? 0} parts`
                }
              />
              {view?.verificationCode ? <Text style={styles.text}>Code on this phone: {view.verificationCode.slice(0, 3)} {view.verificationCode.slice(3)}. It must match the sender's screen.</Text> : null}
              <Button label="Cancel" variant="secondary" onPress={() => void cancel()} />
            </>
          )}
        </>
      ) : null}

      {phase === "preview" && plan ? (
        <>
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Synchronization Preview</Text>
            <Text style={styles.text}>From: {view?.senderName ?? "sender"}</Text>
            <Text style={styles.text}>{plan.counts.total + (view?.invalidCount ?? 0)} records received</Text>
            <Text style={styles.line}>{plan.counts.inserted} new records</Text>
            <Text style={styles.line}>{plan.counts.updated} existing records to update</Text>
            <Text style={styles.line}>{plan.counts.unchanged} unchanged records</Text>
            <Text style={styles.line}>{plan.counts.keptLocal} kept because this phone has newer changes</Text>
            <Text style={styles.line}>{plan.counts.conflicts} conflicts requiring review</Text>
            <Text style={styles.line}>{plan.counts.failed + (view?.invalidCount ?? 0)} records that failed checks</Text>
          </View>
          {plan.counts.conflicts > 0 ? <StatusIndicator label="Conflicting records are not changed. Your version is kept and the other one is saved for review." /> : null}
          <Text style={styles.text}>A safety copy of your data is made first. If anything goes wrong the import is undone. Nothing on this phone is deleted.</Text>
          <Button label="Import now" onPress={() => void confirmImport()} />
          <Button label="Cancel" variant="secondary" onPress={() => void cancel()} />
        </>
      ) : null}

      {phase === "importing" ? <StatusIndicator label="Importing... please wait." /> : null}

      {phase === "report" ? (
        <>
          <StatusIndicator label={report.ok ? report.message : report.message} variant={report.ok ? "info" : "alert"} />
          {report.counts ? (
            <View style={styles.card}>
              <Text style={styles.line}>{report.counts.inserted} new records added</Text>
              <Text style={styles.line}>{report.counts.updated} existing records updated</Text>
              <Text style={styles.line}>{report.counts.unchanged} unchanged</Text>
              <Text style={styles.line}>{report.counts.keptLocal} kept (this phone had newer changes)</Text>
              <Text style={styles.line}>{report.counts.conflicts} conflicts for review (see Sync Center)</Text>
              <Text style={styles.line}>{report.counts.failed} records failed checks</Text>
            </View>
          ) : null}
          <Button label="Done" onPress={() => router.dismissTo("/sync")} />
        </>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  text: { ...typography.body, color: colors.textSecondary },
  line: { ...typography.body, color: colors.textPrimary },
  cameraBox: { height: 340, borderRadius: radius.md, overflow: "hidden", borderWidth: 3, borderColor: colors.yellow },
  camera: { flex: 1 },
  card: {
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderWidth: sizing.border,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  cardTitle: { ...typography.sectionTitle, color: colors.textPrimary },
});
