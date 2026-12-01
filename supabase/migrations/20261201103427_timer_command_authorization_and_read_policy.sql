set local lock_timeout='5s';

-- Authenticate and authorize once on the data path. The portal can dispatch
-- timer requests without fetching workspace navigation and membership first.
alter function public.change_live_timer(uuid,text,uuid,uuid,text,text,uuid) set schema private;

create or replace function private.change_live_timer(wid uuid,command text,expected uuid,tid uuid,entry_note text,kind text,account uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=(select auth.uid()); entry public.time_entries;
begin
  if not private.current_account_is_approved() or not private.can_edit_workspace_feature(wid,'time')
    or coalesce(private.workspace_role(wid),'viewer')='viewer' then raise insufficient_privilege; end if;
  if command is null or command not in ('start','pause','resume','stop') then raise check_violation; end if;

  perform pg_advisory_xact_lock(hashtextextended(actor::text,5));
  if not private.current_account_is_approved() or not private.can_edit_workspace_feature(wid,'time')
    or coalesce(private.workspace_role(wid),'viewer')='viewer' then raise insufficient_privilege; end if;

  if command='start' then
    perform public.start_account_time_entry(wid,tid,entry_note,kind,account);
    select * into strict entry from public.time_entries where workspace_id=wid and user_id=actor and state='running';
  else
    select * into entry from public.time_entries where id=expected and workspace_id=wid and user_id=actor;
    if not found or entry.state='stopped' or
      (command='pause' and entry.state<>'running') or (command='resume' and entry.state<>'paused') then
      raise sqlstate 'PT409' using message='The active timer changed';
    end if;
    if not private.consume_budget(actor,wid,'mutation') then raise sqlstate 'PT429'; end if;
    perform public.timer_command(wid,command,null,'');
    if command='stop' then return null; end if;
    select * into strict entry from public.time_entries where id=expected and workspace_id=wid and user_id=actor;
  end if;
  return jsonb_build_object('id',entry.id,'task_id',entry.task_id,'note',entry.note,'state',entry.state,
    'elapsed_seconds',entry.elapsed_seconds,'resumed_at',entry.resumed_at);
end $$;

create function public.change_live_timer(wid uuid,command text,expected uuid,tid uuid,entry_note text,kind text,account uuid)
returns jsonb language sql security invoker set search_path='' as $$
  select private.change_live_timer(wid,command,expected,tid,entry_note,kind,account)
$$;

alter function public.delete_own_time_entry(uuid,uuid) set schema private;

create or replace function private.delete_own_time_entry(wid uuid,eid uuid)
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid:=(select auth.uid());
begin
  if not private.current_account_is_approved() or not private.can_edit_workspace_feature(wid,'time')
    or coalesce(private.workspace_role(wid),'viewer')='viewer' then raise insufficient_privilege; end if;
  if not private.consume_budget(actor,wid,'mutation') then raise sqlstate 'PT429'; end if;
  delete from public.time_entries where workspace_id=wid and id=eid and user_id=actor and state='stopped'
    and review_status in ('pending','returned');
  if not found then raise insufficient_privilege; end if;
end $$;

create function public.delete_own_time_entry(wid uuid,eid uuid)
returns void language sql security invoker set search_path='' as $$
  select private.delete_own_time_entry(wid,eid)
$$;

revoke all on function private.change_live_timer(uuid,text,uuid,uuid,text,text,uuid),
  public.change_live_timer(uuid,text,uuid,uuid,text,text,uuid),private.delete_own_time_entry(uuid,uuid),
  public.delete_own_time_entry(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function private.change_live_timer(uuid,text,uuid,uuid,text,text,uuid),
  public.change_live_timer(uuid,text,uuid,uuid,text,text,uuid),private.delete_own_time_entry(uuid,uuid),
  public.delete_own_time_entry(uuid,uuid) to authenticated;

-- Keep the two existing SELECT predicates and combine their permissive OR.
do $$
declare own_entry text; department_entry text;
begin
  select qual into strict own_entry from pg_policies
  where schemaname='public' and tablename='time_entries' and policyname='read_own_time'
    and cmd='SELECT' and permissive='PERMISSIVE' and roles=array['authenticated']::name[];
  select qual into strict department_entry from pg_policies
  where schemaname='public' and tablename='time_entries' and policyname='time_department_visibility'
    and cmd='SELECT' and permissive='PERMISSIVE' and roles=array['authenticated']::name[];
  execute format('create policy read_visible_time on public.time_entries for select to authenticated using ((%s) or (%s))',
    own_entry,department_entry);
  drop policy read_own_time on public.time_entries;
  drop policy time_department_visibility on public.time_entries;
end $$;

notify pgrst,'reload schema';
