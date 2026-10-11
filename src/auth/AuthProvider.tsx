import { getRandomBytes, randomUUID } from "expo-crypto";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { AppState } from "react-native";

import { LOCK_ON_BACKGROUND } from "../constants/policy";
import { profileRepository } from "../data/profileRepository";
import type { RescuerProfile } from "../data/types";
import { createPinHasher } from "../security/pinHash";
import { pinStore } from "../security/pinStore";
import { type AuthService, createAuthService } from "./authService";
import type { AttemptState, UnlockResult } from "./types";

export type AuthState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "needs-setup" }
  | { status: "recovery" }
  | { status: "locked"; profile: RescuerProfile }
  | { status: "unlocked"; profile: RescuerProfile };

type AuthContextValue = {
  state: AuthState;
  setup: AuthService["setup"];
  unlock: (pin: string) => Promise<UnlockResult>;
  lock: () => void;
  updateProfile: (input: { displayName: string; role: string }) => ReturnType<AuthService["updateProfile"]>;
  changePin: AuthService["changePin"];
  attemptStatus: () => Promise<AttemptState>;
  retry: () => void;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const service = useMemo(
    () =>
      createAuthService({
        profiles: profileRepository,
        pins: pinStore,
        hasher: createPinHasher(getRandomBytes),
        now: () => Date.now(),
        newId: randomUUID,
      }),
    [],
  );
  const [state, setState] = useState<AuthState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  // Decide the first screen: setup, lock screen, recovery, or an error.
  useEffect(() => {
    let cancelled = false;
    setState({ status: "loading" });
    service
      .bootstrap()
      .then((result) => {
        if (cancelled) return;
        if (result.kind === "needs-setup") setState({ status: "needs-setup" });
        else if (result.kind === "recovery") setState({ status: "recovery" });
        else setState({ status: "locked", profile: result.profile });
      })
      .catch(() => {
        if (!cancelled) setState({ status: "error" });
      });
    return () => {
      cancelled = true;
    };
  }, [service, attempt]);

  const lock = useCallback(() => {
    setState((current) =>
      current.status === "unlocked" ? { status: "locked", profile: current.profile } : current,
    );
  }, []);

  // Lock policy: leaving the app locks it, and the PIN is asked again on return.
  useEffect(() => {
    if (!LOCK_ON_BACKGROUND) return;
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "background") lock();
    });
    return () => subscription.remove();
  }, [lock]);

  const value = useMemo<AuthContextValue>(
    () => ({
      state,
      async setup(input) {
        const result = await service.setup(input);
        if (result.ok) setState({ status: "unlocked", profile: result.profile });
        return result;
      },
      async unlock(pin) {
        const result = await service.unlock(pin);
        if (result.ok) {
          setState((current) =>
            current.status === "locked" ? { status: "unlocked", profile: current.profile } : current,
          );
        } else if (result.reason === "missing-verifier") {
          setState({ status: "recovery" });
        }
        return result;
      },
      lock,
      async updateProfile(input) {
        if (state.status !== "unlocked") {
          return { ok: false, message: "Unlock the app first." };
        }
        const result = await service.updateProfile(state.profile.id, input);
        if (result.ok) setState({ status: "unlocked", profile: result.profile });
        return result;
      },
      changePin(current, next, confirmation) {
        if (state.status !== "unlocked") {
          return Promise.resolve({ ok: false, message: "Unlock the app first." });
        }
        return service.changePin(current, next, confirmation);
      },
      attemptStatus: () => service.attemptStatus(),
      retry: () => setAttempt((count) => count + 1),
    }),
    [state, service, lock],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used inside AuthProvider.");
  return context;
}
