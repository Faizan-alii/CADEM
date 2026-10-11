import { ATTEMPTS_BEFORE_DELAY, LOCKOUT_DELAYS_MS } from "../constants/policy";

// Waiting time (ms) that follows the given number of consecutive failed attempts.
export function lockoutDelayMs(failedAttempts: number): number {
  if (failedAttempts < ATTEMPTS_BEFORE_DELAY) return 0;
  const index = Math.min(failedAttempts - ATTEMPTS_BEFORE_DELAY, LOCKOUT_DELAYS_MS.length - 1);
  return LOCKOUT_DELAYS_MS[index];
}

export function formatWait(ms: number): string {
  const seconds = Math.max(1, Math.ceil(ms / 1000));
  if (seconds < 60) return `${seconds} second${seconds === 1 ? "" : "s"}`;
  const minutes = Math.ceil(seconds / 60);
  return `${minutes} minute${minutes === 1 ? "" : "s"}`;
}
