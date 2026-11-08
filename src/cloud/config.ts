import { fromBase64 } from "../backup/format";

// Reads the project address and the PUBLISHABLE key from the app's environment and refuses anything unsafe.
//
// A publishable (anon) key is meant to be inside an app: it only opens what the database's row security allows. A SECRET /
// service-role key bypasses row security, so if one is ever put in .env by mistake the app refuses to start the cloud
// rather than ship it inside the APK.

export type CloudConfig = { url: string; key: string };
export type ConfigProblem = "missing" | "invalid-url" | "secret-key" | "invalid-key";
export type ConfigResult = { ok: true; config: CloudConfig } | { ok: false; reason: ConfigProblem };

const PLACEHOLDER = /^\s*$|your[_-]|example|placeholder|<.*>/i;

function jwtRole(token: string): string | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    const json = new TextDecoder().decode(fromBase64(padded));
    const role = (JSON.parse(json) as { role?: unknown }).role;
    return typeof role === "string" ? role : null;
  } catch {
    return null;
  }
}

export function parseCloudConfig(rawUrl: string | undefined, rawKey: string | undefined): ConfigResult {
  const url = (rawUrl ?? "").trim();
  const key = (rawKey ?? "").trim();
  if (PLACEHOLDER.test(url) || PLACEHOLDER.test(key)) return { ok: false, reason: "missing" };
  // https only, a plain host, no user name, no path: the address of the project.
  if (!/^https:\/\/[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+\/?$/i.test(url)) return { ok: false, reason: "invalid-url" };
  if (/^sb_secret_/i.test(key)) return { ok: false, reason: "secret-key" };
  if (/^sb_publishable_[A-Za-z0-9_-]{10,}$/.test(key)) return { ok: true, config: { url: url.replace(/\/$/, ""), key } };
  // Older projects hand out the "anon" key, a signed token whose role says what it can do.
  const role = jwtRole(key);
  if (role === "service_role") return { ok: false, reason: "secret-key" };
  if (role === "anon") return { ok: true, config: { url: url.replace(/\/$/, ""), key } };
  return { ok: false, reason: "invalid-key" };
}

export const CONFIG_PROBLEM_TEXT: Record<ConfigProblem, string> = {
  missing: "Cloud sync is not set up in this build. The project address and publishable key are missing.",
  "invalid-url": "The cloud project address in this build is not valid.",
  "secret-key": "A secret cloud key was found in this build and was refused. Use the publishable key only.",
  "invalid-key": "The cloud key in this build is not a valid publishable key.",
};

// Expo replaces these two names with their values when the app is built, so they must be written exactly like this.
export function getCloudConfig(): ConfigResult {
  return parseCloudConfig(process.env.EXPO_PUBLIC_SUPABASE_URL, process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY);
}
