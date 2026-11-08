// Where the cloud sign-in session is kept: the phone's secure store (the same protected storage as the PIN data), never
// plain files or the database. The secure store allows only about 2 KB per value and a session is bigger, so the text is
// split into pieces. This is the storage object the Supabase client asks for (getItem / setItem / removeItem).

export type SecureKeyValue = {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
};

export type AsyncStorage = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
};

const CHUNK = 1800;
const PREFIX = "cadem.cloud.session.";

// Secure-store keys may only hold letters, digits, ".", "-" and "_".
const slot = (key: string) => PREFIX + key.replace(/[^A-Za-z0-9._-]/g, "_");

export function createChunkedStorage(store: SecureKeyValue): AsyncStorage {
  async function removeItem(key: string): Promise<void> {
    const base = slot(key);
    const count = Number(await store.getItemAsync(`${base}.count`));
    if (Number.isInteger(count) && count > 0 && count < 100) {
      for (let i = 0; i < count; i += 1) await store.deleteItemAsync(`${base}.${i}`);
    }
    await store.deleteItemAsync(`${base}.count`);
  }

  return {
    async getItem(key) {
      const base = slot(key);
      const count = Number(await store.getItemAsync(`${base}.count`));
      if (!Number.isInteger(count) || count < 1 || count > 100) return null;
      let text = "";
      for (let i = 0; i < count; i += 1) {
        const piece = await store.getItemAsync(`${base}.${i}`);
        if (piece === null) return null; // a missing piece means the value is unusable, so there is no session
        text += piece;
      }
      return text;
    },
    async setItem(key, value) {
      const base = slot(key);
      // Remove the old pieces first so a shorter value never leaves stale pieces behind.
      await removeItem(key);
      const pieces = Math.max(1, Math.ceil(value.length / CHUNK));
      for (let i = 0; i < pieces; i += 1) await store.setItemAsync(`${base}.${i}`, value.slice(i * CHUNK, (i + 1) * CHUNK));
      // The count is written LAST: a value that was only half written is never read.
      await store.setItemAsync(`${base}.count`, String(pieces));
    },
    removeItem,
  };
}
