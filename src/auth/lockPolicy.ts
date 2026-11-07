import { DEFAULT_LOCK_TIMEOUT_MS, LOCK_TIMEOUT_OPTIONS_MS } from "../constants/policy";

// When the app asks for the PIN again after it was in the background. Pure functions, so they can be tested without a phone.

export function isLockTimeout(value: unknown): value is number {
  return typeof value === "number" && (LOCK_TIMEOUT_OPTIONS_MS as readonly number[]).includes(value);
}

// Reads the saved setting. Anything missing or unreadable gives the strictest choice (lock at once), never a weaker one.
export function parseLockTimeout(raw: string | null): number {
  if (raw === null) return DEFAULT_LOCK_TIMEOUT_MS;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === "object" && parsed !== null) {
      const value = (parsed as Record<string, unknown>).lockTimeoutMs;
      if (isLockTimeout(value)) return value;
    }
  } catch {
    // Falls through to the safe default below.
  }
  return DEFAULT_LOCK_TIMEOUT_MS;
}

// Called when the app comes back to the foreground. `backgroundedAt` is when it left (epoch ms), or null if unknown.
// A clock that went backwards locks the app, so changing the phone clock cannot be used to stay unlocked.
export function shouldLockOnReturn(backgroundedAt: number | null, now: number, timeoutMs: number): boolean {
  if (backgroundedAt === null) return false;
  if (timeoutMs <= 0) return true;
  const away = now - backgroundedAt;
  return away < 0 || away >= timeoutMs;
}

export function lockTimeoutLabel(ms: number): string {
  if (ms <= 0) return "Immediately";
  return `After ${ms / 60_000} ${ms === 60_000 ? "minute" : "minutes"}`;
}
