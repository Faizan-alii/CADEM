-- CADEM cloud, part 1 of 3: tables.
--
-- The phone's SQLite database stays the operational database. These tables are a central copy that devices exchange
-- records through. Ownership boundary: one WORKSPACE per account in V1 (enforced by a unique index), every cloud row
-- carries its workspace_id, so teams can be added later without reshaping the data.
--
-- Record ids are the phone's own UUID text, kept as they are (text, not uuid, so no id is ever rewritten).
-- Timestamps inside records stay the exact ISO text the phone made (inside `data`), because the phone's content hash is
-- computed over that text; converting them would change every hash.
--
-- There are no database foreign keys BETWEEN records (incident to rescuer, victim to incident, supply to rescuer): all
-- four kinds live in one table, and cadem_push_changes (part 3) refuses a record whose parent is not in the workspace.

create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 80),
  owner_id uuid not null references auth.users (id) on delete restrict,
  created_at timestamptz not null default now()
);

-- V1: one workspace per account.
create unique index uq_workspaces_owner on public.workspaces (owner_id);

create table public.workspace_members (
  workspace_id uuid not null references public.workspaces (id) on delete restrict,
  user_id uuid not null references auth.users (id) on delete restrict,
  role text not null default 'owner' check (role in ('owner')),
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);

create index idx_workspace_members_user on public.workspace_members (user_id);

-- One shared counter that orders every change inside a workspace. Pushes to a workspace are serialized (part 3), so
-- the order in which numbers are handed out is also the order in which changes become visible: a reader that has seen
-- number N has seen every change below N.
create sequence public.cloud_change_seq;

create table public.cloud_records (
  workspace_id uuid not null references public.workspaces (id) on delete restrict,
  record_type text not null check (record_type in ('RESCUER', 'INCIDENT', 'VICTIM', 'SUPPLY')),
  record_id text not null check (length(record_id) between 1 and 100),
  data jsonb not null check (jsonb_typeof(data) = 'object'),
  -- The phone's SHA-256 of the record's canonical text. Used only for "has this changed since you last agreed?".
  content_hash text not null check (content_hash ~ '^[0-9a-f]{64}$'),
  server_seq bigint not null default nextval('public.cloud_change_seq'),
  last_device_id text not null check (length(last_device_id) between 1 and 100),
  updated_by uuid not null references auth.users (id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (workspace_id, record_type, record_id),
  check (data ->> 'id' = record_id)
);

create index idx_cloud_records_seq on public.cloud_records (workspace_id, server_seq);

-- The audit history, append-only: an event is inserted once and never changed or removed.
create table public.cloud_audit_events (
  workspace_id uuid not null references public.workspaces (id) on delete restrict,
  event_id text not null check (length(event_id) between 1 and 100),
  entity_type text not null check (entity_type in ('VICTIM', 'INCIDENT', 'SUPPLY')),
  entity_id text not null check (length(entity_id) between 1 and 100),
  action text not null check (action in ('CREATED', 'UPDATED', 'TRIAGE_CHANGED', 'STATUS_CHANGED', 'INCIDENT_LINK_CHANGED', 'QUANTITY_CHANGED')),
  changes_json text not null check (length(changes_json) between 1 and 2000),
  actor_id text check (actor_id is null or length(actor_id) between 1 and 100),
  device_id text not null check (length(device_id) between 1 and 100),
  -- The time the phone recorded, as the phone wrote it.
  created_at_device text not null check (created_at_device ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'),
  server_seq bigint not null default nextval('public.cloud_change_seq'),
  received_at timestamptz not null default now(),
  primary key (workspace_id, event_id)
);

create index idx_cloud_audit_seq on public.cloud_audit_events (workspace_id, server_seq);

create function public.cloud_audit_events_append_only() returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  raise exception 'cloud audit events cannot be changed or removed';
end;
$$;

create trigger cloud_audit_events_no_update before update or delete on public.cloud_audit_events
for each row execute function public.cloud_audit_events_append_only();
