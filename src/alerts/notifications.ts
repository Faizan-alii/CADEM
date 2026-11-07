import * as Notifications from "expo-notifications";
import { Platform } from "react-native";

import { notificationText } from "./describe";
import type { AlertType } from "../data/alertRepository";

// Android LOCAL notifications for new alerts. There is no server and no push: a notification can only be shown when the
// app itself finds a new condition, i.e. while CADEM is open (Dashboard or Alerts screen refreshes). CADEM does not watch
// the database in the background, so nothing is announced while the app is closed.

const CHANNEL_ID = "cadem-alerts";

// Called once when the app shell starts.
export function configureNotifications(): void {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
  });
}

// Returns whether the dedicated channel is usable. On some setups (seen in Expo Go) creating the channel fails inside the
// native module even though notifications themselves work; then the notification is sent without a channel id and Android
// uses expo-notifications' fallback channel, so an alert is still announced.
async function ensureChannel(): Promise<boolean> {
  if (Platform.OS !== "android") return false;
  try {
    await createChannel();
    return true;
  } catch {
    return false;
  }
}

async function createChannel(): Promise<void> {
  await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
    name: "Emergency alerts",
    importance: Notifications.AndroidImportance.DEFAULT,
    // PRIVATE: on a locked screen Android shows only that a notification exists, not its text.
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
    enableVibrate: false,
  });
}

export type NotificationPermission = "granted" | "denied-can-ask" | "denied-blocked";

export async function getNotificationPermission(): Promise<NotificationPermission> {
  const status = await Notifications.getPermissionsAsync();
  if (status.granted) return "granted";
  return status.canAskAgain ? "denied-can-ask" : "denied-blocked";
}

// Only called after the user pressed "Turn on notifications" and read why. If Android will not ask again, nothing is shown.
export async function requestNotificationPermission(): Promise<NotificationPermission> {
  const current = await getNotificationPermission();
  if (current !== "denied-can-ask") return current;
  await ensureChannel();
  const result = await Notifications.requestPermissionsAsync();
  if (result.granted) return "granted";
  return result.canAskAgain ? "denied-can-ask" : "denied-blocked";
}

// One notification for all new alerts of this refresh. The text only counts kinds of alerts (see notificationText).
export async function showAlertNotification(types: AlertType[]): Promise<boolean> {
  const text = notificationText(types);
  if (text === null) return false;
  if ((await getNotificationPermission()) !== "granted") return false;
  const channelReady = await ensureChannel();
  await Notifications.scheduleNotificationAsync({
    content: { title: text.title, body: text.body, data: { target: "alerts" } },
    trigger: channelReady ? { channelId: CHANNEL_ID } : null,
  });
  return true;
}

// A fixed test message (no data from any record) so the user can check that Android really shows notifications.
// Throws on failure so the screen can show the real reason.
export async function sendTestNotification(): Promise<void> {
  if ((await getNotificationPermission()) !== "granted") throw new Error("Android has not allowed notifications for this app.");
  const channelReady = await ensureChannel();
  await Notifications.scheduleNotificationAsync({
    content: { title: "CADEM: test notification", body: "Notifications work on this phone.", data: { target: "alerts" } },
    trigger: channelReady ? { channelId: CHANNEL_ID } : null,
  });
}

// Tapping a notification opens the Alerts screen. Returns a function that stops listening.
export function onNotificationOpened(open: () => void): () => void {
  const subscription = Notifications.addNotificationResponseReceivedListener((response) => {
    if (response.notification.request.content.data?.target === "alerts") open();
  });
  // The app may have been started by tapping a notification.
  const last = Notifications.getLastNotificationResponse();
  if (last?.notification.request.content.data?.target === "alerts") open();
  return () => subscription.remove();
}
