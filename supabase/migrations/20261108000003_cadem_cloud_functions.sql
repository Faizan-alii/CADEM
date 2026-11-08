-- CADEM cloud, part 3 of 3: the functions the phone calls.
--
-- All are SECURITY DEFINER with a fixed search_path, check auth.uid() and workspace membership first, and are callable
-- only by signed-in users. The phone never receives a privileged key.

-- Creates this account's workspace the first time, and returns its id. Calling it again returns the same one.
create function public.cadem_ensure_workspace() returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user uuid := auth.uid();
  v_id uuid;
begin
  if v_user is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;
  -- Two devices signing in at the same moment must not create two workspaces.
  perform pg_advisory_xact_lock(hashtextextended('cadem_ws:' || v_user::text, 0));
  select id into v_id from public.workspaces where owner_id = v_user;
  if v_id is null then
    insert into public.workspaces (name, owner_id) values ('CADEM workspace', v_user) returning id into v_id;
    insert into public.workspace_members (workspace_id, user_id, role) values (v_id, v_user, 'owner');
  end if;
  return v_id;
end;
$$;

-- Counts for the "first link" preview. Reads only.
create function public.cadem_workspace_summary(p_workspace uuid) returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if not public.cadem_is_member(p_workspace) then
    raise exception 'no access to this workspace' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'rescuers', (select count(*) from public.cloud_records where workspace_id = p_workspace and record_type = 'RESCUER'),
    'incidents', (select count(*) from public.cloud_records where workspace_id = p_workspace and record_type = 'INCIDENT'),
    'victims', (select count(*) from public.cloud_records where workspace_id = p_workspace and record_type = 'VICTIM'),
    'supplies', (select count(*) from public.cloud_records where workspace_id = p_workspace and record_type = 'SUPPLY'),
    'auditEvents', (select count(*) from public.cloud_audit_events where workspace_id = p_workspace)
  );
end;
$$;

-- Upload. p_changes is a JSON array of {type, id, baseHash, hash, data}, parents first (rescuers, incidents, victims,
-- supplies). Each change gets its own answer in the result:
--   accepted   - stored (new, or an update of the version the phone last agreed on)
--   unchanged  - the cloud already holds exactly this version (a retry is safe: nothing is written twice)
--   conflict   - the cloud's version changed since the phone's baseHash; NOTHING is overwritten and the cloud's
--                current version is returned so the phone can keep both for review
--   rejected   - invalid data or a missing parent record
-- The decision uses content hashes, never timestamps.
create function public.cadem_push_changes(p_workspace uuid, p_device text, p_changes jsonb) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user uuid := auth.uid();
  v_change jsonb;
  v_type text;
  v_id text;
  v_hash text;
  v_base text;
  v_data jsonb;
  v_current public.cloud_records%rowtype;
  v_seq bigint;
  v_parent_type text;
  v_parent_id text;
  v_results jsonb := '[]'::jsonb;
  v_result jsonb;
