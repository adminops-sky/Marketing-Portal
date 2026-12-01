set local lock_timeout = '5s';

create table private.workspace_builtin_permissions (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  role_code text not null check (role_code in ('admin','md','head','manager','lead','member','analyst','viewer')),
  section_access jsonb not null default '{}' check (jsonb_typeof(section_access)='object'),
  read_only boolean not null default false,
  primary key(workspace_id,role_code)
);
alter table private.workspace_builtin_permissions enable row level security;
revoke all on private.workspace_builtin_permissions from public,anon,authenticated,service_role;

create or replace function private.workspace_feature_for(wid uuid,actor uuid,feature_name text)
returns boolean language sql stable security definer set search_path='' as $$
  select case
    when not coalesce(feature_name=any(private.workspace_feature_names()),false) then false
    when private.is_platform_admin_actor(actor) and exists(select 1 from public.workspaces w where w.id=wid) then true
    else coalesce((
      select case
        when m.role='owner' then true
        when r.id is not null then feature_name=any(r.features)
        when feature_name='staff' and m.role<>'admin' then false
        else coalesce((b.section_access->>feature_name)::boolean,(o.settings->>feature_name)::boolean,case
          when feature_name='listening' then m.role='admin'
            or (m.department_code='DG' and m.role in ('head','manager','lead','analyst'))
          when feature_name in ('portfolio','reports') then m.role in ('admin','md')
            or (m.department_code='DG' and m.role in ('head','manager','lead','analyst'))
          else true
        end)
      end
      from public.workspace_members m
      left join private.workspace_custom_roles r on r.workspace_id=m.workspace_id and r.id=m.custom_role_id
      left join private.workspace_feature_overrides o on o.workspace_id=m.workspace_id and o.user_id=m.user_id
      left join private.workspace_builtin_permissions b on b.workspace_id=m.workspace_id and b.role_code=m.role
      where m.workspace_id=wid and m.user_id=actor
    ),false)
  end
$$;

create function private.effective_workspace_access(wid uuid,actor uuid)
returns text language sql stable security definer set search_path='' as $$
  select case when private.is_platform_admin_actor(actor) then 'full'
    else (select case when b.read_only then 'view' else m.access_level end
      from public.workspace_members m
      left join private.workspace_builtin_permissions b on b.workspace_id=m.workspace_id and b.role_code=m.role and m.custom_role_id is null
      where m.workspace_id=wid and m.user_id=actor) end
$$;

create or replace function private.workspace_feature_write_for(wid uuid,actor uuid,feature_name text)
returns boolean language sql stable security definer set search_path='' as $$
  select private.workspace_feature_for(wid,actor,feature_name) and coalesce(private.effective_workspace_access(wid,actor)<>'view',false)
$$;

create or replace function private.can_manage_workspace_feature(wid uuid,feature_name text)
returns boolean language sql stable security definer set search_path='' as $$
  select private.can_edit_workspace_feature(wid,feature_name)
    and coalesce(private.effective_workspace_access(wid,(select auth.uid()))='full',false)
$$;

