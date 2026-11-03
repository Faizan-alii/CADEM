import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { utf8ToBytes } from "@noble/hashes/utils.js";
import { getRandomBytes } from "expo-crypto";

// Encryption of the messages between two phones, built only from established parts:
// HKDF-SHA256 (key derivation) and XChaCha20-Poly1305 (authenticated encryption) from @noble.
// The key comes from a random secret that travels ONLY inside the QR code (a screen, not the network).
// Anyone who has not scanned the QR code cannot produce or read a valid message.
// This protects against someone else on the same Wi-Fi. It does not protect against someone who photographs the QR code.

export const SECRET_BYTES = 32;
const NONCE_BYTES = 24;
export const MAX_FRAME_CHARS = 2_000_000;

export type Direction = "A2B" | "B2A";

export function newSecret(): Uint8Array {
  return getRandomBytes(SECRET_BYTES);
}

export function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromBase64Url(text: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) return null;
  try {
    const padded = text.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (text.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

export type SessionKeys = { key: Uint8Array; verificationCode: string };

// Both phones derive the same key and the same 6-digit code from the secret and the session id.
// The code is shown on both screens, so the people can see they are in the same session.
export function deriveSessionKeys(secret: Uint8Array, sessionId: string): SessionKeys {
  const salt = utf8ToBytes(sessionId);
  const key = hkdf(sha256, secret, salt, utf8ToBytes("cadem-sync-v1 key"), 32);
  const codeBytes = hkdf(sha256, secret, salt, utf8ToBytes("cadem-sync-v1 code"), 4);
  const number = ((codeBytes[0] << 24) | (codeBytes[1] << 16) | (codeBytes[2] << 8) | codeBytes[3]) >>> 0;
  return { key, verificationCode: String(number % 1_000_000).padStart(6, "0") };
}

function associatedData(sessionId: string, direction: Direction, sequence: number): Uint8Array {
  return utf8ToBytes(`${sessionId}|${direction}|${sequence}`);
}

// One encrypted message as text. The sequence number is part of the authenticated data, so a message
// that is replayed, reordered, or sent in the other direction fails to open.
export function sealFrame(keys: SessionKeys, sessionId: string, direction: Direction, sequence: number, message: unknown): string {
  const nonce = getRandomBytes(NONCE_BYTES);
  const sealed = xchacha20poly1305(keys.key, nonce, associatedData(sessionId, direction, sequence)).encrypt(utf8ToBytes(JSON.stringify(message)));
  const joined = new Uint8Array(NONCE_BYTES + sealed.length);
  joined.set(nonce, 0);
  joined.set(sealed, NONCE_BYTES);
  return toBase64Url(joined);
}

// Returns the message, or null for anything that is not a valid message of this session in the expected order.
export function openFrame(keys: SessionKeys, sessionId: string, direction: Direction, sequence: number, frame: string): unknown | null {
  try {
    if (frame.length > MAX_FRAME_CHARS) return null;
    const bytes = fromBase64Url(frame);
    if (!bytes || bytes.length <= NONCE_BYTES + 16) return null;
    const plain = xchacha20poly1305(keys.key, bytes.subarray(0, NONCE_BYTES), associatedData(sessionId, direction, sequence)).decrypt(bytes.subarray(NONCE_BYTES));
    return JSON.parse(new TextDecoder().decode(plain));
  } catch {
    return null;
  }
}
