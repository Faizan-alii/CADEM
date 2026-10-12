// In-memory stand-in for expo-secure-store.
export const store = new Map<string, string>();
let failWritesFor: string | null = null;
export function setFailWrites(keyPart: string | null): void {
  failWritesFor = keyPart;
}
export async function getItemAsync(key: string): Promise<string | null> {
  return store.has(key) ? (store.get(key) as string) : null;
}
export async function setItemAsync(key: string, value: string): Promise<void> {
  if (failWritesFor && key.includes(failWritesFor)) throw new Error("simulated write failure");
  store.set(key, value);
}
export async function deleteItemAsync(key: string): Promise<void> {
  store.delete(key);
}
