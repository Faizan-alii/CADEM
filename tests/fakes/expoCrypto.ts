import { randomBytes, randomUUID as nodeRandomUUID } from "node:crypto";

export function randomUUID(): string {
  return nodeRandomUUID();
}
export function getRandomBytes(length: number): Uint8Array {
  return new Uint8Array(randomBytes(length));
}
