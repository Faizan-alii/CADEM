import { getRandomBytes, randomUUID } from "expo-crypto";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AppState } from "react-native";

import { DEFAULT_LOCK_TIMEOUT_MS } from "../constants/policy";
import { setAuditActor } from "../data/auditRepository";
import { profileRepository } from "../data/profileRepository";
import type { RescuerProfile } from "../data/types";
import { createPinHasher } from "../security/pinHash";
import { pinStore } from "../security/pinStore";
import { settingsStore } from "../security/settingsStore";
import { type AuthService, createAuthService } from "./authService";
import { isLockTimeout, shouldLockOnReturn } from "./lockPolicy";
import type { AttemptState, RecoveryReason, UnlockResult } from "./types";

export type AuthState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "needs-setup" }
  | { status: "recovery"; reason?: RecoveryReason; detail?: string }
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
  // How long the app may stay in the background before it asks for the PIN again (0 = at once).
  lockTimeoutMs: number;
  setLockTimeout: (ms: number) => Promise<boolean>;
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
  // Strictest until the saved setting has been read.
  const [lockTimeoutMs, setLockTimeoutMs] = useState(DEFAULT_LOCK_TIMEOUT_MS);
  const backgroundedAt = useRef<number | null>(null);

  useEffect(() => {
    settingsStore
      .loadLockTimeout()
      .then(setLockTimeoutMs)
      .catch(() => setLockTimeoutMs(DEFAULT_LOCK_TIMEOUT_MS));
  }, []);

  // Audit events name the unlocked profile as the actor; nobody is named while the app is locked.
  const actorId = state.status === "unlocked" ? state.profile.id : null;
  useEffect(() => {
    setAuditActor(actorId);
  }, [actorId]);

  // Decide the first screen: setup, lock screen, recovery, or an error.
  useEffect(() => {
    let cancelled = false;
    setState({ status: "loading" });
    service
      .bootstrap()
      .then((result) => {
        if (cancelled) return;
        if (result.kind === "needs-setup") setState({ status: "needs-setup" });
        else if (result.kind === "recovery") setState({ status: "recovery", reason: result.reason, detail: result.detail });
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

  // Lock policy: with "Immediately" the app locks as it goes to the background. With a longer timeout it locks on return
  // if it was away that long. If the app is closed in the meantime, the next start asks for the PIN anyway.
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "background") {
        backgroundedAt.current = Date.now();
        if (lockTimeoutMs <= 0) lock();
      } else if (next === "active") {
        if (shouldLockOnReturn(backgroundedAt.current, Date.now(), lockTimeoutMs)) lock();
        backgroundedAt.current = null;
      }
    });
    return () => subscription.remove();
  }, [lock, lockTimeoutMs]);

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
          setState({ status: "recovery", reason: "missing" });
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
      lockTimeoutMs,
      async setLockTimeout(ms) {
        if (state.status !== "unlocked" || !isLockTimeout(ms)) return false;
        try {
          await settingsStore.saveLockTimeout(ms);
          setLockTimeoutMs(ms);
          return true;
        } catch {
          return false;
        }
      },
    }),
    [state, service, lock, lockTimeoutMs],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used inside AuthProvider.");
  return context;
}
