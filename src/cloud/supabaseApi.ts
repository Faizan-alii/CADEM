import type { SupabaseClient } from "@supabase/supabase-js";

import {
  CloudApiError,
  type AuditPage,
  type CloudApi,
  type CloudCounts,
  type PullPage,
  type PushResult,
} from "./types";

// The real CloudApi: calls the Supabase functions defined in supabase/migrations. Every call is made as the signed-in
// person, so the database's row security and membership checks decide what is allowed.

type RpcError = { message?: string; code?: string; status?: number } | null;

// Turns whatever came back into one of the few kinds the app reacts to. The message is fixed text: the server's own
// message (which could echo data) is never shown or stored.
export function mapRpcError(error: NonNullable<RpcError>): CloudApiError {
  const status = error.status ?? 0;
  const code = error.code ?? "";
  const text = (error.message ?? "").toLowerCase();
  if (status === 401 || code === "28000" || code === "PGRST301" || code === "PGRST303" || text.includes("jwt")) {
    return new CloudApiError("auth", "Your cloud session ended. Sign in again.");
  }
  if (code === "42501" || status === 403) return new CloudApiError("forbidden", "This account is not allowed to use that cloud workspace.");
  if (status === 429) return new CloudApiError("rate-limit", "The cloud is busy. It will be tried again shortly.");
  if (status >= 500) return new CloudApiError("server", "The cloud service had a problem. It will be tried again.");
  if (code.startsWith("22") || code.startsWith("23") || status === 400) return new CloudApiError("invalid", "The cloud refused the request. This version of CADEM may need an update.");
  if (status === 0 && (text.includes("network") || text.includes("fetch") || text.includes("timeout") || text.includes("abort") || code === "")) {
    return new CloudApiError("network", "No connection to the cloud.");
  }
  // The cloud functions are missing (migrations not applied) or the API has not noticed them yet.
  if (code === "PGRST202" || code === "42883" || status === 404) {
    const shown = /^[A-Za-z0-9_]{1,12}$/.test(code) ? code : "none";
    return new CloudApiError("server", `The cloud functions were not reachable (code ${shown}, status ${status}). Check that the 3 SQL files are applied and the project's Data API exposes the public schema.`);
  }
  // Only the short error code and status are added (never the server's text), so a problem can be told apart.
  const safeCode = /^[A-Za-z0-9_]{1,12}$/.test(code) ? code : "none";
  return new CloudApiError("server", `The cloud request failed (code ${safeCode}, status ${status}).`);
}

export function createSupabaseApi(supabase: SupabaseClient): CloudApi {
  async function call<T>(name: string, args: Record<string, unknown>): Promise<T> {
    let result: { data: unknown; error: RpcError; status?: number };
    try {
      result = (await supabase.rpc(name, args)) as typeof result;
    } catch {
      throw new CloudApiError("network", "No connection to the cloud.");
    }
    if (result.error) throw mapRpcError({ ...result.error, status: result.error.status ?? result.status ?? 0 });
    return result.data as T;
  }

  return {
    ensureWorkspace: () => call<string>("cadem_ensure_workspace", {}),
    summary: (workspaceId) => call<CloudCounts>("cadem_workspace_summary", { p_workspace: workspaceId }),
    push: (workspaceId, deviceId, changes) => call<PushResult[]>("cadem_push_changes", { p_workspace: workspaceId, p_device: deviceId, p_changes: changes }),
    pull: (workspaceId, after, limit) => call<PullPage>("cadem_pull_changes", { p_workspace: workspaceId, p_after: after, p_limit: limit }),
    pushAudit: (workspaceId, deviceId, events) => call("cadem_push_audit", { p_workspace: workspaceId, p_device: deviceId, p_events: events }),
    pullAudit: (workspaceId, after, limit) => call<AuditPage>("cadem_pull_audit", { p_workspace: workspaceId, p_after: after, p_limit: limit }),
  };
}
