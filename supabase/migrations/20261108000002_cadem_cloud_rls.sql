-- CADEM cloud, part 2 of 3: access rules.
--
-- Rules:
--  * Row Level Security is ON for every table.
--  * A signed-in person can READ only rows of a workspace they are a member of.
--  * Nobody can write to these tables directly. All writing goes through the functions in part 3, which check the
--    caller, the workspace and the record's version first. So no policy exists for INSERT, UPDATE or DELETE, and the
--    table privileges for them are removed as well (two locks, not one).
--  * The anonymous role has no access at all.

alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table public.cloud_records enable row level security;
alter table public.cloud_audit_events enable row level security;

-- Applies even to the table owner when it is not a superuser, so a mistake in a function cannot bypass the rules by accident.
alter table public.workspaces force row level security;
alter table public.workspace_members force row level security;
alter table public.cloud_records force row level security;
alter table public.cloud_audit_events force row level security;

revoke all on public.workspaces, public.workspace_members, public.cloud_records, public.cloud_audit_events from anon, authenticated, public;
grant select on public.workspaces, public.workspace_members, public.cloud_records, public.cloud_audit_events to authenticated;

-- Membership check used by the policies and the functions. SECURITY DEFINER so it can read workspace_members without
-- depending on that table's own policy; it only ever answers for the caller (auth.uid()).
create function public.cadem_is_member(p_workspace uuid) returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select auth.uid() is not null and exists (
    select 1 from public.workspace_members m
    where m.workspace_id = p_workspace and m.user_id = auth.uid()
  );
$$;

revoke all on function public.cadem_is_member(uuid) from public, anon;
grant execute on function public.cadem_is_member(uuid) to authenticated;

create policy workspaces_select on public.workspaces
  for select to authenticated
  using (public.cadem_is_member(id));

create policy workspace_members_select on public.workspace_members
  for select to authenticated
  using (user_id = auth.uid());

create policy cloud_records_select on public.cloud_records
  for select to authenticated
  using (public.cadem_is_member(workspace_id));

create policy cloud_audit_events_select on public.cloud_audit_events
  for select to authenticated
  using (public.cadem_is_member(workspace_id));
