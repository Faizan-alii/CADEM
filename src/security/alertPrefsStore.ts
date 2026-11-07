import * as SecureStore from "expo-secure-store";

// Whether the user asked CADEM to show Android notifications for new alerts. Off until the user switches it on.
// Kept in secure store like the other security preferences; damaged data means "off".
const KEY = "cadem.alerts.prefs.v1";

export function parseNotificationsEnabled(raw: string | null): boolean {
  if (raw === null) return false;
  try {
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === "object" && parsed !== null && (parsed as Record<string, unknown>).notificationsEnabled === true;
  } catch {
    return false;
  }
}

export const alertPrefsStore = {
  async loadNotificationsEnabled(): Promise<boolean> {
    return parseNotificationsEnabled(await SecureStore.getItemAsync(KEY));
  },
  async saveNotificationsEnabled(enabled: boolean): Promise<void> {
    await SecureStore.setItemAsync(KEY, JSON.stringify({ notificationsEnabled: enabled }));
  },
};
