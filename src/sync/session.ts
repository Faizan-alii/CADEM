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
import { buildTransfer, checkBatch, validateManifest, type Batch, type BatchInfo, type Manifest, type Snapshot } from "./transfer";
import type { FrameConnection, FrameConnector, FrameListener } from "./transport";

// One-way session: the SENDER (device A) shows a QR code and serves its records, the RECEIVER (device B)
// scans it, asks for the records batch by batch and checks them. B decides what to import; A is never changed.
// The QR code carries only how to connect and a one-time secret, never a record.

export const DEFAULT_SESSION_TTL_MS = 5 * 60 * 1000;
export const DEFAULT_REVIEW_TIMEOUT_MS = 10 * 60 * 1000;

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

export type SyncResult = {
  status: "SYNCED" | "SYNC_FAILED";
  inserted: number;
  updated: number;
  unchanged: number;
  keptLocal: number;
  conflicts: number;
  failed: number;
};

function readResult(value: unknown): SyncResult | null {
  if (typeof value !== "object" || value === null) return null;
  const r = value as Record<string, unknown>;
  const numbers = ["inserted", "updated", "unchanged", "keptLocal", "conflicts", "failed"] as const;
  if (r.status !== "SYNCED" && r.status !== "SYNC_FAILED") return null;
  for (const key of numbers) if (typeof r[key] !== "number" || !Number.isInteger(r[key]) || (r[key] as number) < 0) return null;
  return r as unknown as SyncResult;
}

// ---- One two-way session ----
//
// Both phones run the same code. The HOST shows the QR code and waits; the GUEST scans it. Once the host's person
// has approved the guest, both phones do the same thing: each sends its manifest, each pulls the other's batches
// and checks them, each shows its own preview and asks its own person, each imports, each reports its result.
// Nothing is imported before the person on that phone confirms, and a phone's own records are never replaced:
// every incoming record goes through the decision rule in plan.ts.

export type SyncRole = "host" | "guest";
export type SyncState =
  | "idle"
  | "waiting" // host: QR shown
  | "connecting" // guest
  | "pending-approval" // host: a phone wants to join
  | "awaiting-approval" // guest
  | "exchanging" // manifests and batches are travelling
  | "ready" // everything from the other phone arrived and was checked: preview, then confirm
  | "importing"
  | "waiting-peer" // this phone is done, waiting for the other phone's result
  | "done"
  | "failed"
  | "cancelled"
  | "expired"
  | "denied";

const FINAL_STATES: readonly SyncState[] = ["done", "failed", "cancelled", "expired", "denied"];

