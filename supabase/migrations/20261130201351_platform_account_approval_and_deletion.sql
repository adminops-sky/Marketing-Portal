-- Existing Auth users predate approval. Every subsequent Auth user insert
-- records a pending request before a session can reach the application.
create table private.account_approvals (
  user_id uuid primary key references auth.users(id) on delete cascade,
  requested_at timestamptz not null default statement_timestamp(),
  approved_at timestamptz,
  approved_by uuid
);
create index account_approvals_pending_idx on private.account_approvals(requested_at,user_id)
  where approved_at is null;
alter table private.account_approvals enable row level security;
revoke all on private.account_approvals from public,anon,authenticated,service_role;

create function private.record_account_approval_request()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into private.account_approvals(user_id) values(new.id);
  return new;
end $$;
revoke all on function private.record_account_approval_request() from public,anon,authenticated,service_role;
create trigger record_account_approval_request after insert on auth.users
  for each row execute function private.record_account_approval_request();

-- A trusted operator can bootstrap the first Super Admin on a fresh project
-- by granting the role to a confirmed Auth user.
create function private.approve_provisioned_platform_admin()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  update private.account_approvals a set approved_at=statement_timestamp()
    where a.user_id=new.user_id and a.approved_at is null
      and exists(select 1 from auth.users u where u.id=new.user_id and u.email_confirmed_at is not null);
  return new;
end $$;
revoke all on function private.approve_provisioned_platform_admin() from public,anon,authenticated,service_role;
create trigger approve_provisioned_platform_admin after insert on private.platform_administrators
  for each row execute function private.approve_provisioned_platform_admin();

create function private.account_is_approved(actor uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from auth.users u where u.id=actor) and not exists(
    select 1 from private.account_approvals a where a.user_id=actor and a.approved_at is null
  )
$$;

create function private.current_account_is_approved()
returns boolean language sql stable security definer set search_path='' as $$
  select private.account_is_approved((select auth.uid()))
$$;

create function private.my_account_approval()
returns text language sql stable security definer set search_path='' as $$
  select case
    when not exists(select 1 from auth.users u where u.id=(select auth.uid())) then 'missing'
    when private.current_account_is_approved() then 'approved'
    else 'pending'
  end
$$;

create function public.my_account_approval()
returns text language sql stable security invoker set search_path='' as $$
  select private.my_account_approval()
$$;

revoke all on function private.account_is_approved(uuid),private.current_account_is_approved(),
  private.my_account_approval(),public.my_account_approval() from public,anon,authenticated,service_role;
grant execute on function private.current_account_is_approved(),private.my_account_approval(),public.my_account_approval()
  to authenticated;

