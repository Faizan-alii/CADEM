import { getRandomBytes } from "expo-crypto";

import {
  deriveSessionKeys,
  fromBase64Url,
  newSecret,
  openFrame,
  sealFrame,
  toBase64Url,
  type Direction,
  type SessionKeys,
} from "./secureChannel";
import type { IncomingRecord } from "./plan";
import type { ValidateResult } from "./records";
import { buildTransfer, checkBatch, validateManifest, type Batch, type Manifest, type Snapshot } from "./transfer";
import type { FrameConnection, FrameConnector, FrameListener } from "./transport";

// One-way session: the SENDER (device A) shows a QR code and serves its records, the RECEIVER (device B)
// scans it, asks for the records batch by batch and checks them. B decides what to import; A is never changed.
// The QR code carries only how to connect and a one-time secret, never a record.

export const DEFAULT_SESSION_TTL_MS = 5 * 60 * 1000;

// ---- QR code content ----

export type QrSession = {
  sessionId: string;
  senderDeviceId: string;
  host: string;
  port: number;
  secret: Uint8Array;
  expiresAt: string;
};

export function encodeQr(session: QrSession): string {
  return JSON.stringify({
    cadem: "sync",
    v: 1,
    sid: session.sessionId,
    did: session.senderDeviceId,
    host: session.host,
    port: session.port,
    key: toBase64Url(session.secret),
    exp: session.expiresAt,
  });
}

function isPrivateAddress(host: string): boolean {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!match) return false;
  const [a, b, c, d] = match.slice(1).map(Number);
  if ([a, b, c, d].some((part) => part > 255)) return false;
  return a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254);
}

// Reads a scanned QR code. Only a local-network address is accepted, so a hostile code cannot send the phone to the internet.
export function parseQr(text: string, now: Date = new Date()): ValidateResult<QrSession> & { code?: "not-cadem" | "expired" | "invalid" } {
  const fail = (reason: string, code: "not-cadem" | "expired" | "invalid" = "invalid") => ({ ok: false as const, reason, code });
  let raw: unknown;
  try {
    if (typeof text !== "string" || text.length > 1000) return fail("This QR code is not a CADEM sync code.", "not-cadem");
    raw = JSON.parse(text);
  } catch {
    return fail("This QR code is not a CADEM sync code.", "not-cadem");
  }
  if (typeof raw !== "object" || raw === null || (raw as { cadem?: unknown }).cadem !== "sync") {
    return fail("This QR code is not a CADEM sync code.", "not-cadem");
  }
  const q = raw as Record<string, unknown>;
  if (q.v !== 1) return fail("This sync code was made by a different version of CADEM.");
  const secret = typeof q.key === "string" ? fromBase64Url(q.key) : null;
  if (
    typeof q.sid !== "string" || !/^[A-Za-z0-9_-]{8,64}$/.test(q.sid) ||
    typeof q.did !== "string" || !/^[A-Za-z0-9_-]{8,64}$/.test(q.did) ||
    typeof q.host !== "string" || !isPrivateAddress(q.host) ||
    typeof q.port !== "number" || !Number.isInteger(q.port) || q.port < 1024 || q.port > 65535 ||
    !secret || secret.length !== 32 ||
    typeof q.exp !== "string" || Number.isNaN(new Date(q.exp).getTime())
  ) {
    return fail("This sync code is not valid.");
  }
  if (new Date(q.exp).getTime() <= now.getTime()) return fail("This sync code has expired. Ask the sender to start again.", "expired");
  return { ok: true, data: { sessionId: q.sid, senderDeviceId: q.did, host: q.host, port: q.port, secret, expiresAt: q.exp } };
}

// ---- Encrypted message link over one connection ----

class SecureLink {
  private sendSequence = 0;
  private receiveSequence = 0;
  private readonly queue: unknown[] = [];
  private waiter: ((message: unknown | null) => void) | null = null;
  private rejected = 0;
  private accepted = 0;
  closed = false;
  private readonly sendDirection: Direction;
  private readonly receiveDirection: Direction;

