import { ATTEMPTS_BEFORE_DELAY } from "../constants/policy";
import type { RescuerProfile } from "../data/types";
import { lockoutDelayMs } from "./lockout";
import type {
  ActionResult,
  AttemptState,
  BootstrapResult,
  PinHasher,
  PinStore,
  PinVerifier,
  ProfileRepository,
  SetupResult,
  UnlockResult,
  UpdateProfileResult,
} from "./types";
import {
  isPinFormat,
  normalizeText,
  validateDisplayName,
  validatePin,
  validatePinConfirmation,
  validateRole,
} from "./validation";

export type AuthServiceDeps = {
  profiles: ProfileRepository;
  pins: PinStore;
  hasher: PinHasher;
  now: () => number; // epoch ms
  newId: () => string;
};

const NO_ATTEMPTS: AttemptState = { failedAttempts: 0, lockedUntil: null };
const STORAGE_MESSAGE = "Could not save your data on this device. Please try again.";

type PinCheck =
  | { kind: "ok"; verifier: PinVerifier }
  | { kind: "throttled"; retryAfterMs: number }
  | { kind: "missing-verifier" }
  | { kind: "incorrect"; attemptsBeforeDelay: number; retryAfterMs: number | null };

// All profile, PIN and lock rules live here. It has no screen or phone-specific code,
// so it can be tested without the app. Only one operation runs at a time (busy flag),
// which also stops double submissions from creating two profiles.
export function createAuthService(deps: AuthServiceDeps) {
  let busy = false;

  async function exclusive<T>(busyValue: T, work: () => Promise<T>): Promise<T> {
    if (busy) return busyValue;
    busy = true;
    try {
      return await work();
    } finally {
      busy = false;
    }
  }

  // Counts the attempt BEFORE checking it, so killing the app mid-check does not
  // give a free guess. A correct PIN resets the counter.
  async function checkPin(pin: string): Promise<PinCheck> {
    const attempts = await deps.pins.loadAttempts();
    const startedAt = deps.now();
    if (attempts.lockedUntil !== null && attempts.lockedUntil > startedAt) {
      return { kind: "throttled", retryAfterMs: attempts.lockedUntil - startedAt };
    }

    const verifier = await deps.pins.loadVerifier();
    if (verifier === null) return { kind: "missing-verifier" };

    const failedAfterThis = attempts.failedAttempts + 1;
    await deps.pins.saveAttempts({ failedAttempts: failedAfterThis, lockedUntil: null });

    const correct = await deps.hasher.verify(pin, verifier);
    if (correct) {
      await deps.pins.saveAttempts(NO_ATTEMPTS);
      return { kind: "ok", verifier };
    }

    const delay = lockoutDelayMs(failedAfterThis);
    await deps.pins.saveAttempts({
      failedAttempts: failedAfterThis,
      lockedUntil: delay > 0 ? deps.now() + delay : null,
    });
    return {
      kind: "incorrect",
      attemptsBeforeDelay: Math.max(0, ATTEMPTS_BEFORE_DELAY - failedAfterThis),
      retryAfterMs: delay > 0 ? delay : null,
    };
  }

  // After a correct PIN, a verifier made with older settings is re-hashed with the current
  // ones. Best effort: if it fails the old verifier stays and the PIN keeps working.
  async function refreshVerifierIfOld(pin: string, verifier: PinVerifier): Promise<void> {
    if (deps.hasher.isCurrent(verifier)) return;
    try {
      await deps.pins.saveVerifier(await deps.hasher.create(pin));
    } catch {
      // Intentionally ignored: the unlock itself already succeeded; retried on the next unlock.
    }
  }

  return {
    // Decides the starting screen. Throws if storage cannot be opened.
    async bootstrap(): Promise<BootstrapResult> {
      const profile = await deps.profiles.get();
      if (profile === null) return { kind: "needs-setup" };
      try {
        const verifier = await deps.pins.loadVerifier();
        return verifier === null ? { kind: "recovery", reason: "missing" } : { kind: "locked", profile };
      } catch (error) {
        const message = error instanceof Error ? error.message : "";
        if (message === "Stored PIN data is unreadable.") return { kind: "recovery", reason: "unreadable" };
        return { kind: "recovery", reason: "storage", detail: message.slice(0, 160) };
      }
    },

    async attemptStatus(): Promise<AttemptState> {
      return deps.pins.loadAttempts();
    },

    // The verifier is stored first and the profile second. If the profile cannot be saved,
    // the new verifier is removed again, so no half-finished setup is left behind.
    setup(input: {
      displayName: string;
      role: string;
      pin: string;
      pinConfirmation: string;
    }): Promise<SetupResult> {
      return exclusive<SetupResult>({ ok: false, message: "Please wait, setup is already running." }, async () => {
        const problem =
          validateDisplayName(input.displayName) ??
          validateRole(input.role) ??
          validatePin(input.pin) ??
          validatePinConfirmation(input.pin, input.pinConfirmation);
        if (problem) return { ok: false, message: problem };

        try {
          if ((await deps.profiles.get()) !== null) {
            return { ok: false, message: "A profile already exists on this device." };
          }
          const verifier = await deps.hasher.create(input.pin);
          await deps.pins.saveVerifier(verifier);

          const timestamp = new Date(deps.now()).toISOString();
          const role = normalizeText(input.role);
          const profile: RescuerProfile = {
            id: deps.newId(),
            displayName: normalizeText(input.displayName),
            role: role.length > 0 ? role : null,
            createdAt: timestamp,
            updatedAt: timestamp,
          };
          try {
            await deps.profiles.create(profile);
          } catch (error) {
            await deps.pins.deleteVerifier().catch(() => undefined);
            throw error;
          }
          await deps.pins.saveAttempts(NO_ATTEMPTS);
          return { ok: true, profile };
        } catch {
          return { ok: false, message: STORAGE_MESSAGE };
        }
      });
    },

    unlock(pin: string): Promise<UnlockResult> {
      return exclusive<UnlockResult>({ ok: false, reason: "busy" }, async () => {
        if (!isPinFormat(pin)) return { ok: false, reason: "invalid-format" };
        try {
          const check = await checkPin(pin);
          if (check.kind === "ok") {
            await refreshVerifierIfOld(pin, check.verifier);
            return { ok: true };
          }
          if (check.kind === "throttled") {
            return { ok: false, reason: "throttled", retryAfterMs: check.retryAfterMs };
          }
          if (check.kind === "missing-verifier") return { ok: false, reason: "missing-verifier" };
          return {
            ok: false,
            reason: "incorrect",
            attemptsBeforeDelay: check.attemptsBeforeDelay,
            retryAfterMs: check.retryAfterMs,
          };
        } catch {
          return { ok: false, reason: "storage" };
        }
      });
    },

    // The old verifier is replaced only after the current PIN is correct and the new
    // verifier is built. A failed save leaves the old verifier in place.
    changePin(currentPin: string, newPin: string, newPinConfirmation: string): Promise<ActionResult> {
      return exclusive<ActionResult>({ ok: false, message: "Please wait, another action is running." }, async () => {
        if (!isPinFormat(currentPin)) return { ok: false, message: "Enter your current PIN." };
        const problem = validatePin(newPin) ?? validatePinConfirmation(newPin, newPinConfirmation);
        if (problem) return { ok: false, message: problem };
        if (newPin === currentPin) {
          return { ok: false, message: "The new PIN must be different from the current PIN." };
        }

        try {
          const check = await checkPin(currentPin);
          if (check.kind === "throttled") {
            return { ok: false, message: "Too many wrong PINs. Wait before trying again." };
          }
          if (check.kind === "missing-verifier") {
            return { ok: false, message: "PIN data is missing. Lock the app to see recovery options." };
          }
          if (check.kind === "incorrect") {
            return { ok: false, message: "The current PIN is not correct." };
          }
          const verifier = await deps.hasher.create(newPin);
          await deps.pins.saveVerifier(verifier);
          return { ok: true };
        } catch {
          return { ok: false, message: STORAGE_MESSAGE };
        }
      });
    },

    // Only name and role can change. The id and creation time never change.
    updateProfile(
      id: string,
      input: { displayName: string; role: string },
    ): Promise<UpdateProfileResult> {
      return exclusive<UpdateProfileResult>({ ok: false, message: "Please wait, another action is running." }, async () => {
        const problem = validateDisplayName(input.displayName) ?? validateRole(input.role);
        if (problem) return { ok: false, message: problem };
        try {
          const role = normalizeText(input.role);
          const profile = await deps.profiles.update(id, {
            displayName: normalizeText(input.displayName),
            role: role.length > 0 ? role : null,
            updatedAt: new Date(deps.now()).toISOString(),
          });
          return { ok: true, profile };
        } catch {
          return { ok: false, message: STORAGE_MESSAGE };
        }
      });
    },
  };
}

export type AuthService = ReturnType<typeof createAuthService>;
