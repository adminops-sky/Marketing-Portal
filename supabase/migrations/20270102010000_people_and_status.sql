set local lock_timeout='4s';

-- 1. The name of an invitation becomes the name of the account.
-- Accepting an invitation wrote it only on the membership, so the person's own menu and every platform page showed the email address.
-- An email address is never taken as a name: older forms filled it in where a name was missing.
-- An account whose name is only its email address, or the part before the @, counts as an account without a name.
create function private.name_invited_account() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  update auth.users u set raw_user_meta_data=coalesce(u.raw_user_meta_data,'{}'::jsonb)||jsonb_build_object('display_name',btrim(new.display_name))
    where lower(u.email)=lower(new.email) and lower(coalesce(btrim(u.raw_user_meta_data->>'display_name'),'')) in ('',lower(u.email),lower(split_part(u.email,'@',1)));
  return null;
end $$;
revoke all on function private.name_invited_account() from public,anon,authenticated,service_role;
create trigger name_invited_account after update of consumed_at on private.workspace_invites
for each row when (old.consumed_at is null and new.consumed_at is not null and btrim(new.display_name)<>'' and new.display_name not like '%@%')
execute function private.name_invited_account();

-- The same for everyone who joined before today. A name somebody chose stays.
update auth.users u set raw_user_meta_data=coalesce(u.raw_user_meta_data,'{}'::jsonb)||jsonb_build_object('display_name',m.display_name)
from (select distinct on (user_id) user_id,btrim(display_name) as display_name from public.workspace_members
  where btrim(display_name)<>'' and display_name not like '%@%' order by user_id,joined_at desc,workspace_id) m
where u.id=m.user_id and lower(coalesce(btrim(u.raw_user_meta_data->>'display_name'),'')) in ('',lower(u.email),lower(split_part(u.email,'@',1)));

-- 2. A Super Admin can delete an account that is in no workspace. Before, only accounts of Super Admins and of a chosen workspace.
-- Accounts that wait for approval stay with the approval list. Only the check marked "new" changed.
create or replace function private.delete_platform_user(wid uuid,member uuid,confirmation text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); account auth.users%rowtype; member_workspace uuid;
begin
  perform private.platform_user_scope(wid,true);
  if member is null or member=actor then raise insufficient_privilege; end if;
  if not private.is_platform_admin() then
    if wid is null then raise insufficient_privilege; end if;
    return private.delete_staff_account(wid,member,confirmation);
  end if;
  perform pg_advisory_xact_lock(hashtextextended('platform-account-management',0));
  perform private.platform_user_scope(wid,true);
  select * into account from auth.users u where u.id=member for update;
  if not found then raise insufficient_privilege; end if;
  if (wid is null and not exists(select 1 from private.platform_administrators a where a.user_id=member)
      -- new: without a workspace and approved is enough
      and (exists(select 1 from public.workspace_members m where m.user_id=member) or not private.account_is_approved(member)))
    or (wid is not null and not exists(select 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=member))
    then raise insufficient_privilege; end if;
  for member_workspace in select m.workspace_id from public.workspace_members m where m.user_id=member order by m.workspace_id loop
    perform pg_advisory_xact_lock(hashtextextended(member_workspace::text,38));
  end loop;
  perform 1 from public.workspace_members m where m.user_id=member order by m.workspace_id for update;
  perform 1 from public.organization_members m where m.user_id=member order by m.organization_id for update;
  if private.platform_account_deletable(member) is not true then
    raise sqlstate 'PT409' using message='Keep an approved Super Admin and transfer sole ownership before deletion';
  end if;
  if confirmation is null or account.email is null or lower(trim(confirmation))<>lower(account.email)
    then raise check_violation using message='Account email does not match'; end if;
  if not private.consume_budget(actor,coalesce(wid,'00000000-0000-0000-0000-000000000000'::uuid),'mutation')
    then raise sqlstate 'PT429'; end if;
  insert into private.member_lifecycle_transactions values(txid_current(),actor);
  perform public.delete_own_account(member,confirmation);
  delete from private.member_lifecycle_transactions where transaction_id=txid_current();
  return jsonb_build_object('avatar_revision',account.raw_user_meta_data->>'avatar_revision',
    'avatar_cleanup_revision',account.raw_user_meta_data->>'avatar_cleanup_revision');
end $$;

-- Two things stopped a deletion for no reason. A task keeps its history without the person who created it, as the task itself already does.
alter table private.management_task_history alter column creator drop not null;
-- And the last owner of an organization whose workspaces are all gone has nothing to hand over. New: the line with public.workspaces.
create or replace function private.platform_account_deletable(member uuid) returns boolean
language sql stable set search_path='' as $$
  select private.is_platform_admin() and member is not null and member<>auth.uid()
    and exists(select 1 from auth.users u where u.id=member)
    and (not exists(select 1 from private.platform_administrators a where a.user_id=member)
      or exists(select 1 from private.platform_administrators a
        where a.user_id<>member and private.account_is_approved(a.user_id)))
    and not exists(select 1 from public.workspace_members m
      where m.user_id=member and m.role='owner' and not exists(
        select 1 from public.workspace_members other where other.workspace_id=m.workspace_id
          and other.role='owner' and other.user_id<>member and private.account_is_approved(other.user_id)))
    and not exists(select 1 from public.organization_members m
      where m.user_id=member and m.role='owner'
        and exists(select 1 from public.workspaces w where w.organization_id=m.organization_id)
        and not exists(select 1 from public.organization_members other
          where other.organization_id=m.organization_id and other.role='owner'
            and other.user_id<>member and private.account_is_approved(other.user_id))
        and not exists(select 1 from public.workspaces w join public.workspace_members other on other.workspace_id=w.id
          where w.organization_id=m.organization_id and other.role='owner'
            and other.user_id<>member and private.account_is_approved(other.user_id)))