  constructor(
    private readonly connection: FrameConnection,
    private readonly keys: SessionKeys,
    private readonly sessionId: string,
    role: "sender" | "receiver",
  ) {
    this.sendDirection = role === "sender" ? "A2B" : "B2A";
    this.receiveDirection = role === "sender" ? "B2A" : "A2B";
    connection.onFrame((frame) => this.accept(frame));
    connection.onClose(() => {
      this.closed = true;
      this.wake(null);
    });
  }

  private accept(frame: string) {
    const message = openFrame(this.keys, this.sessionId, this.receiveDirection, this.receiveSequence, frame);
    if (message === null) {
      // Not from someone who scanned the QR code (or replayed or out of order). Dropped; too many ends the link.
      this.rejected += 1;
      // The very first message must already be valid: a stranger is dropped at once.
      if (this.accepted === 0 || this.rejected >= 3) this.close();
      return;
    }
    this.accepted += 1;
    this.receiveSequence += 1;
    if (this.waiter) this.wake(message);
    else this.queue.push(message);
  }

  private wake(message: unknown | null) {
    const waiter = this.waiter;
    this.waiter = null;
    waiter?.(message);
  }

  async send(message: unknown): Promise<void> {
    await this.connection.send(sealFrame(this.keys, this.sessionId, this.sendDirection, this.sendSequence++, message));
  }

  // The next message, or null on timeout or when the connection is gone.
  next(timeoutMs: number): Promise<unknown | null> {
    if (this.queue.length > 0) return Promise.resolve(this.queue.shift() as unknown);
    if (this.closed) return Promise.resolve(null);
    return new Promise((resolve) => {
      const timer = setTimeout(() => this.wake(null), timeoutMs);
      this.waiter = (message) => {
        clearTimeout(timer);
        resolve(message);
      };
    });
  }

  close() {
    this.closed = true;
    this.connection.close();
    this.wake(null);
  }
}

type Message = { t: string } & Record<string, unknown>;
function asMessage(value: unknown): Message | null {
  return typeof value === "object" && value !== null && typeof (value as { t?: unknown }).t === "string" ? (value as Message) : null;
}

export type ReceiverResult = {
  status: "SYNCED" | "SYNC_FAILED";
  inserted: number;
  updated: number;
  unchanged: number;
  keptLocal: number;
  conflicts: number;
  failed: number;
};

function readResult(value: unknown): ReceiverResult | null {
  if (typeof value !== "object" || value === null) return null;
  const r = value as Record<string, unknown>;
  const numbers = ["inserted", "updated", "unchanged", "keptLocal", "conflicts", "failed"] as const;
  if (r.status !== "SYNCED" && r.status !== "SYNC_FAILED") return null;
  for (const key of numbers) if (typeof r[key] !== "number" || !Number.isInteger(r[key]) || (r[key] as number) < 0) return null;
  return r as unknown as ReceiverResult;
}

// ---- Sender (device A) ----

export type SenderState = "idle" | "waiting" | "pending-approval" | "transferring" | "done" | "failed" | "cancelled" | "expired" | "denied";

export type SenderDeps = {
  listener: FrameListener;
  getSnapshot: () => Promise<Snapshot>;
  deviceId: string;
  deviceName: string;
  schemaVersion: number;
  onChange?: (session: SenderSession) => void;
  ttlMs?: number;
  requestTimeoutMs?: number;
  helloTimeoutMs?: number;
  now?: () => Date;
  // Test seam: lets a test damage a batch on the way out. Not used by the app.
  transformBatch?: (batch: Batch, attempt: number) => Batch;
};

export class SenderSession {
  state: SenderState = "idle";
  qrText: string | null = null;
  verificationCode: string | null = null;
  expiresAt: string | null = null;
  receiver: { deviceId: string; name: string } | null = null;
  progress = { served: 0, total: 0 };
  result: ReceiverResult | null = null;
  errorCode: string | null = null;

  private keys: SessionKeys | null = null;
  private secret: Uint8Array | null = null;
  private sessionId = "";
  private link: SecureLink | null = null;
  private busyCandidate = false;
  private ending = false;
  private failedAttempts = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private manifest: Manifest | null = null;
  private batches = new Map<string, Batch>();
  private readonly attempts = new Map<string, number>();

