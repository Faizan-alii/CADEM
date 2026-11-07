import type { RescuerProfile } from "../data/types";

export type PinVerifier = {
  version: 1;
  algorithm: "pbkdf2-sha256";
  iterations: number;
  salt: string; // hex
  hash: string; // hex
};

export type AttemptState = {
  failedAttempts: number;
  lockedUntil: number | null; // epoch milliseconds
};

export interface ProfileRepository {
  get(): Promise<RescuerProfile | null>;
  create(profile: RescuerProfile): Promise<void>;
  update(
    id: string,
    changes: { displayName: string; role: string | null; updatedAt: string },
  ): Promise<RescuerProfile>;
}

export interface PinStore {
  // Returns null when no verifier exists. Throws when stored data is unreadable.
  loadVerifier(): Promise<PinVerifier | null>;
  saveVerifier(verifier: PinVerifier): Promise<void>;
  deleteVerifier(): Promise<void>;
  loadAttempts(): Promise<AttemptState>;
  saveAttempts(attempts: AttemptState): Promise<void>;
}

export interface PinHasher {
  create(pin: string): Promise<PinVerifier>;
  verify(pin: string, verifier: PinVerifier): Promise<boolean>;
  // false when the verifier was made with older settings and should be re-hashed.
  isCurrent(verifier: PinVerifier): boolean;
}

export type ActionResult = { ok: true } | { ok: false; message: string };

export type SetupResult =
  | { ok: true; profile: RescuerProfile }
  | { ok: false; message: string };

export type UpdateProfileResult =
  | { ok: true; profile: RescuerProfile }
  | { ok: false; message: string };

export type UnlockResult =
  | { ok: true }
  | { ok: false; reason: "invalid-format" | "busy" | "storage" | "missing-verifier" }
  | { ok: false; reason: "throttled"; retryAfterMs: number }
  | { ok: false; reason: "incorrect"; attemptsBeforeDelay: number; retryAfterMs: number | null };

export type BootstrapResult =
  | { kind: "needs-setup" }
  | { kind: "locked"; profile: RescuerProfile }
  // reason: "missing" (no PIN data stored), "unreadable" (stored but damaged), "storage" (the secure store itself failed;
  // detail is the system message, which never contains the PIN).
  | { kind: "recovery"; reason: RecoveryReason; detail?: string };

export type RecoveryReason = "missing" | "unreadable" | "storage";
