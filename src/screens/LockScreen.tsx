import { useEffect, useState } from "react";

import { useAuth } from "@/auth/AuthProvider";
import { formatWait } from "@/auth/lockout";
import { Button } from "@/components/Button";
import { PinField } from "@/components/PinField";
import { Screen } from "@/components/Screen";
import { ScreenHeading } from "@/components/ScreenHeading";
import { StatusIndicator } from "@/components/StatusIndicator";
import { PIN_LENGTH } from "@/constants/policy";

type Props = { displayName: string };

export function LockScreen({ displayName }: Props) {
  const { unlock, attemptStatus } = useAuth();
  const [pin, setPin] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [waitUntil, setWaitUntil] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);

  // A waiting time from earlier wrong PINs survives restarts, so read it on arrival.
  useEffect(() => {
    let cancelled = false;
    attemptStatus()
      .then((status) => {
        if (!cancelled && status.lockedUntil !== null && status.lockedUntil > Date.now()) {
          setWaitUntil(status.lockedUntil);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [attemptStatus]);

  // One-second clock, running only while a waiting time is active.
  useEffect(() => {
    if (waitUntil === null) return;
    const timer = setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (current >= waitUntil) setWaitUntil(null);
    }, 1000);
    return () => clearInterval(timer);
  }, [waitUntil]);

  const remaining = waitUntil !== null ? Math.max(0, waitUntil - now) : 0;
  const waiting = remaining > 0;

  async function submit() {
    if (busy || waiting) return;
    setMessage(null);
    setBusy(true);
    const result = await unlock(pin);
    setBusy(false);
    if (result.ok) return; // the app switches to the main screen by itself
    setPin("");
    switch (result.reason) {
      case "invalid-format":
        setMessage(`Enter all ${PIN_LENGTH} digits.`);
        break;
      case "throttled":
        setWaitUntil(Date.now() + result.retryAfterMs);
        setNow(Date.now());
        break;
      case "incorrect":
        if (result.retryAfterMs !== null) {
          setWaitUntil(Date.now() + result.retryAfterMs);
          setNow(Date.now());
          setMessage("Incorrect PIN.");
        } else {
          setMessage(
            `Incorrect PIN. ${result.attemptsBeforeDelay} more ${
              result.attemptsBeforeDelay === 1 ? "try" : "tries"
            } before a waiting time starts.`,
          );
        }
        break;
      case "busy":
        break;
      default:
        setMessage("Could not check the PIN on this device. Please try again.");
    }
  }

  return (
    <Screen standalone keyboardAware>
      <ScreenHeading eyebrow="CADEM" title="App locked" description={`Enter the PIN for ${displayName}.`} />
      <PinField label={`${PIN_LENGTH}-digit PIN`} value={pin} onChangeText={setPin} onSubmitEditing={submit} />
      {waiting ? (
        <StatusIndicator label={`Too many wrong PINs. Try again in ${formatWait(remaining)}.`} variant="alert" />
      ) : null}
      {message ? <StatusIndicator label={message} variant="alert" /> : null}
      <Button label="Unlock" onPress={submit} busy={busy} disabled={waiting || pin.length !== PIN_LENGTH} />
    </Screen>
  );
}