  constructor(private readonly deps: SenderDeps) {}

  private set(state: SenderState, errorCode: string | null = null) {
    this.state = state;
    if (errorCode) this.errorCode = errorCode;
    this.deps.onChange?.(this);
  }

  // Starts the temporary service and makes the QR text.
  async start(): Promise<void> {
    if (this.state !== "idle") return;
    const now = (this.deps.now ?? (() => new Date()))();
    this.secret = newSecret();
    this.sessionId = toBase64Url(getRandomBytes(12));
    this.keys = deriveSessionKeys(this.secret, this.sessionId);
    this.verificationCode = this.keys.verificationCode;
    const ttl = this.deps.ttlMs ?? DEFAULT_SESSION_TTL_MS;
    this.expiresAt = new Date(now.getTime() + ttl).toISOString();
    try {
      const address = await this.deps.listener.listen((connection) => void this.onConnection(connection));
      this.qrText = encodeQr({
        sessionId: this.sessionId,
        senderDeviceId: this.deps.deviceId,
        host: address.host,
        port: address.port,
        secret: this.secret,
        expiresAt: this.expiresAt,
      });
    } catch {
      await this.finish("failed", "listen-failed");
      return;
    }
    this.timer = setTimeout(() => void this.finish("expired", "expired"), ttl);
    this.set("waiting");
  }

  private async onConnection(connection: FrameConnection) {
    if (this.state !== "waiting" || this.busyCandidate || !this.keys) {
      connection.close(); // one receiver at a time; the first valid one wins
      return;
    }
    this.busyCandidate = true;
    const candidate = new SecureLink(connection, this.keys, this.sessionId, "sender");
    const hello = asMessage(await candidate.next(this.deps.helloTimeoutMs ?? 10_000));
    this.busyCandidate = false;
    const name = typeof hello?.name === "string" ? hello.name.trim().slice(0, 80) : "";
    const deviceId = typeof hello?.deviceId === "string" ? hello.deviceId : "";
    if (this.state !== "waiting" || !hello || hello.t !== "hello" || !name || !/^[A-Za-z0-9_-]{8,64}$/.test(deviceId)) {
      candidate.close();
      this.failedAttempts += 1;
      if (this.failedAttempts >= 5 && this.state === "waiting") await this.finish("failed", "too-many-attempts");
      return;
    }
    // The one-time secret is now used up: nobody else can join this session.
    this.link = candidate;
    this.receiver = { deviceId, name };
    this.set("pending-approval");
    void this.watchLink(candidate);
  }