-- Realtime and direct table access must also honor approval. Existing
-- permissive policies still determine which approved users can access rows.
do $$
declare relation record;
begin
  for relation in select c.relname from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relrowsecurity and c.relkind in ('r','p')
  loop
    execute format('create policy require_approved_account on public.%I as restrictive to authenticated
      using ((select private.current_account_is_approved()))
      with check ((select private.current_account_is_approved()))',relation.relname);
  end loop;
end $$;

-- RPCs can run with their owner's table permissions. Check approval before any
-- Data API request, with narrow exceptions for the pending screen and for
-- verifying a recipient before they set an invited account's password.
create function public.check_account_approval_request()
returns void language plpgsql stable security invoker set search_path='' as $$
begin
  if current_user='authenticated'
    and coalesce(current_setting('request.path',true),'') not in (
      '/rpc/my_account_approval','/rpc/can_accept_workspace_invite'
    )
    and not private.current_account_is_approved()
  then
    raise insufficient_privilege using message='This account requires Super Admin approval';
  end if;
end $$;
revoke all on function public.check_account_approval_request() from public,anon,authenticated,service_role;
grant execute on function public.check_account_approval_request() to anon,authenticated,service_role;
do $$
begin
  if exists (
    select 1 from pg_catalog.pg_db_role_setting s
    join pg_catalog.pg_roles r on r.oid=s.setrole
    cross join lateral unnest(s.setconfig) as settings(setting)
    where r.rolname='authenticator'
      and (s.setdatabase=0 or s.setdatabase=(select oid from pg_catalog.pg_database where datname=current_database()))
      and settings.setting like 'pgrst.db_pre_request=%'
      and settings.setting<>'pgrst.db_pre_request=public.check_account_approval_request'
  ) then raise check_violation using message='Preserve the existing PostgREST pre-request hook when adding account approval'; end if;
end $$;
alter role authenticator set pgrst.db_pre_request='public.check_account_approval_request';
notify pgrst, 'reload config';

create or replace function private.is_platform_admin_actor(actor uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select private.oauth_client() is null and private.account_is_approved(actor) and exists (
    select 1 from private.platform_administrators a where a.user_id=actor
  )
$$;

create or replace function public.create_workspace(workspace_name text)
returns uuid language plpgsql security definer set search_path='' as $$
begin
  if not private.current_account_is_approved() or private.oauth_client() is not null then raise insufficient_privilege; end if;
  return public.create_workspace_for_user(workspace_name);
end $$;

create or replace function public.redeem_workspace_invite(invite_code text)
returns uuid language plpgsql security definer set search_path='' as $$
declare invitation private.workspace_invites; actor uuid:=auth.uid(); oid uuid;
begin
  if not private.current_account_is_approved() or invite_code is null or invite_code !~ '^[a-f0-9]{64}$'
    then raise insufficient_privilege; end if;
  select * into invitation from private.workspace_invites where digest=sha256(convert_to(invite_code,'UTF8')) for update;
  if not found or not private.workspace_invite_is_eligible(invitation) then raise insufficient_privilege; end if;
  select organization_id into oid from public.workspaces where id=invitation.workspace_id;
  insert into public.organization_members(organization_id,user_id,role) values(oid,actor,'member') on conflict do nothing;
  insert into public.workspace_members(workspace_id,user_id,role,department_code,display_name,job_title)
    values(invitation.workspace_id,actor,invitation.member_role,invitation.department_code,invitation.display_name,invitation.job_title) on conflict do nothing;
  update private.workspace_invites set consumed_at=now() where digest=invitation.digest;
  return invitation.workspace_id;
end $$;

create or replace function private.require_demo_owner_session()
returns uuid language plpgsql stable set search_path='' as $$
declare actor uuid:=(select auth.uid());
begin
  if not private.current_account_is_approved() or private.oauth_client() is not null then raise insufficient_privilege; end if;
  return actor;
end $$;

create function private.pending_account_approvals(page_offset integer)
returns table(user_id uuid,email text,requested_at timestamptz,email_confirmed boolean,total bigint)
language plpgsql stable security definer set search_path='' as $$
begin
  if not private.is_platform_admin() then raise insufficient_privilege; end if;
  if page_offset is null or page_offset<0 then raise check_violation; end if;
  return query
    select u.id,u.email::text,a.requested_at,u.email_confirmed_at is not null,count(*) over ()
    from private.account_approvals a join auth.users u on u.id=a.user_id
    where a.approved_at is null and u.email is not null
    order by (u.email_confirmed_at is not null) desc,a.requested_at,u.id
    offset page_offset limit 30;
end $$;

create function public.pending_account_approvals(page_offset integer)
returns table(user_id uuid,email text,requested_at timestamptz,email_confirmed boolean,total bigint)
language sql stable security invoker set search_path='' as $$
  select * from private.pending_account_approvals(page_offset)
$$;

create function private.approve_account(member uuid)
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid:=(select auth.uid());
begin
  if not private.is_platform_admin() then raise insufficient_privilege; end if;
  perform 1 from private.platform_administrators a where a.user_id=actor for share;
  if not found then raise insufficient_privilege; end if;
  perform 1 from auth.users u where u.id=member and u.email_confirmed_at is not null for share;
  if not found then raise sqlstate 'PT409' using message='The account must confirm its email first'; end if;
  update private.account_approvals set approved_at=statement_timestamp(),approved_by=actor
    where user_id=member and approved_at is null;
end $$;

create function public.approve_account(member uuid)
returns void language sql security invoker set search_path='' as $$
  select private.approve_account(member)
$$;

revoke all on function private.pending_account_approvals(integer),public.pending_account_approvals(integer),
  private.approve_account(uuid),public.approve_account(uuid) from public,anon,authenticated,service_role;
grant execute on function private.pending_account_approvals(integer),public.pending_account_approvals(integer),
  private.approve_account(uuid),public.approve_account(uuid) to authenticated;

-- Global account deletion changes these references even if the person has
-- already left a workspace. Keep tenant and ownership checks inside the same
-- transaction that deletes Auth; a workspace admin cannot erase shared users.
create function private.account_has_other_workspace_data(wid uuid,member uuid,account_email text)
returns boolean language sql stable security invoker set search_path='' as $$
  select exists (select 1 from public.workspace_members m where m.user_id=member and m.workspace_id<>wid)
    or exists (select 1 from public.tasks t where t.created_by=member and t.workspace_id<>wid)
    or exists (select 1 from public.time_entries e where (e.user_id=member or e.reviewed_by=member) and e.workspace_id<>wid)
    or exists (
      select 1 from public.time_entry_notes n join public.time_entries e on e.id=n.entry_id
      where n.author_id=member and e.workspace_id<>wid
    )
    or exists (select 1 from public.sync_runs r where r.requested_by=member and r.workspace_id<>wid)
    or exists (select 1 from public.sources s where s.scheduled_by=member and s.workspace_id<>wid)
    or exists (select 1 from public.reports r where r.created_by=member and r.workspace_id<>wid)
    or exists (select 1 from public.workspace_assets a where a.created_by=member and a.workspace_id<>wid)
    or exists (
      select 1 from public.report_drafts d join public.reports r on r.id=d.report_id
      where (d.requested_by=member or d.reviewed_by=member) and r.workspace_id<>wid
    )
    or exists (
      select 1 from private.workspace_invites i where (i.invited_by=member or i.email=lower(account_email))
        and i.workspace_id<>wid
    )
    or exists (select 1 from private.agent_workspace_grants g where g.user_id=member and g.workspace_id<>wid)
    or exists (select 1 from private.workspace_feature_overrides o where o.updated_by=member and o.workspace_id<>wid)
    or exists (select 1 from private.workspace_asset_uploads a where a.actor_id=member and a.workspace_id<>wid)
    or exists (select 1 from private.workspace_demos d where d.user_id=member and d.workspace_id<>wid)
$$;

create function private.delete_staff_account(wid uuid,member uuid,confirmation text)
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
    or not private.can_manage_workspace_feature(wid,'staff') then raise insufficient_privilege; end if;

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
  caller_role:=private.personnel_role(wid);
  select m.role into target_role from public.workspace_members m where m.workspace_id=wid and m.user_id=member;
  if not private.can_manage_workspace_feature(wid,'staff') or coalesce(caller_role,'') not in ('owner','admin')
    or target_role is null or (caller_role='admin' and target_role in ('owner','admin','md'))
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

  perform public.delete_own_account(member,confirmation);
  return jsonb_build_object('avatar_revision',account.raw_user_meta_data->>'avatar_revision',
    'avatar_cleanup_revision',account.raw_user_meta_data->>'avatar_cleanup_revision');
end $$;

create function public.delete_staff_account(wid uuid,member uuid,confirmation text)
returns jsonb language sql security invoker set search_path='' as $$
  select private.delete_staff_account(wid,member,confirmation)
$$;

revoke all on function private.account_has_other_workspace_data(uuid,uuid,text),
  private.delete_staff_account(uuid,uuid,text),public.delete_staff_account(uuid,uuid,text)
  from public,anon,authenticated,service_role;
grant execute on function private.delete_staff_account(uuid,uuid,text),public.delete_staff_account(uuid,uuid,text) to authenticated;
notify pgrst, 'reload schema';
