import type { Href } from "expo-router";

import type { IncidentStatus, TriagePriority } from "../data/models";
import type { RecentKind } from "../data/dashboardRepository";

// Where each dashboard item leads. Only existing screens are used. `at` makes a list screen apply the filter again
// even when the same filter was opened before (the list screens read `priority` / `status` and `at`).

export const inventoryHref: Href = "/inventory";
export const syncHref: Href = "/sync";

export function victimsHref(at: string, priority?: TriagePriority): Href {
  return priority ? { pathname: "/victims", params: { priority, at } } : { pathname: "/victims", params: { at } };
}

export function incidentsHref(at: string, status?: IncidentStatus): Href {
  return status ? { pathname: "/incidents", params: { status, at } } : { pathname: "/incidents", params: { at } };
}

export function recentHref(kind: RecentKind, id: string): Href {
  switch (kind) {
    case "INCIDENT":
      return { pathname: "/incidents/[id]", params: { id } };
    case "VICTIM":
      return { pathname: "/victims/[id]", params: { id } };
    case "SUPPLY":
      return { pathname: "/inventory/[id]", params: { id } };
  }
}