  private async watchLink(link: SecureLink) {
    // While waiting for approval, a closing connection ends the session.
    while (this.state === "pending-approval") {
      if (link.closed) {
        await this.finish("failed", "interrupted");
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  // The sender's person approves this receiver. The transfer starts and the manifest is sent.
  async approve(): Promise<void> {
    const link = this.link;
    if (this.state !== "pending-approval" || !link) return;
    this.clearTimer();
    this.set("transferring");
    try {
      const snapshot = await this.deps.getSnapshot();
      const built = buildTransfer(snapshot, {
        schemaVersion: this.deps.schemaVersion,
        senderDeviceId: this.deps.deviceId,
        senderName: this.deps.deviceName,
        sessionId: this.sessionId,
        exportedAt: (this.deps.now ?? (() => new Date()))().toISOString(),
      });
      this.manifest = built.manifest;
      this.batches = built.batches;
      this.progress = { served: 0, total: built.batches.size };
      await link.send({ t: "approved" });
      await link.send({ t: "manifest", manifest: built.manifest });
    } catch {
      await this.finish("failed", "send-failed");
      return;
    }
    await this.serve(link);
  }

  private async serve(link: SecureLink) {
    const served = new Set<string>();
    const timeout = this.deps.requestTimeoutMs ?? 30_000;
    while (this.state === "transferring") {
      const message = asMessage(await link.next(timeout));
      if (this.state !== "transferring") return;
      if (!message) {
        await this.finish("failed", "interrupted");
        return;
      }
      if (message.t === "get" && typeof message.batchId === "string") {
        const batch = this.batches.get(message.batchId);
        if (!batch) {
          await link.send({ t: "error", code: "unknown-batch" }).catch(() => undefined);
          continue;
        }
        const attempt = (this.attempts.get(batch.batchId) ?? 0) + 1;
        this.attempts.set(batch.batchId, attempt);
        try {
          await link.send({ t: "batch", batch: this.deps.transformBatch ? this.deps.transformBatch(batch, attempt) : batch });
        } catch {
          await this.finish("failed", "send-failed");
          return;
        }
        served.add(batch.batchId);
        this.progress = { served: served.size, total: this.batches.size };
        this.deps.onChange?.(this);
      } else if (message.t === "result") {
        const result = readResult(message.result);
        this.result = result;
        await this.finish(result?.status === "SYNCED" ? "done" : "failed", result?.status === "SYNCED" ? null : "receiver-failed");
        return;
      } else if (message.t === "cancel") {
        await this.finish("cancelled", null);
        return;
      }
    }
  }

  async deny(): Promise<void> {
    if (this.state !== "pending-approval") return;
    await this.link?.send({ t: "denied" }).catch(() => undefined);
    await this.finish("denied", null);
  }

  async cancel(): Promise<void> {
    if (["done", "failed", "cancelled", "expired", "denied"].includes(this.state)) return;
    await this.link?.send({ t: "cancel" }).catch(() => undefined);
    await this.finish("cancelled", null);
  }

  private clearTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  // Ends the session for good: stops the temporary service, closes the connection and destroys the secret.
  private async finish(state: SenderState, errorCode: string | null) {
    // The first reason to end wins; closing the connection below must not start a second ending.
    if (this.ending || ["done", "failed", "cancelled", "expired", "denied"].includes(this.state)) return;
    this.ending = true;
    this.clearTimer();
    this.link?.close();
    this.link = null;
    await this.deps.listener.close().catch(() => undefined);
    this.secret?.fill(0);
    this.secret = null;
    this.keys = null;
    this.qrText = null;
    this.batches = new Map();
    this.set(state, errorCode);
  }
}

// ---- Receiver (device B) ----

export type ReceiverState = "idle" | "connecting" | "awaiting-approval" | "receiving" | "ready" | "failed" | "cancelled" | "denied";

export type ReceiverDeps = {
  connector: FrameConnector;
  deviceId: string;
  deviceName: string;
  schemaVersion: number;
  onChange?: (session: ReceiverSession) => void;
  requestTimeoutMs?: number;
  approvalTimeoutMs?: number;
  maxBatchAttempts?: number;
};

export class ReceiverSession {
  state: ReceiverState = "idle";
  errorCode: string | null = null;
  errorMessage: string | null = null;
  verificationCode: string | null = null;
  sender: { deviceId: string; name: string } | null = null;
  manifest: Manifest | null = null;
  progress = { received: 0, total: 0 };
  incoming: IncomingRecord[] = [];
  invalid: { id: string | null; type: string; reason: string }[] = [];

  private link: SecureLink | null = null;
  private stopped = false;

  constructor(private readonly deps: ReceiverDeps) {}

  private set(state: ReceiverState, code: string | null = null, message: string | null = null) {
    this.state = state;
    if (code) this.errorCode = code;
    if (message) this.errorMessage = message;
    this.deps.onChange?.(this);
  }

  private fail(code: string, message: string) {
    if (this.stopped) return;
    this.stopped = true;
    this.link?.close();
    this.set("failed", code, message);
  }

  // Connects, waits for the sender's approval, then pulls and checks every batch. Imports nothing:
  // when it reaches "ready" the caller shows a preview and asks the person.
  async start(qr: QrSession): Promise<void> {
    if (this.state !== "idle") return;
    this.set("connecting");
    const keys = deriveSessionKeys(qr.secret, qr.sessionId);
    this.verificationCode = keys.verificationCode;
    let connection: FrameConnection;
    try {
      connection = await this.deps.connector.connect(qr.host, qr.port);
    } catch {
      this.fail("unreachable", "The sender could not be reached. Check that both phones are on the same Wi-Fi network.");
      return;
    }
    const link = new SecureLink(connection, keys, qr.sessionId, "receiver");
    this.link = link;
    try {
      await link.send({ t: "hello", deviceId: this.deps.deviceId, name: this.deps.deviceName });
    } catch {
      this.fail("unreachable", "The sender could not be reached. Check that both phones are on the same Wi-Fi network.");
      return;
    }
    this.set("awaiting-approval");

    const approval = asMessage(await link.next(this.deps.approvalTimeoutMs ?? 120_000));
    if (this.stopped) return;
    if (approval?.t === "denied") {
      this.stopped = true;
      link.close();
      this.set("denied");
      return;
    }
    if (approval?.t === "cancel") return this.fail("cancelled-by-sender", "The sender cancelled.");
    if (approval?.t !== "approved") return this.fail("no-approval", "The sender did not approve in time, or the connection was lost.");

    const first = asMessage(await link.next(this.deps.requestTimeoutMs ?? 30_000));
    if (this.stopped) return;
    if (first?.t === "cancel") return this.fail("cancelled-by-sender", "The sender cancelled.");
    if (first?.t !== "manifest") return this.fail("interrupted", "The connection was lost before the transfer began.");
    const checked = validateManifest(first.manifest, this.deps.schemaVersion);
    if (!checked.ok) {
      await link.send({ t: "error", code: checked.code ?? "invalid" }).catch(() => undefined);
      return this.fail(checked.code ?? "invalid", checked.reason);
    }
    const manifest = checked.data;
    // Refuse a transfer that does not belong to the code that was scanned.
    if (manifest.sessionId !== qr.sessionId || manifest.senderDeviceId !== qr.senderDeviceId) {
      return this.fail("wrong-sender", "This transfer does not belong to the QR code you scanned.");
    }
    this.manifest = manifest;
    this.sender = { deviceId: manifest.senderDeviceId, name: manifest.senderName };
    this.progress = { received: 0, total: manifest.batches.length };
    this.set("receiving");

    const maxAttempts = this.deps.maxBatchAttempts ?? 3;
    for (const info of manifest.batches) {
      let accepted = false;
      for (let attempt = 1; attempt <= maxAttempts && !accepted; attempt += 1) {
        if (this.stopped) return;
        try {
          await link.send({ t: "get", batchId: info.batchId });
        } catch {
          return this.fail("interrupted", "The connection to the sender was lost. Nothing was imported.");
        }
        const reply = asMessage(await link.next(this.deps.requestTimeoutMs ?? 30_000));
        if (this.stopped) return;
        if (reply?.t === "cancel") return this.fail("cancelled-by-sender", "The sender cancelled.");
        if (reply?.t !== "batch") return this.fail("interrupted", "The connection to the sender was lost. Nothing was imported.");
        const check = checkBatch(info, reply.batch);
        if (!check.ok) continue; // damaged on the way: ask again
        this.incoming.push(...check.valid);
        this.invalid.push(...check.invalid);
        accepted = true;
      }
      if (!accepted) {
        await link.send({ t: "cancel" }).catch(() => undefined);
        return this.fail("integrity", "Some data was damaged during the transfer and could not be repaired. Nothing was imported.");
      }
      this.progress = { received: this.progress.received + 1, total: manifest.batches.length };
      this.deps.onChange?.(this);
    }
    if (this.stopped) return;
    this.set("ready");
  }

  // Tells the sender how the import ended, then closes the connection.
  async finish(result: ReceiverResult): Promise<void> {
    await this.link?.send({ t: "result", result }).catch(() => undefined);
    this.stopped = true;
    // Give the last message a moment to leave before the connection is closed.
    await new Promise((resolve) => setTimeout(resolve, 20));
    this.link?.close();
  }

  async cancel(): Promise<void> {
    if (this.stopped || ["failed", "cancelled", "denied"].includes(this.state)) return;
    this.stopped = true;
    await this.link?.send({ t: "cancel" }).catch(() => undefined);
    this.link?.close();
    this.set("cancelled");
  }
}
