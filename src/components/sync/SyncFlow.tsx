import { CameraView, useCameraPermissions } from "expo-camera";
import { useRouter } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { Image, Linking, StyleSheet, Text, View } from "react-native";

import { useAuth } from "@/auth/AuthProvider";
import { Button } from "@/components/Button";
import { Screen } from "@/components/Screen";
import { ScreenHeading } from "@/components/ScreenHeading";
import { SectionHeading } from "@/components/SectionHeading";
import { StatusIndicator } from "@/components/StatusIndicator";
import { colors, radius, sizing, spacing, typography } from "@/constants/theme";
import { SCHEMA_VERSION } from "@/data/schema";
import { getOrCreateDeviceId, readBaselines } from "@/data/syncRepository";
import { planImport, readSnapshot, runImport } from "@/sync/importer";
import type { SyncPlan } from "@/sync/plan";
import { getPhoneTransport } from "@/sync/phoneTransport";
import { createQr } from "@/sync/qr";
import { SyncSession, parseQr, type SyncResult, type SyncRole, type SyncState } from "@/sync/session";
import { TRANSPORT_UNAVAILABLE_MESSAGE } from "@/sync/transport";

// A plain copy of the session for rendering (the session object itself is not React state).
type SessionView = {
  state: SyncState;
  qrText: string | null;
  verificationCode: string | null;
  expiresAt: string | null;
  peerName: string | null;
  received: number;
  receivedTotal: number;
  served: number;
  servedTotal: number;
  invalidCount: number;
  errorCode: string | null;
  errorMessage: string | null;
  errorDetail: string | null;
  ownResult: SyncResult | null;
  peerResult: SyncResult | null;
};

function copyOf(session: SyncSession): SessionView {
  return {
    state: session.state,
    qrText: session.qrText,
    verificationCode: session.verificationCode,
    expiresAt: session.expiresAt,
    peerName: session.peer?.name ?? null,
    received: session.progress.received,
    receivedTotal: session.progress.total,
    served: session.served.count,
    servedTotal: session.served.total,
    invalidCount: session.invalid.length,
    errorCode: session.errorCode,
    errorMessage: session.errorMessage,
    errorDetail: session.errorDetail,
    ownResult: session.ownResult,
    peerResult: session.peerResult,
  };
}

const END_MESSAGES: Record<string, string> = {
  expired: "The code expired before the other phone joined. Start again to make a new one.",
  "listen-failed": "Sharing could not start. Check that Wi-Fi is on and connected to a network.",
  interrupted: "The connection to the other phone was lost. Nothing was imported unless it says so below.",
  "send-failed": "The data could not be sent.",
  integrity: "Some data was damaged during the transfer and could not be repaired. Nothing was imported.",
  "too-many-attempts": "Too many unknown connection attempts. The code was cancelled.",
  "cancelled-by-peer": "The other phone cancelled.",
  unreachable: "The other phone could not be reached. Check that both phones are on the same Wi-Fi network.",
  "no-approval": "The other phone did not approve in time, or the connection was lost.",
  "wrong-sender": "This transfer does not belong to the QR code that was scanned.",
  "unsupported-schema": "The two phones have different database versions. Update CADEM on both phones first.",
  "unsupported-protocol": "The other phone uses a different sync version. Update CADEM on both phones first.",
};

const FINAL: SyncState[] = ["done", "failed", "cancelled", "expired", "denied"];

type Phase = "intro" | "scan" | "session";

