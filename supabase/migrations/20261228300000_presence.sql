set local lock_timeout='4s';

-- Who is active in the portal at this moment. Off until the Owner of a workspace turns it on.
create table private.presence_workspaces(
  workspace_id uuid primary key references public.workspaces on delete cascade,
  enabled_at timestamptz not null default now()
);
-- One row per person, overwritten by each beat. Turning the switch off deletes the rows. Nothing about earlier days is kept.
create table private.presence(
  workspace_id uuid not null references private.presence_workspaces on delete cascade, user_id uuid not null,
  online_at timestamptz not null, seen_at timestamptz not null, active_at timestamptz not null,
  chosen text check(chosen in ('busy','meeting')), chosen_until timestamptz,
  primary key(workspace_id,user_id), check((chosen is null)=(chosen_until is null)),
  foreign key(workspace_id,user_id) references public.workspace_members on delete cascade
);
alter table private.presence_workspaces enable row level security;
alter table private.presence enable row level security;
revoke all on private.presence_workspaces,private.presence from public,anon,authenticated,service_role;

create function private.presence_is_on(wid uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select 1 from private.presence_workspaces p where p.workspace_id=wid)
$$;

-- Everyone in the workspace sees the status. Who is missing is offline.
-- Since when somebody is online: Owner, Admin and Super Admin for everyone, managers and team leads for their own reports.
create function private.workspace_presence(wid uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  with me as (
    select (select auth.uid()) as id,private.is_platform_admin() as platform,
      (select m.role from public.workspace_members m where m.workspace_id=wid and m.user_id=(select auth.uid())) as role
  ), meeting as (
    -- A meeting that nobody closed ends with its own end time, and never lasts longer than a day here.
    select distinct (t.appointment->>'organizer')::uuid as id from private.crm_tasks t
    where t.workspace_id=wid and t.kind='meeting' and t.state='scheduled' and t.ends>statement_timestamp()
      and t.due<=statement_timestamp() and t.due>statement_timestamp()-interval '1 day'
  ), people as (
    select m.user_id as id,p.online_at,coalesce(p.seen_at>=statement_timestamp()-interval '150 seconds',false) as open,
      case when c.id is not null or (p.chosen='meeting' and p.chosen_until>statement_timestamp()) then 'meeting'
        when p.seen_at is null or p.seen_at<statement_timestamp()-interval '150 seconds' then null
        when p.chosen='busy' and p.chosen_until>statement_timestamp() then 'busy'
        when p.active_at<statement_timestamp()-interval '5 minutes' then 'away'
        else 'active' end as status
    from public.workspace_members m
    left join private.presence p on p.workspace_id=wid and p.user_id=m.user_id
    left join meeting c on c.id=m.user_id
    where m.workspace_id=wid
  )
  select jsonb_build_object(
    'people',(select coalesce(jsonb_object_agg(id,status),'{}') from people where status is not null),
    'since',(select coalesce(jsonb_object_agg(p.id,p.online_at),'{}') from people p cross join me where p.open and (
      p.id=me.id or me.platform or me.role in ('owner','admin')
      or (me.role in ('md','head','manager','lead') and p.id in (select r.id from private.reporting_descendants(wid,me.id) r)))),
    'mine',(select jsonb_build_object('chosen',case when p.chosen_until>statement_timestamp() then p.chosen end,'until',p.chosen_until)
      from private.presence p join me on me.id=p.user_id where p.workspace_id=wid)
  )
  where private.presence_is_on(wid) and private.workspace_role(wid) is not null
    and private.oauth_client() is null and private.current_account_is_approved()
$$;

-- The browser sends the seconds since the last input and never a time, so a wrong computer clock does not matter.
-- Several tabs and devices share one row. A gap up to 150 seconds is still the same visit.
create function private.presence_beat(wid uuid,idle integer) returns jsonb
language plpgsql security definer set search_path='' as $$
declare at timestamptz:=clock_timestamp();
begin
  if (select auth.uid()) is null or private.oauth_client() is not null or not private.current_account_is_approved() then
    raise insufficient_privilege;
  end if;
  if idle is null or idle not between 0 and 86400 then raise check_violation; end if;
  -- A Super Admin who only visits the workspace is not a member and leaves no trace here.
  insert into private.presence as p(workspace_id,user_id,online_at,seen_at,active_at)
    select wid,m.user_id,at,at,at-idle*interval '1 second' from public.workspace_members m
    where m.workspace_id=wid and m.user_id=(select auth.uid()) and private.presence_is_on(wid)
  on conflict(workspace_id,user_id) do update set
    online_at=case when p.seen_at<at-interval '150 seconds' then at else p.online_at end,
    seen_at=greatest(p.seen_at,at),active_at=greatest(p.active_at,excluded.active_at);
  return private.workspace_presence(wid);
end $$;

-- Busy or in a meeting, always for one hour. Null goes back to automatic.
create function private.choose_presence(wid uuid,choice text) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  if private.oauth_client() is not null or not private.current_account_is_approved() then raise insufficient_privilege; end if;
  update private.presence set chosen=choice,chosen_until=case when choice is not null then statement_timestamp()+interval '1 hour' end
    where workspace_id=wid and user_id=(select auth.uid());
  if not found then raise insufficient_privilege; end if;
  return private.workspace_presence(wid);
end $$;

create function private.set_workspace_presence(wid uuid,turned_on boolean) returns void
language plpgsql security definer set search_path='' as $$
begin
  if private.workspace_role(wid) is distinct from 'owner' or private.oauth_client() is not null
    or not private.current_account_is_approved() then raise insufficient_privilege; end if;
  if turned_on then insert into private.presence_workspaces(workspace_id) values(wid) on conflict do nothing;
  else delete from private.presence_workspaces where workspace_id=wid; end if;
end $$;

create function private.prune_presence() returns void language sql security definer set search_path='' as $$
  delete from private.presence where seen_at<statement_timestamp()-interval '1 day'
$$;

create function public.presence_beat(wid uuid,idle integer) returns jsonb
language sql security invoker set search_path='' as $$ select private.presence_beat(wid,idle) $$;
create function public.choose_presence(wid uuid,choice text) returns jsonb
language sql security invoker set search_path='' as $$ select private.choose_presence(wid,choice) $$;
create function public.set_workspace_presence(wid uuid,turned_on boolean) returns void
language sql security invoker set search_path='' as $$ select private.set_workspace_presence(wid,turned_on) $$;

revoke all on function private.presence_is_on(uuid),private.workspace_presence(uuid),private.prune_presence(),
  private.presence_beat(uuid,integer),public.presence_beat(uuid,integer),private.choose_presence(uuid,text),public.choose_presence(uuid,text),
  private.set_workspace_presence(uuid,boolean),public.set_workspace_presence(uuid,boolean)
  from public,anon,authenticated,service_role;
grant execute on function private.presence_is_on(uuid),
  private.presence_beat(uuid,integer),public.presence_beat(uuid,integer),private.choose_presence(uuid,text),public.choose_presence(uuid,text),
  private.set_workspace_presence(uuid,boolean),public.set_workspace_presence(uuid,boolean)
  to authenticated;

-- The menu already reads this for every page, so a workspace that is off sends no request for presence.
create or replace function public.portal_shell_context(wid uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
  select jsonb_build_object(
    'workspaces',(select jsonb_agg(menu order by menu.name,menu.id) from
      (select id,name from public.workspaces order by name,id limit 101) menu),
    'custom_role',case when not public.is_platform_admin() then
      (select r.name from public.workspace_member_custom_roles(wid,array[auth.uid()]) r limit 1) end,
    'demo',public.my_demo_workspace() is not distinct from wid,
    'can_delete',public.can_delete_workspace(wid),
    'can_create',public.can_administer_accounts() is true,
    'presence',private.presence_is_on(wid)
  ) from public.workspaces w where w.id=wid and (select auth.uid()) is not null
$$;

do $schedule$
begin
  if exists(select 1 from pg_extension where extname='pg_cron') then
    perform cron.schedule('portal-presence-cleanup','17 * * * *','select private.prune_presence()');
  end if;
end $schedule$;

notify pgrst,'reload schema';
