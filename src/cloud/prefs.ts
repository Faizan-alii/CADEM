import * as SecureStore from "expo-secure-store";

// The person's cloud choices. Defaults are the careful ones: cloud sync OFF until switched on, and Wi-Fi only ON so mobile
// data is never used unexpectedly. Damaged data means the defaults.
const KEY = "cadem.cloud.prefs.v1";

export type CloudPrefs = { enabled: boolean; wifiOnly: boolean };
export const DEFAULT_PREFS: CloudPrefs = { enabled: false, wifiOnly: true };

export function parsePrefs(raw: string | null): CloudPrefs {
  if (raw === null) return DEFAULT_PREFS;
  try {
    const value = JSON.parse(raw) as Record<string, unknown>;
    return {
      enabled: value.enabled === true,
      wifiOnly: value.wifiOnly === false ? false : true,
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

export const cloudPrefsStore = {
  async load(): Promise<CloudPrefs> {
    return parsePrefs(await SecureStore.getItemAsync(KEY));
  },
  async save(prefs: CloudPrefs): Promise<void> {
    await SecureStore.setItemAsync(KEY, JSON.stringify(prefs));
  },
};