// One screen for both roles. The HOST shows the QR code, the GUEST scans it; after that both phones do the same:
// send their records, receive the other phone's records, show a preview, ask their own person, import.
export function SyncFlow({ role }: { role: SyncRole }) {
  const router = useRouter();
  const { state: auth } = useAuth();
  const deviceName = auth.status === "unlocked" ? auth.profile.displayName : "CADEM phone";
  const [permission, requestPermission] = useCameraPermissions();
  const sessionRef = useRef<SyncSession | null>(null);
  const scanned = useRef(false);
  const [phase, setPhase] = useState<Phase>("intro");
  const [view, setView] = useState<SessionView | null>(null);
  const [plan, setPlan] = useState<SyncPlan | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Leaving the screen ends the session: the temporary service stops and the one-time code stops working.
  useEffect(() => {
    return () => {
      void sessionRef.current?.cancel();
    };
  }, []);

  const qr = useMemo(() => (view?.qrText ? createQr(view.qrText) : null), [view?.qrText]);

  // Everything from the other phone has arrived and was checked: work out what would change.
  const state = view?.state ?? "idle";
  useEffect(() => {
    const session = sessionRef.current;
    if (state !== "ready" || !session?.peer || plan) return;
    let cancelled = false;
    planImport(session.incoming, session.peer.deviceId, session.incomingBases)
      .then((result) => {
        if (!cancelled) setPlan(result);
      })
      .catch(() => {
        if (cancelled) return;
        setProblem("This phone could not be checked against the incoming data. Nothing was changed.");
        void session.cancel();
      });
    return () => {
      cancelled = true;
    };
  }, [state, plan]);

  async function createSession(): Promise<SyncSession | null> {
    const transport = getPhoneTransport();
    if (!transport) {
      setProblem(TRANSPORT_UNAVAILABLE_MESSAGE);
      return null;
    }
    const session = new SyncSession({
      role,
      listener: role === "host" ? transport.listener : undefined,
      connector: role === "guest" ? transport.connector : undefined,
      deviceId: await getOrCreateDeviceId(),
      deviceName,
      schemaVersion: SCHEMA_VERSION,
      getSnapshot: readSnapshot,
      getBases: readBaselines,
      onChange: (changed) => setView(copyOf(changed)),
    });
    sessionRef.current = session;
    return session;
  }

  async function startHosting() {
    if (busy) return;
    setProblem(null);
    setBusy(true);
    try {
      const session = await createSession();
      if (session) {
        setPhase("session");
        await session.start();
      }
    } catch (failure) {
      const detail = (failure instanceof Error ? failure.message : String(failure)).slice(0, 200);
      setProblem(`Sharing could not start. Technical detail: ${detail}`);
      setPhase("intro");
    }
    setBusy(false);
  }

  async function onScanned(text: string) {
    if (scanned.current) return; // the camera reports the same code many times
    scanned.current = true;
    const parsed = parseQr(text);
    if (!parsed.ok) {
      setProblem(parsed.reason);
      setPhase("intro");
      return;
    }
    setProblem(null);
    try {
      const session = await createSession();
      if (!session) {
        setPhase("intro");
        return;
      }
      setPhase("session");
      void session.start(parsed.data); // runs until the whole session ends; the screen follows onChange
    } catch {
      setProblem("The sync could not start. Please try again.");
      setPhase("intro");
    }
  }

  async function confirmImport() {
    const session = sessionRef.current;
    if (!session?.peer || !plan || busy || state !== "ready") return;
    setBusy(true);
    session.beginImport();
    const outcome = await runImport(plan, session.peer.deviceId);
    await session.reportResult(
      outcome.ok
        ? { status: "SYNCED", ...outcome.counts }
        : { status: "SYNC_FAILED", inserted: 0, updated: 0, unchanged: 0, keptLocal: 0, conflicts: 0, failed: 0 },
    );
    setBusy(false);
  }

  function again() {
    sessionRef.current = null;
    scanned.current = false;
    setView(null);
    setPlan(null);
    setProblem(null);
    setPhase("intro");
  }

  const finished = FINAL.includes(state);
  const title = role === "host" ? "Start sync" : "Join sync";

  return (
    <Screen>
      <ScreenHeading
        title={title}
        description={role === "host" ? "Show a code. The other phone scans it. Both phones then exchange their changes." : "Scan the code on the other phone. Both phones then exchange their changes."}
      />

      {phase === "intro" ? (
        <>
          {problem ? <StatusIndicator label={problem} variant="alert" /> : null}
          <Text style={styles.text}>
            Both phones must be on the same Wi-Fi network. Each phone shows a preview of what would change and asks its own
            person before anything is saved. Nothing is ever deleted, and a record changed on both phones is kept as a conflict
            for you to review.
          </Text>
          {role === "host" ? (
            <Button label="Make QR code" onPress={() => void startHosting()} busy={busy} />
          ) : permission === null ? null : permission.granted ? (
            <Button label="Scan QR code" onPress={() => { scanned.current = false; setPhase("scan"); }} />
          ) : permission.canAskAgain ? (
            <>
              <Text style={styles.text}>CADEM uses the camera only to read the sync QR code. Nothing is photographed or saved.</Text>
              <Button label="Allow camera" onPress={() => void requestPermission()} />
            </>
          ) : (
            <>
              <StatusIndicator label="Camera permission is turned off for this app." variant="alert" />
              <Text style={styles.text}>Open Android settings, choose Permissions, and allow Camera for this app.</Text>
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
          <Text style={styles.text}>Point the camera at the QR code on the other phone.</Text>
          <Button label="Cancel" variant="secondary" onPress={() => setPhase("intro")} />
        </>
      ) : null}

      {phase === "session" ? (
        <>
          {state === "waiting" ? (
            <>
              <StatusIndicator label="Waiting for the other phone to scan..." />
              {qr?.ok ? (
                <View style={styles.qrBox}>
                  <Image source={{ uri: qr.image.uri }} style={{ width: qr.image.sizePx, height: qr.image.sizePx }} accessibilityLabel="Sync QR code" />
                </View>
              ) : (
                <StatusIndicator label="The QR code could not be drawn." variant="alert" />
              )}
              <Code code={view?.verificationCode ?? ""} />
              <Text style={styles.text}>
                On the other phone choose Join sync and scan this code. The code contains no records, only how to connect. It expires at{" "}
                {view?.expiresAt ? new Date(view.expiresAt).toLocaleTimeString() : "?"}.
              </Text>
              <Button label="Cancel" variant="secondary" onPress={() => void sessionRef.current?.cancel()} />
            </>
          ) : null}

          {state === "pending-approval" ? (
            <>
              <SectionHeading title="A phone wants to sync" />
              <View style={styles.card}>
                <Text style={styles.cardTitle}>{view?.peerName}</Text>
                <Text style={styles.text}>Check that this code is also shown on that phone:</Text>
                <Code code={view?.verificationCode ?? ""} />
              </View>
              <Button label="Approve" onPress={() => void sessionRef.current?.approve()} />
              <Button label="Do not approve" variant="secondary" onPress={() => void sessionRef.current?.deny()} />
            </>
          ) : null}

          {state === "connecting" || state === "awaiting-approval" ? (
            <>
              <StatusIndicator label={state === "connecting" ? "Connecting to the other phone..." : "Waiting for the other phone to approve..."} />
              {view?.verificationCode ? <Text style={styles.text}>Code on this phone: {view.verificationCode.slice(0, 3)} {view.verificationCode.slice(3)}. It must match the other screen.</Text> : null}
              <Button label="Cancel" variant="secondary" onPress={() => void sessionRef.current?.cancel()} />
            </>
          ) : null}

          {state === "exchanging" ? (
            <>
              <StatusIndicator label={`Receiving ${view?.received ?? 0} of ${view?.receivedTotal ?? 0} parts, sending ${view?.served ?? 0} of ${view?.servedTotal ?? 0}`} />
              <Text style={styles.text}>Keep this screen open. Nothing is saved yet.</Text>
              <Button label="Cancel" variant="secondary" onPress={() => void sessionRef.current?.cancel()} />
            </>
          ) : null}

          {state === "ready" ? (
            <>
              {plan ? (
                <View style={styles.card}>
                  <Text style={styles.cardTitle}>Synchronization Preview</Text>
                  <Text style={styles.text}>From: {view?.peerName ?? "the other phone"}</Text>
                  <Text style={styles.text}>{plan.counts.total + (view?.invalidCount ?? 0)} records received</Text>
                  <Text style={styles.line}>{plan.counts.inserted} new records</Text>
                  <Text style={styles.line}>{plan.counts.updated} existing records to update</Text>
                  <Text style={styles.line}>{plan.counts.unchanged} unchanged records</Text>
                  <Text style={styles.line}>{plan.counts.keptLocal} kept because this phone has newer changes</Text>
                  <Text style={styles.line}>{plan.counts.conflicts} conflicts requiring review</Text>
                  <Text style={styles.line}>{plan.counts.failed + (view?.invalidCount ?? 0)} records that failed checks</Text>
                </View>
              ) : (
                <Text style={styles.text}>Checking this phone...</Text>
              )}
              {plan && plan.counts.conflicts > 0 ? <StatusIndicator label="Conflicting records are not changed. Your version is kept and the other one is saved for you to review." /> : null}
              <Text style={styles.text}>A safety copy of your data is made first. If anything goes wrong the import is undone. Nothing on this phone is deleted. The other phone does the same with your records.</Text>
              <Button label="Import now" onPress={() => void confirmImport()} busy={busy} disabled={!plan} />
              <Button label="Cancel" variant="secondary" onPress={() => void sessionRef.current?.cancel()} disabled={busy} />
            </>
          ) : null}

          {state === "importing" ? <StatusIndicator label="Importing... please wait." /> : null}

          {state === "waiting-peer" ? (
            <>
              <StatusIndicator label="Your import is finished. Waiting for the other phone..." />
              {view?.ownResult ? <ResultCard title="This phone" result={view.ownResult} /> : null}
            </>
          ) : null}

          {state === "done" ? (
            <>
              <StatusIndicator
                label={
                  view?.ownResult?.status === "SYNCED" && view.peerResult?.status === "SYNCED"
                    ? "Sync finished on both phones."
                    : "The sync finished, but not everything was imported. See below."
                }
                variant={view?.ownResult?.status === "SYNCED" && view.peerResult?.status === "SYNCED" ? "info" : "alert"}
              />
              {view?.ownResult ? <ResultCard title="This phone" result={view.ownResult} /> : null}
              {view?.peerResult ? <ResultCard title={view.peerName ?? "The other phone"} result={view.peerResult} /> : null}
              {(view?.ownResult?.conflicts ?? 0) > 0 ? <StatusIndicator label="Some records are in conflict. Open Sync Center to review them." variant="alert" /> : null}
              <Button label="Done" onPress={() => router.dismissTo("/sync")} />
            </>
          ) : null}

          {finished && state !== "done" ? (
            <>
              <StatusIndicator
                label={
                  state === "denied"
                    ? "The other phone did not approve."
                    : state === "cancelled" && !view?.errorCode
                      ? "Sync cancelled. Nothing was imported."
                      : (view?.errorMessage ?? END_MESSAGES[view?.errorCode ?? ""] ?? "The sync did not finish. Nothing was imported.")
                }
                variant="alert"
              />
              {view?.errorDetail ? <Text style={styles.detail}>Technical detail: {view.errorDetail}</Text> : null}
              <Button label="Start again" onPress={again} />
              <Button label="Back" variant="secondary" onPress={() => router.back()} />
            </>
          ) : null}
        </>
      ) : null}
    </Screen>
  );
}

function Code({ code }: { code: string }) {
  return (
    <View style={styles.codeBox} accessible aria-label={`Verification code ${code.split("").join(" ")}`}>
      <Text style={styles.code}>{code.slice(0, 3)} {code.slice(3)}</Text>
    </View>
  );
}

function ResultCard({ title, result }: { title: string; result: SyncResult }) {
  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>{title}</Text>
      {result.status === "SYNC_FAILED" ? <Text style={styles.text}>The import did not finish. Nothing was changed on that phone.</Text> : null}
      <Text style={styles.line}>{result.inserted} new records added</Text>
      <Text style={styles.line}>{result.updated} existing records updated</Text>
      <Text style={styles.line}>{result.unchanged} unchanged</Text>
      <Text style={styles.line}>{result.keptLocal} kept (newer on that phone)</Text>
      <Text style={styles.line}>{result.conflicts} conflicts for review</Text>
      <Text style={styles.line}>{result.failed} records failed checks</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  text: { ...typography.body, color: colors.textSecondary },
  line: { ...typography.body, color: colors.textPrimary },
  detail: { ...typography.meta, color: colors.textMuted },
  qrBox: { alignSelf: "center", backgroundColor: "#FFFFFF", borderRadius: radius.md, padding: spacing.sm },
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
  codeBox: { alignSelf: "center", borderWidth: 3, borderColor: colors.yellow, borderRadius: radius.md, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  code: { ...typography.sectionTitle, color: colors.yellow, letterSpacing: 6, fontWeight: "800" },
});
