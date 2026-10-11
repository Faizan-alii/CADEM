import * as SecureStore from "expo-secure-store";

import { ATTEMPTS_BEFORE_DELAY } from "../constants/policy";
import type { AttemptState, PinStore, PinVerifier } from "../auth/types";

const VERIFIER_KEY = "cadem.pin.verifier.v1";
const ATTEMPTS_KEY = "cadem.pin.attempts.v1";

const HEX = /^[0-9a-f]+$/;

function isVerifier(value: unknown): value is PinVerifier {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    v.version === 1 &&
    v.algorithm === "pbkdf2-sha256" &&
    typeof v.iterations === "number" &&
    Number.isInteger(v.iterations) &&
    v.iterations >= 1000 &&
    v.iterations <= 10_000_000 &&
    typeof v.salt === "string" &&
    v.salt.length >= 16 &&
    v.salt.length % 2 === 0 &&
    HEX.test(v.salt) &&
    typeof v.hash === "string" &&
    v.hash.length === 64 &&
    HEX.test(v.hash)
  );
}

function isAttemptState(value: unknown): value is AttemptState {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.failedAttempts === "number" &&
    Number.isInteger(v.failedAttempts) &&
    v.failedAttempts >= 0 &&
    (v.lockedUntil === null || typeof v.lockedUntil === "number")
  );
}

// PIN verifier and attempt counters live in SecureStore (Android Keystore encryption),
// not in the SQLite file. Neither contains the PIN itself.
export const pinStore: PinStore = {
  async loadVerifier() {
    const raw = await SecureStore.getItemAsync(VERIFIER_KEY);
    if (raw === null) return null;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new Error("Stored PIN data is unreadable.");
    }
    if (!isVerifier(parsed)) throw new Error("Stored PIN data is unreadable.");
    return parsed;
  },

  async saveVerifier(verifier) {
    await SecureStore.setItemAsync(VERIFIER_KEY, JSON.stringify(verifier));
  },

  async deleteVerifier() {
    await SecureStore.deleteItemAsync(VERIFIER_KEY);
  },

  async loadAttempts() {
    const raw = await SecureStore.getItemAsync(ATTEMPTS_KEY);
    if (raw === null) return { failedAttempts: 0, lockedUntil: null };
    try {
      const parsed: unknown = JSON.parse(raw);
      if (isAttemptState(parsed)) return parsed;
    } catch {
      // Falls through to the safe default below.
    }
    // Unreadable counter: fail safe by treating it as "already at the limit",
    // so the next wrong PIN starts a waiting time.
    return { failedAttempts: ATTEMPTS_BEFORE_DELAY, lockedUntil: null };
  },

  async saveAttempts(attempts) {
    await SecureStore.setItemAsync(ATTEMPTS_KEY, JSON.stringify(attempts));
  },
};