$$;

-- 3. The status is there in every workspace, without a switch, and everyone chooses their own:
-- Online (away by itself after five minutes without input), Busy, In a meeting for one hour, or Offline.
alter table private.presence drop constraint presence_workspace_id_fkey,
  drop constraint presence_check, drop constraint presence_chosen_check,
  add constraint presence_chosen_check check(chosen in ('busy','meeting','offline'));

-- Whoever chose Offline is offline for everyone, also for the Owner and during a meeting. A status without an end stays until it is changed.
create or replace function private.workspace_presence(wid uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  with me as (
    select (select auth.uid()) as id,private.is_platform_admin() as platform,
      (select m.role from public.workspace_members m where m.workspace_id=wid and m.user_id=(select auth.uid())) as role
  ), meeting as (
    -- A meeting that nobody closed ends with its own end time, and never lasts longer than a day here.
    select distinct (t.appointment->>'organizer')::uuid as id from private.crm_tasks t
    where t.workspace_id=wid and t.kind='meeting' and t.state='scheduled' and t.ends>statement_timestamp()
      and t.due<=statement_timestamp() and t.due>statement_timestamp()-interval '1 day'
  ), kept as (
    select p.user_id,p.online_at,p.active_at,p.chosen_until,p.seen_at>=statement_timestamp()-interval '150 seconds' as open,
      case when p.chosen_until is null or p.chosen_until>statement_timestamp() then p.chosen end as choice
    from private.presence p where p.workspace_id=wid
  ), people as (
    select m.user_id as id,p.online_at,p.open,
      case when p.choice='offline' then null
        when c.id is not null or p.choice='meeting' then 'meeting'
        when p.open is not true then null
        when p.choice='busy' then 'busy'
        when p.active_at<statement_timestamp()-interval '5 minutes' then 'away'
        else 'active' end as status
    from public.workspace_members m
    left join kept p on p.user_id=m.user_id
    left join meeting c on c.id=m.user_id
    where m.workspace_id=wid
  )
  select jsonb_build_object(
    'people',(select coalesce(jsonb_object_agg(id,status),'{}') from people where status is not null),
    'since',(select coalesce(jsonb_object_agg(p.id,p.online_at),'{}') from people p cross join me where p.open and p.status is not null and (
      p.id=me.id or me.platform or me.role in ('owner','admin')
      or (me.role in ('md','head','manager','lead') and p.id in (select r.id from private.reporting_descendants(wid,me.id) r)))),
    'mine',(select jsonb_build_object('chosen',p.choice,'until',case when p.choice is not null then p.chosen_until end)
      from kept p join me on me.id=p.user_id)
  )
  where private.workspace_role(wid) is not null
    and private.oauth_client() is null and private.current_account_is_approved()
$$;

-- While somebody is offline by choice, their times are not recorded.
create or replace function private.presence_beat(wid uuid,idle integer) returns jsonb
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
    where m.workspace_id=wid and m.user_id=(select auth.uid())
  on conflict(workspace_id,user_id) do update set
    online_at=case when p.seen_at<at-interval '150 seconds' then at else p.online_at end,
    seen_at=greatest(p.seen_at,at),active_at=greatest(p.active_at,excluded.active_at)
    where p.chosen is distinct from 'offline';
  return private.workspace_presence(wid);
end $$;

-- Null is Online. A meeting ends after an hour, Busy and Offline stay until the person changes them. Choosing is also a sign of life.
create or replace function private.choose_presence(wid uuid,choice text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare at timestamptz:=clock_timestamp();
begin
  if private.oauth_client() is not null or not private.current_account_is_approved() then raise insufficient_privilege; end if;
  update private.presence p set chosen=choice,chosen_until=case when choice='meeting' then at+interval '1 hour' end,
    online_at=case when p.chosen='offline' or p.seen_at<at-interval '150 seconds' then at else p.online_at end,seen_at=at,active_at=at
    where p.workspace_id=wid and p.user_id=(select auth.uid());
  if not found then raise insufficient_privilege; end if;
  return private.workspace_presence(wid);
end $$;

-- Somebody who chose Busy or Offline must not come back as online because a day has passed.
create or replace function private.prune_presence() returns void language sql security definer set search_path='' as $$
  delete from private.presence where seen_at<statement_timestamp()-interval '1 day' and (chosen is null or chosen='meeting')
$$;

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
    'presence',true
  ) from public.workspaces w where w.id=wid and (select auth.uid()) is not null
$$;

drop function public.set_workspace_presence(uuid,boolean);
drop function private.set_workspace_presence(uuid,boolean);
drop function private.presence_is_on(uuid);
drop table private.presence_workspaces;

notify pgrst,'reload schema';
