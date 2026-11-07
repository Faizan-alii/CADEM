import { countActiveAlerts, listUnnotifiedActive, markNotified, refreshAlerts } from "../data/alertRepository";
import { alertPrefsStore } from "../security/alertPrefsStore";
import { showAlertNotification } from "./notifications";

// One call for the screens: look at the real records, update the alerts, and (only if the user turned notifications on and
// Android allows them) announce NEW alerts once. Safe to call as often as a screen comes into view: the same condition
// never creates a second alert and never a second notification.
export async function refreshAlertsAndNotify(): Promise<{ active: number; notifyError?: string }> {
  await refreshAlerts();
  let notifyError: string | undefined;
  try {
    if (await alertPrefsStore.loadNotificationsEnabled()) {
      const fresh = await listUnnotifiedActive();
      if (fresh.length > 0 && (await showAlertNotification(fresh.map((a) => a.type)))) {
        await markNotified(fresh.map((a) => a.id));
      }
    }
  } catch (error) {
    // A notification problem must never hide the alerts themselves; they are still listed in the app.
    // The reason is returned (system message only, never record data) so the Alerts screen can show it.
    notifyError = (error instanceof Error ? error.message : "unknown error").slice(0, 160);
  }
  return { active: await countActiveAlerts(), notifyError };
}
