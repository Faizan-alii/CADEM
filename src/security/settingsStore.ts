import * as SecureStore from "expo-secure-store";

import { parseLockTimeout } from "../auth/lockPolicy";

// Security preferences live in SecureStore, next to the PIN data, not in a plain file. The value is not secret, but a
// weaker setting must not be easy to plant. Unreadable data means the strictest setting.
const SETTINGS_KEY = "cadem.security.settings.v1";

export const settingsStore = {
  async loadLockTimeout(): Promise<number> {
    return parseLockTimeout(await SecureStore.getItemAsync(SETTINGS_KEY));
  },
  async saveLockTimeout(lockTimeoutMs: number): Promise<void> {
    await SecureStore.setItemAsync(SETTINGS_KEY, JSON.stringify({ lockTimeoutMs }));
  },
};
