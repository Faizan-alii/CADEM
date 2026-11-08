import type { SyncRecordData, SyncRecordType } from "../sync/records";

// What the sync engine needs from "the cloud". The real implementation (supabaseApi.ts) calls the Supabase functions from
// supabase/migrations; the tests use the real SQL on a real PostgreSQL. The engine itself knows nothing about Supabase.

export type PushChange = {
  type: SyncRecordType;
  id: string;
  // The version this phone last agreed on with the cloud (null = never synced). The cloud accepts an update only when
  // its own version still equals this, so a change made by someone else is never overwritten.
  baseHash: string | null;
  hash: string;
  data: SyncRecordData;
};

export type PushResult = {
  type: string;
  id: string;
  status: "accepted" | "unchanged" | "conflict" | "rejected";
  reason?: string;
  hash?: string;
  seq?: number;
  current?: { data: unknown; hash: string; seq: number };
};

export type PullRecord = { type: string; id: string; hash: string; seq: number; data: unknown };
export type PullPage = { records: PullRecord[]; hasMore: boolean; lastSeq: number | null };

export type CloudAuditEvent = {
  id: string;
  entityType: string;
  entityId: string;
  action: string;
  changesJson: string;
  actorId: string | null;
  deviceId: string;
  createdAt: string;
};
export type AuditPage = { events: (CloudAuditEvent & { seq: number })[]; hasMore: boolean; lastSeq: number | null };

export type CloudCounts = { rescuers: number; incidents: number; victims: number; supplies: number; auditEvents: number };

export type CloudApi = {
  ensureWorkspace(): Promise<string>;
  summary(workspaceId: string): Promise<CloudCounts>;
  push(workspaceId: string, deviceId: string, changes: PushChange[]): Promise<PushResult[]>;
  pull(workspaceId: string, after: number, limit: number): Promise<PullPage>;
  pushAudit(workspaceId: string, deviceId: string, events: CloudAuditEvent[]): Promise<{ inserted: number; duplicates: number; rejected: number }>;
  pullAudit(workspaceId: string, after: number, limit: number): Promise<AuditPage>;
};

// Why a cloud call failed, in the few kinds the app reacts to differently.
//   network    - no connection, timeout (retry later)
//   server     - the service had a problem (retry later)
//   rate-limit - too many requests (retry later, slower)
//   auth       - not signed in / session ended (needs the person; never retried automatically)
//   forbidden  - signed in but not allowed (wrong workspace; needs the person)
//   invalid    - the cloud refused the request itself (a bug or a version mismatch; needs a developer)
export type CloudErrorKind = "network" | "server" | "rate-limit" | "auth" | "forbidden" | "invalid";

export class CloudApiError extends Error {
  readonly kind: CloudErrorKind;
  constructor(kind: CloudErrorKind, message: string) {
    super(message);
    this.name = "CloudApiError";
    this.kind = kind;
  }
}

export const RETRYABLE: readonly CloudErrorKind[] = ["network", "server", "rate-limit"];
