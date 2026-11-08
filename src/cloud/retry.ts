import type { CloudSyncOutcome } from "./engine";
import { RETRYABLE, type CloudErrorKind } from "./types";

// Waiting time before attempt n (0 = first retry): "full jitter" exponential backoff. A random wait up to base * 2^n,
// capped, so many phones that failed together do not all come back at the same moment.
export function backoffDelay(attempt: number, random: () => number = Math.random, baseMs = 1000, capMs = 30000): number {
  return Math.floor(random() * Math.min(capMs, baseMs * 2 ** attempt));
}

export type RetryOptions = {
  maxAttempts?: number;
  random?: () => number;
  sleep?: (ms: number) => Promise<void>;
  shouldStop?: () => boolean;
  baseMs?: number;
  capMs?: number;
};

// Runs a synchronization and repeats it ONLY for failures that can pass by themselves (no connection, server trouble, too
// many requests). A sign-in problem, a refused permission or a partial result is never retried automatically: those need
// the person. Every repeat is safe because the engine is idempotent (it never sends or applies a change twice).
export async function runWithRetry(run: () => Promise<CloudSyncOutcome>, options: RetryOptions = {}): Promise<CloudSyncOutcome> {
  const max = options.maxAttempts ?? 3;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  let outcome = await run();
  for (let attempt = 0; attempt < max - 1; attempt += 1) {
    const retryable = outcome.status === "failed" && outcome.errorCode !== null && (RETRYABLE as readonly string[]).includes(outcome.errorCode as CloudErrorKind);
    if (!retryable || options.shouldStop?.()) break;
    await sleep(backoffDelay(attempt, options.random, options.baseMs, options.capMs));
    if (options.shouldStop?.()) break;
    outcome = await run();
  }
  return outcome;
}
