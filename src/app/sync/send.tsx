import { useRouter } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { Image, StyleSheet, Text, View } from "react-native";

import { useAuth } from "@/auth/AuthProvider";
import { Button } from "@/components/Button";
import { Screen } from "@/components/Screen";
import { ScreenHeading } from "@/components/ScreenHeading";
import { SectionHeading } from "@/components/SectionHeading";
import { StatusIndicator } from "@/components/StatusIndicator";
import { colors, radius, sizing, spacing, typography } from "@/constants/theme";
import { SCHEMA_VERSION } from "@/data/schema";
import { getOrCreateDeviceId } from "@/data/syncRepository";
import { readSnapshot } from "@/sync/importer";
import { createQr } from "@/sync/qr";
import { SenderSession, type ReceiverResult, type SenderState } from "@/sync/session";
import { TRANSPORT_UNAVAILABLE_MESSAGE, getPhoneTransport } from "@/sync/transport";

// A plain copy of the session for rendering (the session object itself is not React state).
type View_ = {
  state: SenderState;
  qrText: string | null;
  verificationCode: string | null;
  expiresAt: string | null;
  receiverName: string | null;
  served: number;
  total: number;
  result: ReceiverResult | null;
  errorCode: string | null;
};

function copyOf(session: SenderSession): View_ {
  return {
    state: session.state,
    qrText: session.qrText,
    verificationCode: session.verificationCode,
    expiresAt: session.expiresAt,
    receiverName: session.receiver?.name ?? null,
    served: session.progress.served,
    total: session.progress.total,
    result: session.result,
    errorCode: session.errorCode,
  };
}

const END_MESSAGES: Record<string, string> = {
  expired: "The code expired before anyone connected. Start again to make a new one.",
  "listen-failed": "Sharing could not start. Check that Wi-Fi is on and connected to a network.",
  interrupted: "The connection to the other phone was lost.",
  "send-failed": "The data could not be sent.",
  "receiver-failed": "The other phone could not finish the import. Nothing is lost on this phone.",
  "too-many-attempts": "Too many unknown connection attempts. The code was cancelled.",
};

export default function SendData() {
  const router = useRouter();
  const { state: auth } = useAuth();
  const deviceName = auth.status === "unlocked" ? auth.profile.displayName : "CADEM phone";
  const sessionRef = useRef<SenderSession | null>(null);
  const [view, setView] = useState<View_ | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  // Leaving the screen ends the session: the temporary service stops and the one-time code stops working.
  useEffect(() => {
    return () => {
      void sessionRef.current?.cancel();
    };
  }, []);

  const qr = useMemo(() => (view?.qrText ? createQr(view.qrText) : null), [view?.qrText]);

  async function start() {
    if (starting) return;
    setProblem(null);
    const transport = getPhoneTransport();
    if (!transport) {
      setProblem(TRANSPORT_UNAVAILABLE_MESSAGE);
      return;
    }
    setStarting(true);
    try {
      const session = new SenderSession({
        listener: transport.listener,
        getSnapshot: readSnapshot,
        deviceId: await getOrCreateDeviceId(),
        deviceName,
        schemaVersion: SCHEMA_VERSION,
        onChange: (changed) => setView(copyOf(changed)),
      });
      sessionRef.current = session;
      await session.start();
    } catch {
      setProblem("Sharing could not start. Please try again.");
    }
    setStarting(false);
  }

  const state = view?.state ?? "idle";
  const finished = ["done", "failed", "cancelled", "expired", "denied"].includes(state);

  return (
    <Screen>
      <ScreenHeading title="Send Data" description="Device A: show a code, the other phone scans it." />

      {state === "idle" || finished ? (
        <>
          {problem ? <StatusIndicator label={problem} variant="alert" /> : null}
          {state === "done" && view?.result ? (
            <>
              <StatusIndicator label="Sync finished. The other phone imported your records." />
              <Report result={view.result} />
            </>
          ) : null}
          {state === "failed" ? <StatusIndicator label={END_MESSAGES[view?.errorCode ?? ""] ?? "The sync did not finish."} variant="alert" /> : null}
          {state === "expired" ? <StatusIndicator label={END_MESSAGES.expired} variant="alert" /> : null}
          {state === "cancelled" ? <StatusIndicator label="Sync cancelled. Nothing was sent as a finished sync." /> : null}
          {state === "denied" ? <StatusIndicator label="You did not approve the other phone." /> : null}
          {state === "idle" ? (
            <Text style={styles.text}>
              Both phones must be on the same Wi-Fi network. Your records are copied to the other phone; this phone is not changed.
              The code works once and expires in a few minutes.
            </Text>
          ) : null}
          <Button label={finished ? "Start again" : "Make QR code"} onPress={() => { setView(null); sessionRef.current = null; void start(); }} busy={starting} />
          <Button label="Back" variant="secondary" onPress={() => router.back()} />
        </>
      ) : null}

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
            On the other phone choose Receive Data and scan this code. The code contains no records, only how to connect.
            It expires at {view?.expiresAt ? new Date(view.expiresAt).toLocaleTimeString() : "?"}.
          </Text>
          <Button label="Cancel" variant="secondary" onPress={() => void sessionRef.current?.cancel()} />
        </>
      ) : null}

      {state === "pending-approval" ? (
        <>
          <SectionHeading title="A phone wants to receive" />
          <View style={styles.card}>
            <Text style={styles.cardTitle}>{view?.receiverName}</Text>
            <Text style={styles.text}>Check that this code is also shown on that phone:</Text>
            <Code code={view?.verificationCode ?? ""} />
          </View>
          <Button label="Approve and send" onPress={() => void sessionRef.current?.approve()} />
          <Button label="Do not approve" variant="secondary" onPress={() => void sessionRef.current?.deny()} />
        </>
      ) : null}

      {state === "transferring" ? (
        <>
          <StatusIndicator label={`Sending... ${view?.served ?? 0} of ${view?.total ?? 0} parts`} />
          <Text style={styles.text}>The other phone is checking the data and will ask its user to confirm. Keep this screen open.</Text>
          <Button label="Cancel" variant="secondary" onPress={() => void sessionRef.current?.cancel()} />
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

function Report({ result }: { result: ReceiverResult }) {
  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>Result on the other phone</Text>
      <Text style={styles.text}>{result.inserted} new records added</Text>
      <Text style={styles.text}>{result.updated} existing records updated</Text>
      <Text style={styles.text}>{result.unchanged} unchanged</Text>
      <Text style={styles.text}>{result.keptLocal} kept because that phone had newer changes</Text>
      <Text style={styles.text}>{result.conflicts} conflicts for review</Text>
      <Text style={styles.text}>{result.failed} records failed checks</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  text: { ...typography.body, color: colors.textSecondary },
  qrBox: { alignSelf: "center", backgroundColor: "#FFFFFF", borderRadius: radius.md, padding: spacing.sm },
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
