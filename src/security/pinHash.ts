import { pbkdf2Async } from "@noble/hashes/pbkdf2.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";

import { PBKDF2_ITERATIONS, PBKDF2_SALT_BYTES } from "../constants/policy";
import type { PinHasher, PinVerifier } from "../auth/types";

const DERIVED_KEY_BYTES = 32;

// The PIN is digits only, so one byte per character is exact.
function pinToBytes(pin: string): Uint8Array {
  return Uint8Array.from(pin, (character) => character.charCodeAt(0));
}

async function derive(pin: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  // pbkdf2Async hands control back to the app regularly, so the screen does not freeze.
  return pbkdf2Async(sha256, pinToBytes(pin), salt, {
    c: iterations,
    dkLen: DERIVED_KEY_BYTES,
    asyncTick: 10,
  });
}

// Compares without stopping at the first difference.
export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i += 1) difference |= a[i] ^ b[i];
  return difference === 0;
}

// randomBytes is injected so tests can run without the phone's crypto module.
export function createPinHasher(
  randomBytes: (length: number) => Uint8Array,
  iterations: number = PBKDF2_ITERATIONS,
): PinHasher {
  return {
    async create(pin) {
      const salt = randomBytes(PBKDF2_SALT_BYTES);
      const hash = await derive(pin, salt, iterations);
      return {
        version: 1,
        algorithm: "pbkdf2-sha256",
        iterations,
        salt: bytesToHex(salt),
        hash: bytesToHex(hash),
      } satisfies PinVerifier;
    },

    async verify(pin, verifier) {
      const candidate = await derive(pin, hexToBytes(verifier.salt), verifier.iterations);
      return constantTimeEqual(candidate, hexToBytes(verifier.hash));
    },

    isCurrent(verifier) {
      return verifier.algorithm === "pbkdf2-sha256" && verifier.iterations === iterations;
    },
  };
}
