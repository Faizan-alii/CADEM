// When may the phone talk to the cloud, and what should the screen say? Pure functions: no network, no storage.
//
// Wi-Fi and internet are different things: a phone can be on Wi-Fi (or on another phone's hotspot) with no way out. The
// network layer measures both, and this file never treats "connected to Wi-Fi" as "internet works".

export type NetworkKind = "wifi" | "cellular" | "none" | "other";
// internet: true = the cloud answered, false = it could not be reached, null = not measured (unknown).
export type NetworkInfo = { kind: NetworkKind; internet: boolean | null };

export type Blocker = "not-configured" | "disabled" | "not-linked" | "auth-required" | "account-mismatch" | "waiting-internet" | "waiting-wifi";

export type EligibilityInput = {
  configured: boolean;
  enabled: boolean;
  linked: boolean;
  signedInUserId: string | null;
  linkedUserId: string | null;
  network: NetworkInfo;
  wifiOnly: boolean;
};

export function blockerFor(input: EligibilityInput): Blocker | null {
  if (!input.configured) return "not-configured";
  if (!input.enabled) return "disabled";
  if (input.signedInUserId === null) return "auth-required";
  // A different account is never given the previous account's records, and never merged with them.
  if (input.linked && input.linkedUserId !== null && input.linkedUserId !== input.signedInUserId) return "account-mismatch";
  if (!input.linked) return "not-linked";
  const { kind, internet } = input.network;
  if (kind === "none") return "waiting-internet";
  // Wi-Fi only: mobile data (or anything that is not Wi-Fi) must not be used, whether or not it has internet.
  if (input.wifiOnly && kind !== "wifi") return "waiting-wifi";
  // On Wi-Fi without a way out, or not measured yet, nothing is sent.
  if (internet !== true) return "waiting-internet";
  return null;
}

export type CloudStatus = Blocker | "syncing" | "failed" | "needs-review" | "pending" | "synced";

export type StatusInput = EligibilityInput & {
  syncing: boolean;
  openConflicts: number;
  pending: number;
  lastRunFailed: boolean;
  everSynced: boolean;
};

export function cloudStatus(input: StatusInput): CloudStatus {
  const blocker = blockerFor(input);
  if (blocker === "not-configured" || blocker === "disabled" || blocker === "auth-required" || blocker === "account-mismatch" || blocker === "not-linked") return blocker;
  if (input.syncing) return "syncing";
  if (input.openConflicts > 0) return "needs-review";
  if (blocker !== null) return blocker; // waiting for Internet / Wi-Fi (pending changes stay safely stored)
  if (input.lastRunFailed) return "failed";
  if (input.pending > 0 || !input.everSynced) return "pending";
  return "synced";
}

export const STATUS_LABEL: Record<CloudStatus, string> = {
  "not-configured": "Cloud Not Set Up",
  disabled: "Cloud Sync Disabled",
  "not-linked": "Not Linked Yet",
  "auth-required": "Authentication Required",
  "account-mismatch": "Different Account",
  "waiting-internet": "Waiting for Internet",
  "waiting-wifi": "Waiting for Wi-Fi",
  syncing: "Syncing",
  failed: "Sync Failed",
  "needs-review": "Conflict Requires Review",
  pending: "Pending Changes",
  synced: "Synced",
};

export const STATUS_HELP: Record<CloudStatus, string> = {
  "not-configured": "This build has no cloud project. Everything else in CADEM works normally.",
  disabled: "Cloud sync is off. Your records stay on this phone.",
  "not-linked": "Sign-in is done. Link this phone to your cloud workspace to start.",
  "auth-required": "Sign in to your cloud account to synchronize. Your records and pending changes are safe on this phone.",
  "account-mismatch": "This phone is linked to a different cloud account. Nothing is uploaded until you unlink or sign in with the linked account.",
  "waiting-internet": "No working internet right now. Changes wait on this phone and are sent when internet returns.",
  "waiting-wifi": "\"Sync only on Wi-Fi\" is on and this phone is not on Wi-Fi. Changes wait on this phone.",
  syncing: "Synchronizing with the cloud.",
  failed: "The last synchronization did not finish. Nothing was lost; it will be tried again.",
  "needs-review": "A record was changed on this phone and in the cloud. Both versions are kept. Open Sync Center to choose.",
  pending: "There are changes on this phone that the cloud has not confirmed yet.",
  synced: "Everything on this phone is confirmed by the cloud.",
};
