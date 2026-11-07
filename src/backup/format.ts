import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { pbkdf2Async } from "@noble/hashes/pbkdf2.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";

// The CADEM backup file. One JSON text file holding a small readable header and ONE encrypted block:
//
//   { magic, formatVersion, kdf: { name, iterations, salt }, cipher, nonce, data }
//
// `data` is the payload (the records and the information about the backup) encrypted with XChaCha20-Poly1305 using a key
// made from the user's password with PBKDF2-SHA256. XChaCha20-Poly1305 is authenticated encryption: a wrong password or
// ANY changed, cut or damaged byte makes decryption fail, so a file that opens is a file that is intact. Inside the
// payload a SHA-256 over the tables is checked as well. No custom cryptography: both algorithms come from @noble
// (the same libraries the PIN and the sync channel already use).

export const BACKUP_MAGIC = "CADEM-BACKUP";
export const BACKUP_FORMAT_VERSION = 1;
export const BACKUP_FILE_EXTENSION = "cadembackup";

// The tables a backup carries, parents first (the order records are put back). Everything else is deliberately left out:
//   sync_device (this phone's own identity), sync_baseline (agreements with other phones), sync_conflicts, sync_history,
//   alert_states (worked out again from the records), device_profile / local_profile (who owns THIS phone).
// The PIN is not in the database at all (it lives only in the phone's secure store), so it can never be in a backup.
export const BACKUP_TABLES = ["users_rescuers", "emergency_incidents", "victims_casualties", "inventory_supplies", "audit_events"] as const;
export type BackupTable = (typeof BACKUP_TABLES)[number];

export const BACKUP_TABLE_LABELS: Record<BackupTable, string> = {
  users_rescuers: "Rescuers",
  emergency_incidents: "Incidents",
  victims_casualties: "Victims",
  inventory_supplies: "Supplies",
  audit_events: "Audit history events",
};

export type Cell = string | number | null;
export type Row = Record<string, Cell>;
export type BackupTables = Record<BackupTable, Row[]>;

export type BackupMeta = {
  formatVersion: number;
  schemaVersion: number;
  appVersion: string;
  createdAt: string; // UTC ISO
  counts: Record<BackupTable, number>;
};

export type BackupPayload = { meta: BackupMeta; tables: BackupTables; tablesSha256: string };

// Slower than the PIN's 1,500 rounds because a backup password protects a file that leaves the phone and can be attacked
// on a fast computer. The number is stored in the file, so it can be raised later without breaking old backups.
export const BACKUP_KDF_ITERATIONS = 10000;
export const BACKUP_MIN_ITERATIONS = 1000;
export const BACKUP_MAX_ITERATIONS = 2000000;
export const BACKUP_PASSWORD_MIN_LENGTH = 8;
export const BACKUP_PASSWORD_MAX_LENGTH = 100;
const SALT_BYTES = 16;
const NONCE_BYTES = 24;
const KEY_BYTES = 32;
export const MAX_BACKUP_FILE_CHARS = 60 * 1024 * 1024;

export class BackupError extends Error {
  readonly code: "format" | "version" | "password" | "damaged" | "schema" | "password-weak";
  constructor(code: BackupError["code"], message: string) {
    super(message);
    this.name = "BackupError";
    this.code = code;
  }
}

export function checkBackupPassword(password: string): string | null {
  if (password.length < BACKUP_PASSWORD_MIN_LENGTH) return `Use at least ${BACKUP_PASSWORD_MIN_LENGTH} characters.`;
  if (password.length > BACKUP_PASSWORD_MAX_LENGTH) return `Use at most ${BACKUP_PASSWORD_MAX_LENGTH} characters.`;
  return null;
}

// ---- base64 (no Buffer on the phone) ----
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
export function toBase64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += B64[a >> 2] + B64[((a & 3) << 4) | (b >> 4)];
    out += i + 1 < bytes.length ? B64[((b & 15) << 2) | (c >> 6)] : "=";
    out += i + 2 < bytes.length ? B64[c & 63] : "=";
  }
  return out;
}
export function fromBase64(text: string): Uint8Array {
  if (text.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(text)) throw new BackupError("format", "Invalid encoding.");
  const padding = text.endsWith("==") ? 2 : text.endsWith("=") ? 1 : 0;
  const out = new Uint8Array((text.length / 4) * 3 - padding);
  let o = 0;
  for (let i = 0; i < text.length; i += 4) {
    const n = [0, 1, 2, 3].map((k) => (text[i + k] === "=" ? 0 : B64.indexOf(text[i + k])));
    const triple = (n[0] << 18) | (n[1] << 12) | (n[2] << 6) | n[3];
    if (o < out.length) out[o++] = (triple >> 16) & 255;
    if (o < out.length) out[o++] = (triple >> 8) & 255;
    if (o < out.length) out[o++] = triple & 255;
  }
  return out;
}

// ---- hashing the tables ----
// JSON.stringify keeps the order of the arrays and of each row's keys exactly as stored in the payload, so the same
// payload text always gives the same hash.
export function hashTables(tables: BackupTables): string {
  return bytesToHex(sha256(utf8ToBytes(JSON.stringify(tables))));
}

async function deriveKey(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  return pbkdf2Async(sha256, utf8ToBytes(password.normalize("NFKC")), salt, { c: iterations, dkLen: KEY_BYTES, asyncTick: 10 });
}