export type SyncDeps = {
  role: SyncRole;
  // The host uses the listener, the guest uses the connector.
  listener?: FrameListener;
  connector?: FrameConnector;
  deviceId: string;
  deviceName: string;
  schemaVersion: number;
  getSnapshot: () => Promise<Snapshot>;
  // This phone's last agreed hash with the other phone, keyed "TYPE:id" (sent along as base hints).
  getBases: (peerDeviceId: string) => Promise<Map<string, string>>;
  onChange?: (session: SyncSession) => void;
  ttlMs?: number;
  requestTimeoutMs?: number;
  // How long to wait for the other phone's person to read the preview and confirm.
  reviewTimeoutMs?: number;
  approvalTimeoutMs?: number;
  helloTimeoutMs?: number;
  maxBatchAttempts?: number;
  now?: () => Date;
  // Test seam: lets a test damage a batch on the way out. Not used by the app.
  transformBatch?: (batch: Batch, attempt: number) => Batch;
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export class SyncSession {
  state: SyncState = "idle";
  readonly role: SyncRole;
  qrText: string | null = null;
  verificationCode: string | null = null;
  expiresAt: string | null = null;
  peer: { deviceId: string; name: string | null } | null = null;
  manifest: Manifest | null = null;
  progress = { received: 0, total: 0 };
  served = { count: 0, total: 0 };
  incoming: IncomingRecord[] = [];
  incomingBases = new Map<string, string>();
  invalid: { id: string | null; type: string; reason: string }[] = [];
  ownResult: SyncResult | null = null;
  peerResult: SyncResult | null = null;
  errorCode: string | null = null;
  errorMessage: string | null = null;
  errorDetail: string | null = null;

  private keys: SessionKeys | null = null;
  private secret: Uint8Array | null = null;
  private sessionId = "";
  private link: SecureLink | null = null;
  private busyCandidate = false;
  private failedAttempts = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private ending = false;
  private ownBatches = new Map<string, Batch>();
  private readonly attempts = new Map<string, number>();

  constructor(private readonly deps: SyncDeps) {
    this.role = deps.role;
  }

  private set(state: SyncState) {
    this.state = state;
    this.deps.onChange?.(this);
  }

  private clock(): Date {
    return (this.deps.now ?? (() => new Date()))();
  }

  // Host: starts the temporary service and makes the QR text. Guest: pass the scanned QR; this connects, waits for
  // the host's approval and then runs the whole exchange, so the returned promise ends when the session ends.
  async start(qr?: QrSession): Promise<void> {
    if (this.state !== "idle") return;
    if (this.role === "host") return this.startHosting();
    if (!qr) throw new Error("A guest needs the scanned QR code.");
    return this.startJoining(qr);
  }

  // ---- host ----

  private async startHosting() {
    const listener = this.deps.listener;
    if (!listener) throw new Error("A host needs a listener.");
    this.secret = newSecret();
    this.sessionId = toBase64Url(getRandomBytes(12));
    this.keys = deriveSessionKeys(this.secret, this.sessionId);
    this.verificationCode = this.keys.verificationCode;
    const ttl = this.deps.ttlMs ?? DEFAULT_SESSION_TTL_MS;
    this.expiresAt = new Date(this.clock().getTime() + ttl).toISOString();
    try {
      const address = await listener.listen((connection) => void this.onConnection(connection));
      this.qrText = encodeQr({
        sessionId: this.sessionId,
        senderDeviceId: this.deps.deviceId,
        host: address.host,
        port: address.port,
        secret: this.secret,
        expiresAt: this.expiresAt,
      });
    } catch (problem) {
      // Short technical reason (no record data) so the person can report what went wrong.
      this.errorDetail = (problem instanceof Error ? problem.message : String(problem)).slice(0, 200);
      await this.end("failed", "listen-failed");
      return;
    }
    this.timer = setTimeout(() => void this.end("expired", "expired"), ttl);
    this.set("waiting");
  }

  private async onConnection(connection: FrameConnection) {
    if (this.state !== "waiting" || this.busyCandidate || !this.keys) {
      connection.close(); // one guest at a time; the first valid one wins
      return;
    }
    this.busyCandidate = true;
    const candidate = new SecureLink(connection, this.keys, this.sessionId, "sender");
    const hello = asMessage(await candidate.next(this.deps.helloTimeoutMs ?? 10_000));
    this.busyCandidate = false;
    const name = typeof hello?.name === "string" ? hello.name.trim().slice(0, 80) : "";
    const deviceId = typeof hello?.deviceId === "string" ? hello.deviceId : "";
    if (this.state !== "waiting" || !hello || hello.t !== "hello" || !name || !/^[A-Za-z0-9_-]{8,64}$/.test(deviceId) || deviceId === this.deps.deviceId) {
      candidate.close();
      this.failedAttempts += 1;
      if (this.failedAttempts >= 5 && this.state === "waiting") await this.end("failed", "too-many-attempts");
      return;
    }
    // The one-time secret is now used up: nobody else can join this session.
    this.link = candidate;
    this.peer = { deviceId, name };
    this.set("pending-approval");
    void this.watchLink(candidate);
  }

  private async watchLink(link: SecureLink) {
    while (this.state === "pending-approval") {
      if (link.closed) {
        await this.end("failed", "interrupted");
        return;
      }
      await sleep(50);
    }
  }

  // The host's person approves the guest. The exchange starts and this resolves when the session ends.
  async approve(): Promise<void> {
    const link = this.link;
    if (this.role !== "host" || this.state !== "pending-approval" || !link) return;
    this.clearTimer();
    try {
      await link.send({ t: "approved" });
    } catch {
      await this.end("failed", "send-failed");
      return;
    }
    await this.run(link);
  }

  async deny(): Promise<void> {
    if (this.role !== "host" || this.state !== "pending-approval") return;
    await this.link?.send({ t: "denied" }).catch(() => undefined);
    await this.end("denied", null);
  }

  // ---- guest ----

  private async startJoining(qr: QrSession) {
    const connector = this.deps.connector;
    if (!connector) throw new Error("A guest needs a connector.");
    this.sessionId = qr.sessionId;
    this.peer = { deviceId: qr.senderDeviceId, name: null };
    this.set("connecting");
    const keys = deriveSessionKeys(qr.secret, qr.sessionId);
    this.keys = keys;
    this.verificationCode = keys.verificationCode;
    let connection: FrameConnection;
    try {
      connection = await connector.connect(qr.host, qr.port);
    } catch {
      await this.end("failed", "unreachable", "The other phone could not be reached. Check that both phones are on the same Wi-Fi network.");
      return;
    }
    const link = new SecureLink(connection, keys, qr.sessionId, "receiver");
    this.link = link;
    try {
      await link.send({ t: "hello", deviceId: this.deps.deviceId, name: this.deps.deviceName });
    } catch {
      await this.end("failed", "unreachable", "The other phone could not be reached. Check that both phones are on the same Wi-Fi network.");
      return;
    }
    this.set("awaiting-approval");
    const approval = asMessage(await link.next(this.deps.approvalTimeoutMs ?? 120_000));
    if (this.ending) return;
    if (approval?.t === "denied") return this.end("denied", null);
    if (approval?.t === "cancel") return this.end("cancelled", "cancelled-by-peer", "The other phone cancelled.");
    if (approval?.t !== "approved") {
      return this.end("failed", "no-approval", "The other phone did not approve in time, or the connection was lost.");
    }
    await this.run(link);
  }

  // ---- the exchange (both roles) ----

  private async run(link: SecureLink): Promise<void> {
    const peerId = this.peer?.deviceId ?? "";
    this.set("exchanging");
    try {
      const [snapshot, bases] = await Promise.all([this.deps.getSnapshot(), this.deps.getBases(peerId)]);
      const built = buildTransfer(
        snapshot,
        { schemaVersion: this.deps.schemaVersion, senderDeviceId: this.deps.deviceId, senderName: this.deps.deviceName, sessionId: this.sessionId, exportedAt: this.clock().toISOString() },
        bases,
      );
      this.ownBatches = built.batches;
      this.served = { count: 0, total: built.batches.size };
      await link.send({ t: "manifest", manifest: built.manifest });
    } catch {
      await this.end("failed", "send-failed");
      return;
    }

    const maxAttempts = this.deps.maxBatchAttempts ?? 3;
    const requestTimeout = this.deps.requestTimeoutMs ?? 30_000;
    const reviewTimeout = this.deps.reviewTimeoutMs ?? DEFAULT_REVIEW_TIMEOUT_MS;
    const servedIds = new Set<string>();
    let pulling: BatchInfo | null = null;
    let nextBatch = 0;
    let pullAttempt = 0;

    const requestNext = async () => {
      const manifest = this.manifest;
      if (!manifest) return;
      if (nextBatch >= manifest.batches.length) {
        pulling = null;
        this.set("ready");
        return;
      }
      pulling = manifest.batches[nextBatch];
      pullAttempt += 1;
      await link.send({ t: "get", batchId: pulling.batchId });
    };

    while (!this.ending) {
      // Waiting for data we asked for is a lost connection after a short silence; once everything has
      // arrived the other phone's person may take minutes to read the preview.
      const message = asMessage(await link.next(this.state === "exchanging" ? requestTimeout : reviewTimeout));
      if (this.ending) return;
      if (!message) {
        await this.end("failed", "interrupted", "The connection to the other phone was lost.");
        return;
      }
      try {
        if (message.t === "manifest" && !this.manifest) {
          const checked = validateManifest(message.manifest, this.deps.schemaVersion);
          if (!checked.ok) {
            await link.send({ t: "error", code: checked.code ?? "invalid" }).catch(() => undefined);
            await this.end("failed", checked.code ?? "invalid", checked.reason);
            return;
          }
          if (checked.data.sessionId !== this.sessionId || checked.data.senderDeviceId !== peerId) {
            await this.end("failed", "wrong-sender", "This transfer does not belong to the QR code that was scanned.");
            return;
          }
          this.manifest = checked.data;
          this.peer = { deviceId: peerId, name: checked.data.senderName };
          this.progress = { received: 0, total: checked.data.batches.length };
          this.deps.onChange?.(this);
          await requestNext();
        } else if (message.t === "get" && typeof message.batchId === "string") {
          const batch = this.ownBatches.get(message.batchId);
          if (!batch) {
            await link.send({ t: "error", code: "unknown-batch" });
            continue;
          }
          const attempt = (this.attempts.get(batch.batchId) ?? 0) + 1;
          this.attempts.set(batch.batchId, attempt);
          await link.send({ t: "batch", batch: this.deps.transformBatch ? this.deps.transformBatch(batch, attempt) : batch });
          servedIds.add(batch.batchId);
          this.served = { count: servedIds.size, total: this.ownBatches.size };
          this.deps.onChange?.(this);
        } else if (message.t === "batch" && pulling) {
          const info: BatchInfo = pulling;
          const check = checkBatch(info, message.batch);
          if (check.ok) {
            this.incoming.push(...check.valid);
            this.invalid.push(...check.invalid);
            for (const [key, hash] of check.bases) this.incomingBases.set(key, hash);
            this.progress = { received: this.progress.received + 1, total: this.progress.total };
            nextBatch += 1;
            pullAttempt = 0;
            this.deps.onChange?.(this);
            await requestNext();
          } else if (pullAttempt < maxAttempts) {
            await requestNext(); // damaged on the way: ask again
          } else {
            await link.send({ t: "cancel" }).catch(() => undefined);
            await this.end("failed", "integrity", "Some data was damaged during the transfer and could not be repaired. Nothing was imported.");
            return;
          }
        } else if (message.t === "done") {
          this.peerResult = readResult(message.result);
          if (this.ownResult) {
            await this.finishDone();
            return;
          }
        } else if (message.t === "cancel") {
          await this.end("cancelled", "cancelled-by-peer", "The other phone cancelled.");
          return;
        } else if (message.t === "error") {
          await this.end("failed", typeof message.code === "string" ? message.code.slice(0, 40) : "peer-error", "The other phone reported a problem.");
          return;
        }
      } catch {
        await this.end("failed", "send-failed", "The data could not be sent.");
        return;
      }
    }
  }

  // This phone's person pressed Import and the import is running (the preview is closed).
  beginImport() {
    if (this.state === "ready") this.set("importing");
  }

  // This phone finished (or failed) its import: tell the other phone. When both phones have reported, the session is done.
  async reportResult(result: SyncResult): Promise<void> {
    if (this.ending || this.ownResult) return;
    this.ownResult = result;
    await this.link?.send({ t: "done", result }).catch(() => undefined);
    if (this.peerResult) {
      await this.finishDone();
      return;
    }
    this.set("waiting-peer");
  }

  private async finishDone() {
    await sleep(40); // let our last message leave before the connection closes
    await this.end("done", null);
  }

  async cancel(): Promise<void> {
    if (FINAL_STATES.includes(this.state) || this.ending) return;
    await this.link?.send({ t: "cancel" }).catch(() => undefined);
    await this.end("cancelled", null);
  }

  private clearTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  // Ends the session for good: stops the temporary service, closes the connection and destroys the secret.
  // The first reason to end wins; closing the connection must not start a second ending.
  private async end(state: SyncState, errorCode: string | null, errorMessage: string | null = null) {
    if (this.ending || FINAL_STATES.includes(this.state)) return;
    this.ending = true;
    this.clearTimer();
    this.link?.close();
    this.link = null;
    if (this.deps.listener) await this.deps.listener.close().catch(() => undefined);
    this.secret?.fill(0);
    this.secret = null;
    this.keys = null;
    this.qrText = null;
    this.ownBatches = new Map();
    if (errorCode) this.errorCode = errorCode;
    if (errorMessage) this.errorMessage = errorMessage;
    this.set(state);
  }
}