begin
  if not public.cadem_is_member(p_workspace) then
    raise exception 'no access to this workspace' using errcode = '42501';
  end if;
  if p_device is null or length(p_device) not between 1 and 100 then
    raise exception 'invalid device id' using errcode = '22023';
  end if;
  if p_changes is null or jsonb_typeof(p_changes) <> 'array' or jsonb_array_length(p_changes) > 200 then
    raise exception 'invalid change list' using errcode = '22023';
  end if;

  -- One upload at a time per workspace: change numbers are then handed out in the order the changes become visible,
  -- so a device that has read up to number N has read everything below N.
  perform pg_advisory_xact_lock(hashtextextended('cadem_push:' || p_workspace::text, 0));

  for v_change in select * from jsonb_array_elements(p_changes) loop
    v_type := v_change ->> 'type';
    v_id := v_change ->> 'id';
    v_hash := v_change ->> 'hash';
    v_base := v_change ->> 'baseHash';
    v_data := v_change -> 'data';
    v_result := jsonb_build_object('type', v_type, 'id', v_id);

    if v_type is null or v_type not in ('RESCUER', 'INCIDENT', 'VICTIM', 'SUPPLY')
       or v_id is null or length(v_id) not between 1 and 100
       or v_hash is null or v_hash !~ '^[0-9a-f]{64}$'
       or (v_base is not null and v_base !~ '^[0-9a-f]{64}$')
       or v_data is null or jsonb_typeof(v_data) <> 'object' or v_data ->> 'id' is distinct from v_id then
      v_results := v_results || (v_result || jsonb_build_object('status', 'rejected', 'reason', 'invalid-change'));
      continue;
    end if;

    -- The record must name its parents, and the parents must already be in this workspace.
    v_parent_type := null;
    v_parent_id := null;
    if v_type = 'INCIDENT' then
      v_parent_type := 'RESCUER'; v_parent_id := v_data ->> 'reportedBy';
      if v_parent_id is null then
        v_results := v_results || (v_result || jsonb_build_object('status', 'rejected', 'reason', 'invalid-change'));
        continue;
      end if;
    elsif v_type = 'VICTIM' then
      v_parent_type := 'RESCUER'; v_parent_id := v_data ->> 'createdBy';
      if v_parent_id is null then
        v_results := v_results || (v_result || jsonb_build_object('status', 'rejected', 'reason', 'invalid-change'));
        continue;
      end if;
    elsif v_type = 'SUPPLY' then
      v_parent_type := 'RESCUER'; v_parent_id := v_data ->> 'updatedBy';
    end if;
    if v_parent_id is not null and not exists (
      select 1 from public.cloud_records where workspace_id = p_workspace and record_type = v_parent_type and record_id = v_parent_id
    ) then
      v_results := v_results || (v_result || jsonb_build_object('status', 'rejected', 'reason', 'missing-parent'));
      continue;
    end if;
    if v_type = 'VICTIM' and v_data ->> 'incidentId' is not null and not exists (
      select 1 from public.cloud_records where workspace_id = p_workspace and record_type = 'INCIDENT' and record_id = v_data ->> 'incidentId'
    ) then
      v_results := v_results || (v_result || jsonb_build_object('status', 'rejected', 'reason', 'missing-parent'));
      continue;
    end if;

    select * into v_current from public.cloud_records
      where workspace_id = p_workspace and record_type = v_type and record_id = v_id for update;

    if not found then
      v_seq := nextval('public.cloud_change_seq');
      insert into public.cloud_records (workspace_id, record_type, record_id, data, content_hash, server_seq, last_device_id, updated_by)
      values (p_workspace, v_type, v_id, v_data, v_hash, v_seq, p_device, v_user);
      v_results := v_results || (v_result || jsonb_build_object('status', 'accepted', 'hash', v_hash, 'seq', v_seq));
    elsif v_current.content_hash = v_hash then
      v_results := v_results || (v_result || jsonb_build_object('status', 'unchanged', 'hash', v_hash, 'seq', v_current.server_seq));
    elsif v_base is not null and v_current.content_hash = v_base then
      v_seq := nextval('public.cloud_change_seq');
      update public.cloud_records
         set data = v_data, content_hash = v_hash, server_seq = v_seq, last_device_id = p_device, updated_by = v_user, updated_at = now()
       where workspace_id = p_workspace and record_type = v_type and record_id = v_id;
      v_results := v_results || (v_result || jsonb_build_object('status', 'accepted', 'hash', v_hash, 'seq', v_seq));
    else
      v_results := v_results || (v_result || jsonb_build_object(
        'status', 'conflict',
        'current', jsonb_build_object('data', v_current.data, 'hash', v_current.content_hash, 'seq', v_current.server_seq)
      ));
    end if;
  end loop;

  return v_results;
end;
$$;

-- Download. Returns up to p_limit changes with a change number above p_after, oldest first.
create function public.cadem_pull_changes(p_workspace uuid, p_after bigint, p_limit integer) returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 100), 1), 200);
  v_rows jsonb;
  v_count integer;
  v_last bigint;
begin
  if not public.cadem_is_member(p_workspace) then
    raise exception 'no access to this workspace' using errcode = '42501';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('type', record_type, 'id', record_id, 'hash', content_hash, 'seq', server_seq, 'data', data) order by server_seq), '[]'::jsonb),
         count(*), max(server_seq)
    into v_rows, v_count, v_last
    from (
      select * from public.cloud_records
       where workspace_id = p_workspace and server_seq > coalesce(p_after, 0)
       order by server_seq limit v_limit + 1
    ) page
   where true;
  -- The extra row only tells whether another page exists; it is not returned.
  if v_count > v_limit then
    select coalesce(jsonb_agg(elem), '[]'::jsonb) into v_rows from (
      select elem from jsonb_array_elements(v_rows) with ordinality as t(elem, n) where n <= v_limit order by n
    ) trimmed;
    return jsonb_build_object('records', v_rows, 'hasMore', true, 'lastSeq', (v_rows -> (v_limit - 1) ->> 'seq')::bigint);
  end if;
  return jsonb_build_object('records', v_rows, 'hasMore', false, 'lastSeq', v_last);