create function private.read_workspace_builtin_permissions(wid uuid,builtin_role text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not private.is_platform_admin() then raise insufficient_privilege; end if;
  return coalesce((select jsonb_build_object('sections',p.section_access,'readOnly',p.read_only)
    from private.workspace_builtin_permissions p where p.workspace_id=wid and p.role_code=builtin_role),
    '{"sections":{},"readOnly":false}'::jsonb);
end $$;

create function private.save_workspace_builtin_permissions(wid uuid,builtin_role text,sections jsonb,restrict_writes boolean)
returns void language plpgsql security definer set search_path='' as $$
declare member_ids uuid[];
begin
  if not private.is_platform_admin() or builtin_role is null or builtin_role='owner' then raise insufficient_privilege; end if;
  if restrict_writes is null or jsonb_typeof(sections) is distinct from 'object' or not exists(
    select 1 from private.workspace_builtin_role_names() b where b.role_code=builtin_role
  ) then raise check_violation; end if;
  if exists(select 1 from jsonb_each(sections) e where not e.key=any(private.workspace_feature_names())
    or jsonb_typeof(e.value)<>'boolean' or (e.key='staff' and e.value='true'::jsonb and builtin_role<>'admin')) then
    raise check_violation;
  end if;
  perform private.authorize_workspace_custom_role_change(wid);
  if restrict_writes or sections->'time'='false'::jsonb then
    select array_agg(m.user_id order by m.user_id) into member_ids from public.workspace_members m
      where m.workspace_id=wid and m.role=builtin_role and m.custom_role_id is null
        and not private.is_platform_admin_actor(m.user_id);
    perform pg_advisory_xact_lock(hashtextextended(member_id::text,5)) from unnest(member_ids) member_id order by member_id;
    perform private.stop_custom_role_timers(wid,member_ids);
  end if;
  insert into private.workspace_builtin_permissions as p(workspace_id,role_code,section_access,read_only)
    values(wid,builtin_role,sections,restrict_writes)
  on conflict(workspace_id,role_code) do update set section_access=excluded.section_access,read_only=excluded.read_only;
end $$;

create function public.read_workspace_builtin_permissions(wid uuid,builtin_role text)
returns jsonb language sql stable security invoker set search_path='' as $$
  select private.read_workspace_builtin_permissions(wid,builtin_role)
$$;
create function public.save_workspace_builtin_permissions(wid uuid,builtin_role text,sections jsonb,restrict_writes boolean)
returns void language sql security invoker set search_path='' as $$
  select private.save_workspace_builtin_permissions(wid,builtin_role,sections,restrict_writes)
$$;

create function private.current_workspace_access(wid uuid)
returns text language sql stable security definer set search_path='' as $$
  select private.effective_workspace_access(wid,(select auth.uid()))
$$;

drop function public.workspace_feature_access(uuid);
create function public.workspace_feature_access(wid uuid)
returns table(feature text,allowed boolean,access_level text)
language sql stable security invoker set search_path='' as $$
  select f.feature,f.allowed,private.current_workspace_access(wid)
  from private.workspace_feature_access(wid) f
$$;

-- Reuse effective access for legacy RLS-protected writes and allow users with
-- editor access to delete their own unapproved, stopped entries.
do $$
declare definition text; updated text;
begin
  definition:=pg_get_functiondef('private.enforce_workspace_access_level()'::regprocedure);
  updated:=regexp_replace(definition,'select m.access_level into actor_level from public.workspace_members m[[:space:]]+where m.workspace_id=wid and m.user_id=actor;',
    $access$actor_level:=private.effective_workspace_access(wid,actor);
    if tg_table_name='time_entries' and tg_op='DELETE' and actor_level='editor' then
      if old.user_id=actor and old.state='stopped' and old.review_status in ('pending','returned')
        and private.can_edit_workspace_feature(wid,'time') then return old; end if;
    end if;$access$);
  if updated=definition then raise exception 'Expected workspace access trigger'; end if;
  execute updated;
end $$;

create or replace function public.delete_own_time_entry(wid uuid,eid uuid)
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid:=(select auth.uid());
begin
  if not private.can_edit_workspace_feature(wid,'time')
    or coalesce(private.workspace_role(wid),'viewer')='viewer' then raise insufficient_privilege; end if;
  if not private.consume_budget(actor,wid,'mutation') then raise sqlstate 'PT429'; end if;
  delete from public.time_entries where workspace_id=wid and id=eid and user_id=actor and state='stopped'
    and review_status in ('pending','returned');
  if not found then raise insufficient_privilege; end if;
end $$;

-- All timer start entry points share this command. Existing running timers
-- can still be stopped after deployment.
do $$
declare definition text; updated text;
begin
  definition:=pg_get_functiondef('private.timer_command(uuid,text,uuid,text)'::regprocedure);
  updated:=replace(definition,$old$if command='start' then
    insert into public.time_entries$old$,$new$if command='start' then
    if not private.can_edit_workspace_feature(wid,'time') or not private.can_use_workspace_feature(wid,'tasks')
      then raise insufficient_privilege; end if;
    if tid is null then raise sqlstate 'PT422' using message='Select a task before starting the timer'; end if;
    perform 1 from public.tasks t where t.workspace_id=wid and t.id=tid and t.status<>'cancelled'
      and (private.is_platform_admin() or private.can_see_task(wid,t.assignee,t.created_by)) for share;
    if not found then raise foreign_key_violation using message='Select a visible task from this workspace'; end if;
    insert into public.time_entries$new$);
  if updated=definition then raise exception 'Expected shared timer start command'; end if;
  execute updated;
end $$;

revoke all on function private.effective_workspace_access(uuid,uuid),private.current_workspace_access(uuid),
  private.read_workspace_builtin_permissions(uuid,text),private.save_workspace_builtin_permissions(uuid,text,jsonb,boolean),
  public.read_workspace_builtin_permissions(uuid,text),public.save_workspace_builtin_permissions(uuid,text,jsonb,boolean),
  public.workspace_feature_access(uuid) from public,anon,authenticated,service_role;
grant execute on function private.current_workspace_access(uuid),
  private.read_workspace_builtin_permissions(uuid,text),private.save_workspace_builtin_permissions(uuid,text,jsonb,boolean),
  public.read_workspace_builtin_permissions(uuid,text),public.save_workspace_builtin_permissions(uuid,text,jsonb,boolean),
  public.workspace_feature_access(uuid) to authenticated;

notify pgrst,'reload schema';