// ---- create ----
export async function encryptBackup(
  payload: BackupPayload,
  password: string,
  randomBytes: (length: number) => Uint8Array,
  iterations: number = BACKUP_KDF_ITERATIONS,
): Promise<string> {
  const weak = checkBackupPassword(password);
  if (weak) throw new BackupError("password-weak", weak);
  const salt = randomBytes(SALT_BYTES);
  const nonce = randomBytes(NONCE_BYTES);
  const key = await deriveKey(password, salt, iterations);
  const plain = utf8ToBytes(JSON.stringify(payload));
  const sealed = xchacha20poly1305(key, nonce).encrypt(plain);
  return JSON.stringify({
    magic: BACKUP_MAGIC,
    formatVersion: BACKUP_FORMAT_VERSION,
    kdf: { name: "pbkdf2-sha256", iterations, salt: toBase64(salt) },
    cipher: "xchacha20poly1305",
    nonce: toBase64(nonce),
    data: toBase64(sealed),
  });
}

// ---- open ----
type Envelope = { iterations: number; salt: Uint8Array; nonce: Uint8Array; sealed: Uint8Array };

function readEnvelope(text: string): Envelope {
  if (typeof text !== "string" || text.length === 0 || text.length > MAX_BACKUP_FILE_CHARS) {
    throw new BackupError("format", "This is not a CADEM backup file.");
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new BackupError("format", "This is not a CADEM backup file, or it is incomplete.");
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new BackupError("format", "This is not a CADEM backup file.");
  const file = raw as Record<string, unknown>;
  if (file.magic !== BACKUP_MAGIC) throw new BackupError("format", "This is not a CADEM backup file.");
  if (file.formatVersion !== BACKUP_FORMAT_VERSION) {
    throw new BackupError("version", "This backup was made by a different version of CADEM and cannot be used here.");
  }
  const kdf = file.kdf as Record<string, unknown> | null;
  if (
    typeof kdf !== "object" || kdf === null || kdf.name !== "pbkdf2-sha256" || file.cipher !== "xchacha20poly1305" ||
    typeof kdf.iterations !== "number" || !Number.isInteger(kdf.iterations) ||
    kdf.iterations < BACKUP_MIN_ITERATIONS || kdf.iterations > BACKUP_MAX_ITERATIONS ||
    typeof kdf.salt !== "string" || typeof file.nonce !== "string" || typeof file.data !== "string"
  ) {
    throw new BackupError("format", "The backup file header is damaged or incomplete.");
  }
  const salt = fromBase64(kdf.salt);
  const nonce = fromBase64(file.nonce);
  const sealed = fromBase64(file.data);
  if (salt.length !== SALT_BYTES || nonce.length !== NONCE_BYTES || sealed.length < 16) {
    throw new BackupError("format", "The backup file header is damaged or incomplete.");
  }
  return { iterations: kdf.iterations, salt, nonce, sealed };
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

// Checks the SHAPE only (which tables, which kinds of values). The records themselves are checked by the database's own
// rules (CHECK constraints and foreign keys) when they are put back, inside a transaction that is rolled back on any failure.
export function validatePayload(value: unknown): BackupPayload {
  if (!isRecord(value) || !isRecord(value.meta) || !isRecord(value.tables) || typeof value.tablesSha256 !== "string") {
    throw new BackupError("damaged", "The backup content is incomplete.");
  }
  const meta = value.meta;
  if (
    meta.formatVersion !== BACKUP_FORMAT_VERSION || !Number.isInteger(meta.schemaVersion) || (meta.schemaVersion as number) < 1 ||
    typeof meta.appVersion !== "string" || typeof meta.createdAt !== "string" || !isRecord(meta.counts)
  ) {
    throw new BackupError("damaged", "The backup information is incomplete.");
  }
  const tables = {} as BackupTables;
  const counts = {} as Record<BackupTable, number>;
  for (const table of BACKUP_TABLES) {
    const rows = (value.tables as Record<string, unknown>)[table];
    if (!Array.isArray(rows)) throw new BackupError("damaged", "The backup is missing some records.");
    for (const row of rows) {
      if (!isRecord(row) || Object.keys(row).length === 0) throw new BackupError("damaged", "The backup contains an invalid record.");
      for (const [name, cell] of Object.entries(row)) {
        const fine = cell === null || typeof cell === "string" || (typeof cell === "number" && Number.isFinite(cell));
        if (!fine || !/^[a-z_]{1,40}$/.test(name)) throw new BackupError("damaged", "The backup contains an invalid record.");
      }
    }
    if ((meta.counts as Record<string, unknown>)[table] !== rows.length) {
      throw new BackupError("damaged", "The record counts in the backup do not match its content.");
    }
    tables[table] = rows as Row[];
    counts[table] = rows.length;
  }
  if (hashTables(tables) !== value.tablesSha256) throw new BackupError("damaged", "The backup content does not match its checksum.");
  return {
    meta: {
      formatVersion: meta.formatVersion as number,
      schemaVersion: meta.schemaVersion as number,
      appVersion: meta.appVersion,
      createdAt: meta.createdAt,
      counts,
    },
    tables,
    tablesSha256: value.tablesSha256,
  };
}

export async function decryptBackup(text: string, password: string): Promise<BackupPayload> {
  const envelope = readEnvelope(text);
  const key = await deriveKey(password, envelope.salt, envelope.iterations);
  let plain: Uint8Array;
  try {
    plain = xchacha20poly1305(key, envelope.nonce).decrypt(envelope.sealed);
  } catch {
    // The authentication tag does not match: wrong password OR a changed / damaged file. They cannot be told apart.
    throw new BackupError("password", "Wrong password, or the backup file is damaged.");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(plain));
  } catch {
    throw new BackupError("damaged", "The backup content is damaged.");
  }
  return validatePayload(parsed);
}
