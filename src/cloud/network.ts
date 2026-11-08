import * as Network from "expo-network";

import type { NetworkInfo, NetworkKind } from "./eligibility";

// What the phone is connected to, and whether the cloud can really be reached. These are two different questions: a phone
// can be on Wi-Fi (or on another phone's hotspot) and still have no way out, so a Wi-Fi connection alone never starts a sync.

function kindOf(type: Network.NetworkStateType | undefined): NetworkKind {
  switch (type) {
    case Network.NetworkStateType.WIFI:
    case Network.NetworkStateType.ETHERNET:
      return "wifi"; // a fixed or Wi-Fi connection is treated as "not metered"
    case Network.NetworkStateType.CELLULAR:
      return "cellular";
    case Network.NetworkStateType.NONE:
      return "none";
    default:
      return "other"; // VPN, Bluetooth, unknown: not assumed to be free
  }
}

// Asks the project's health address. Any answer (even "not allowed") proves the cloud is reachable; only a failure to get
// an answer means it is not.
async function cloudReachable(projectUrl: string, key: string): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch(`${projectUrl}/auth/v1/health`, { method: "GET", headers: { apikey: key }, signal: controller.signal });
    return response.status < 500;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export async function readNetwork(projectUrl: string | null, key: string | null): Promise<NetworkInfo> {
  try {
    const state = await Network.getNetworkStateAsync();
    const kind = kindOf(state.type);
    if (kind === "none" || state.isConnected === false) return { kind: "none", internet: false };
    if (state.isInternetReachable === false) return { kind, internet: false };
    if (!projectUrl || !key) return { kind, internet: state.isInternetReachable ?? null };
    return { kind, internet: await cloudReachable(projectUrl, key) };
  } catch {
    return { kind: "other", internet: null };
  }
}

// Calls back whenever the connection changes. Returns the function that stops listening.
export function watchNetwork(onChange: () => void): () => void {
  const subscription = Network.addNetworkStateListener(() => onChange());
  return () => subscription.remove();
}
