create function public.can_administer_accounts()
returns boolean language sql stable security definer set search_path='' as $$
  select private.current_account_is_approved() and private.oauth_client() is null and
    (private.is_platform_admin() or exists(select 1 from public.workspace_members m
      where m.user_id=auth.uid() and m.role in ('admin','md')))
$$;

create function private.can_manage_member_lifecycle(wid uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select public.can_administer_accounts() and (private.is_platform_admin() or
    exists(select 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=auth.uid()
      and m.role in ('admin','md') and private.can_manage_workspace_feature(wid,
        case when m.role='md' then 'team' else 'staff' end)))
$$;

-- Account operations are authorized by Staff or Team. Their dependent writes
-- must also work when the caller has View access to Tasks, Time, or Accounts.
-- Only these guarded functions can mark a transaction as performing cleanup.
create table private.member_lifecycle_transactions (
  transaction_id bigint primary key,
  actor_id uuid not null
);
alter table private.member_lifecycle_transactions enable row level security;
revoke all on private.member_lifecycle_transactions from public,anon,authenticated,service_role;

do $$
declare definition text; updated text;
begin
  definition:=pg_get_functiondef('private.enforce_workspace_access_level()'::regprocedure);
  updated:=replace(definition,'if actor is not null and not private.is_platform_admin() then',
    $change$if actor is not null and not private.is_platform_admin() and not exists (
      select 1 from private.member_lifecycle_transactions e
      where e.transaction_id=txid_current_if_assigned() and e.actor_id=actor
    ) then$change$);
  if updated=definition then raise exception 'Expected workspace access trigger'; end if;
  execute updated;
end $$;

create function public.delete_my_account(confirmation text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if public.can_administer_accounts() is not true then raise insufficient_privilege; end if;
  insert into private.member_lifecycle_transactions values(txid_current(),auth.uid());
  perform public.delete_own_account(auth.uid(),confirmation);
  delete from private.member_lifecycle_transactions where transaction_id=txid_current();
end $$;
revoke execute on function public.delete_own_account(uuid,text) from service_role;

create or replace function public.create_workspace_for_user(workspace_name text)
returns uuid language plpgsql security definer set search_path='' as $$
declare oid uuid; wid uuid; actor uuid := auth.uid();
begin
  if public.can_administer_accounts() is not true then raise insufficient_privilege; end if;
  insert into public.organizations(name) values (trim(workspace_name)) returning id into oid;
  insert into public.organization_members values (oid,actor,'owner');
  insert into public.workspaces(organization_id,name) values (oid,trim(workspace_name)) returning id into wid;
  insert into public.workspace_members values (wid,actor,'owner');
  return wid;
end $$;

create or replace function private.remove_workspace_staff(wid uuid,member uuid)
returns void language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=auth.uid();
  caller_role text;
  target_role text;
  organization uuid;
  removed_at timestamptz:=clock_timestamp();
begin
  if actor is null or member is null or member=actor or private.can_manage_member_lifecycle(wid) is not true then
    raise insufficient_privilege;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,38));
  perform pg_advisory_xact_lock(hashtextextended(member::text,5));
  perform 1 from public.workspace_members m where m.workspace_id=wid and m.user_id in (actor,member)
    order by m.user_id for update;
  select case when private.is_platform_admin() then 'owner' else (select m.role from public.workspace_members m
    where m.workspace_id=wid and m.user_id=actor) end into caller_role;
  select m.role into target_role from public.workspace_members m where m.workspace_id=wid and m.user_id=member;
  if private.can_manage_member_lifecycle(wid) is not true or coalesce(caller_role,'') not in ('owner','admin','md')
    or exists(select 1 from private.platform_administrators a where a.user_id=member) or target_role is null or (caller_role in ('admin','md') and target_role in ('owner','admin','md')) then
    raise insufficient_privilege;
  end if;
  if not private.consume_budget(actor,wid,'mutation') then raise sqlstate 'PT429'; end if;

  insert into private.member_lifecycle_transactions values(txid_current(),actor);
  update public.time_entries e set state='stopped',resumed_at=null,ended_at=greatest(removed_at,e.started_at),
    elapsed_seconds=e.elapsed_seconds+coalesce(greatest(0,floor(extract(epoch from removed_at-e.resumed_at)))::integer,0)
    where e.workspace_id=wid and e.user_id=member and e.state in ('running','paused');
  update public.tasks set assignee=null where workspace_id=wid and assignee=member;
  update public.sources set scheduled_by=null,next_collection_at=null where workspace_id=wid and scheduled_by=member;
  delete from private.agent_workspace_grants where workspace_id=wid and user_id=member;
  update private.workspace_invites i set expires_at=removed_at where i.workspace_id=wid and i.consumed_at is null
    and i.expires_at>removed_at and (i.invited_by=member or i.email=(select lower(u.email) from auth.users u where u.id=member));
  delete from public.workspace_members where workspace_id=wid and user_id=member;
  delete from private.member_lifecycle_transactions where transaction_id=txid_current();

  select w.organization_id into organization from public.workspaces w where w.id=wid;
  if not exists(select 1 from public.workspace_members m join public.workspaces w on w.id=m.workspace_id
    where w.organization_id=organization and m.user_id=member) then
    -- Organization ownership follows the workspace when its former owner leaves the organization.
    if caller_role='owner' and exists(select 1 from public.organization_members om
      where om.organization_id=organization and om.user_id=member and om.role='owner') then
      insert into public.organization_members(organization_id,user_id,role) values(organization,actor,'owner')
        on conflict (organization_id,user_id) do update set role='owner';
    end if;
    delete from public.organization_members where organization_id=organization and user_id=member
      and (role<>'owner' or caller_role='owner');
  end if;