end;
$$;

-- Audit events: inserted once, never changed. Sending the same event again is harmless.
create function public.cadem_push_audit(p_workspace uuid, p_device text, p_events jsonb) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_event jsonb;
  v_inserted integer := 0;
  v_duplicates integer := 0;
  v_rejected integer := 0;
  v_rows integer;
begin
  if not public.cadem_is_member(p_workspace) then
    raise exception 'no access to this workspace' using errcode = '42501';
  end if;
  if p_events is null or jsonb_typeof(p_events) <> 'array' or jsonb_array_length(p_events) > 500 then
    raise exception 'invalid event list' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('cadem_push:' || p_workspace::text, 0));

  for v_event in select * from jsonb_array_elements(p_events) loop
    begin
      insert into public.cloud_audit_events (workspace_id, event_id, entity_type, entity_id, action, changes_json, actor_id, device_id, created_at_device)
      values (
        p_workspace, v_event ->> 'id', v_event ->> 'entityType', v_event ->> 'entityId', v_event ->> 'action',
        v_event ->> 'changesJson', v_event ->> 'actorId', v_event ->> 'deviceId', v_event ->> 'createdAt'
      )
      on conflict (workspace_id, event_id) do nothing;
      get diagnostics v_rows = row_count;
      if v_rows = 1 then v_inserted := v_inserted + 1; else v_duplicates := v_duplicates + 1; end if;
    exception when check_violation or not_null_violation then
      v_rejected := v_rejected + 1;
    end;
  end loop;
  return jsonb_build_object('inserted', v_inserted, 'duplicates', v_duplicates, 'rejected', v_rejected);
end;
$$;

create function public.cadem_pull_audit(p_workspace uuid, p_after bigint, p_limit integer) returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 200), 1), 500);
  v_rows jsonb;
  v_count integer;
begin
  if not public.cadem_is_member(p_workspace) then
    raise exception 'no access to this workspace' using errcode = '42501';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', event_id, 'entityType', entity_type, 'entityId', entity_id, 'action', action, 'changesJson', changes_json,
           'actorId', actor_id, 'deviceId', device_id, 'createdAt', created_at_device, 'seq', server_seq) order by server_seq), '[]'::jsonb),
         count(*)
    into v_rows, v_count
    from (
      select * from public.cloud_audit_events
       where workspace_id = p_workspace and server_seq > coalesce(p_after, 0)
       order by server_seq limit v_limit + 1
    ) page;
  if v_count > v_limit then
    select coalesce(jsonb_agg(elem), '[]'::jsonb) into v_rows from (
      select elem from jsonb_array_elements(v_rows) with ordinality as t(elem, n) where n <= v_limit order by n
    ) trimmed;
    return jsonb_build_object('events', v_rows, 'hasMore', true, 'lastSeq', (v_rows -> (v_limit - 1) ->> 'seq')::bigint);
  end if;
  return jsonb_build_object('events', v_rows, 'hasMore', false, 'lastSeq', (select max(server_seq) from public.cloud_audit_events where workspace_id = p_workspace and server_seq > coalesce(p_after, 0)));
end;
$$;

-- Only signed-in users may call these. Supabase grants new functions to everyone by default, so that is removed first.
revoke all on function public.cadem_ensure_workspace() from public, anon;
revoke all on function public.cadem_workspace_summary(uuid) from public, anon;
revoke all on function public.cadem_push_changes(uuid, text, jsonb) from public, anon;
revoke all on function public.cadem_pull_changes(uuid, bigint, integer) from public, anon;
revoke all on function public.cadem_push_audit(uuid, text, jsonb) from public, anon;
revoke all on function public.cadem_pull_audit(uuid, bigint, integer) from public, anon;
grant execute on function public.cadem_ensure_workspace() to authenticated;
grant execute on function public.cadem_workspace_summary(uuid) to authenticated;
grant execute on function public.cadem_push_changes(uuid, text, jsonb) to authenticated;
grant execute on function public.cadem_pull_changes(uuid, bigint, integer) to authenticated;
grant execute on function public.cadem_push_audit(uuid, text, jsonb) to authenticated;
grant execute on function public.cadem_pull_audit(uuid, bigint, integer) to authenticated;