end $$;

create or replace function private.delete_staff_account(wid uuid,member uuid,confirmation text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=(select auth.uid());
  account auth.users%rowtype;
  organization uuid;
  caller_role text;
  target_role text;
  platform_admin boolean;
begin
  if actor is null or member is null or actor=member or not private.current_account_is_approved()
    or private.can_manage_member_lifecycle(wid) is not true then raise insufficient_privilege; end if;

  select * into account from auth.users u where u.id=member for update;
  if not found then raise insufficient_privilege; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,38));
  perform 1 from public.workspace_members m where m.user_id=member or (m.workspace_id=wid and m.user_id=actor)
    order by m.workspace_id,m.user_id for update;
  perform 1 from public.organization_members m where m.user_id=member order by m.organization_id for update;
  select w.organization_id into organization from public.workspaces w where w.id=wid for key share;
  if not found then raise insufficient_privilege; end if;
  perform 1 from private.platform_administrators a where a.user_id=actor for share;
  platform_admin:=found and private.is_platform_admin();
  select case when private.is_platform_admin() then 'owner' else (select m.role from public.workspace_members m
    where m.workspace_id=wid and m.user_id=actor) end into caller_role;
  select m.role into target_role from public.workspace_members m where m.workspace_id=wid and m.user_id=member;
  if private.can_manage_member_lifecycle(wid) is not true or coalesce(caller_role,'') not in ('owner','admin','md')
    or target_role is null or (caller_role in ('admin','md') and target_role in ('owner','admin','md'))
    then raise insufficient_privilege; end if;

  if exists (select 1 from private.platform_administrators a where a.user_id=member)
    or exists (select 1 from public.workspace_members m where m.user_id=member and m.role='owner')
    or exists (select 1 from public.organization_members m where m.user_id=member and m.role='owner')
    then raise sqlstate 'PT409' using message='Account ownership must be transferred before deletion'; end if;

  if not platform_admin and (
    exists (select 1 from public.organization_members m where m.user_id=member and m.organization_id<>organization)
    or private.account_has_other_workspace_data(wid,member,account.email)
  ) then raise sqlstate 'PT403' using message='This account has access or records in another workspace'; end if;

  if account.email is null or confirmation is null or lower(trim(confirmation))<>lower(account.email)
    then raise check_violation using message='Account email does not match'; end if;
  if not private.consume_budget(actor,wid,'mutation') then raise sqlstate 'PT429'; end if;

  insert into private.member_lifecycle_transactions values(txid_current(),actor);
  perform public.delete_own_account(member,confirmation);
  delete from private.member_lifecycle_transactions where transaction_id=txid_current();
  return jsonb_build_object('avatar_revision',account.raw_user_meta_data->>'avatar_revision',
    'avatar_cleanup_revision',account.raw_user_meta_data->>'avatar_cleanup_revision');
end $$;

create function public.member_move_destinations(wid uuid)
returns table(id uuid,name text) language sql stable security definer set search_path='' as $$
  select w.id,w.name from public.workspaces w where w.id<>wid and private.can_manage_member_lifecycle(wid)
    and private.can_manage_member_lifecycle(w.id) order by w.name,w.id
$$;

create function public.move_workspace_member(wid uuid,member uuid,destination uuid)
returns void language plpgsql security definer set search_path='' as $$
declare target public.workspace_members; org uuid;
begin
  if wid=destination or private.can_manage_member_lifecycle(wid) is not true
    or private.can_manage_member_lifecycle(destination) is not true then raise insufficient_privilege; end if;
  perform 1 from auth.users u where u.id=member for update;
  if not found then raise insufficient_privilege; end if;
  perform pg_advisory_xact_lock(hashtextextended(least(wid,destination)::text,38));
  perform pg_advisory_xact_lock(hashtextextended(greatest(wid,destination)::text,38));
  perform 1 from public.workspace_members m where m.workspace_id in (wid,destination)
    and m.user_id in (auth.uid(),member) order by m.workspace_id,m.user_id for update;
  if private.can_manage_member_lifecycle(destination) is not true then raise insufficient_privilege; end if;
  select m.* into strict target from public.workspace_members m where m.workspace_id=wid and m.user_id=member;
  if target.role='owner' then raise insufficient_privilege; end if;
  if exists(select 1 from public.workspace_members m where m.workspace_id=destination and m.user_id=member)
    then raise sqlstate 'PT409'; end if;
  select w.organization_id into strict org from public.workspaces w where w.id=destination for key share;
  insert into public.organization_members(organization_id,user_id,role) values(org,member,'member') on conflict do nothing;
  insert into private.member_lifecycle_transactions values(txid_current(),auth.uid());
  insert into public.workspace_members(workspace_id,user_id,role,access_level,display_name,job_title)
    values(destination,member,'member','view',target.display_name,target.job_title);
  delete from private.member_lifecycle_transactions where transaction_id=txid_current();
  perform private.remove_workspace_staff(wid,member);
end $$;

revoke all on function public.can_administer_accounts(),private.can_manage_member_lifecycle(uuid),
  public.member_move_destinations(uuid),public.move_workspace_member(uuid,uuid,uuid),public.delete_my_account(text)
  from public,anon,authenticated,service_role;
grant execute on function public.can_administer_accounts(),public.member_move_destinations(uuid),
  public.move_workspace_member(uuid,uuid,uuid),public.delete_my_account(text) to authenticated;
notify pgrst,'reload schema';
