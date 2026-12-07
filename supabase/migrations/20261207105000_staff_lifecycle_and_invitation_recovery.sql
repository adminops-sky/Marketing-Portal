begin;
set local lock_timeout='5s';

alter table private.workspace_invites add column cancelled_at timestamptz, add column cancelled_by uuid;

create function private.can_cancel_staff_invitation(invite private.workspace_invites)
returns boolean language sql stable set search_path='' as $$
  select private.oauth_client() is null and private.current_account_is_approved() and (
    private.is_platform_admin()
    or (not invite.grants_platform_admin and invite.invited_by=(select auth.uid()) and exists (
      select 1 from public.workspace_members m where m.workspace_id=invite.workspace_id and m.user_id=invite.invited_by
        and ((m.role in ('owner','admin') and private.can_manage_workspace_feature(m.workspace_id,'staff'))
          or (m.role in ('md','head','lead') and private.can_edit_workspace_feature(m.workspace_id,'team')))
    ))
  )
$$;

create function private.cancel_staff_invitation(wid uuid,invite_email text,expected_expiry timestamptz)
returns void language plpgsql security definer set search_path='' as $$
declare invite private.workspace_invites; made_guard boolean;
begin
  perform pg_advisory_xact_lock(hashtextextended(wid::text,38));
  select * into invite from private.workspace_invites i
    where i.workspace_id=wid and i.email=lower(trim(invite_email)) and i.expires_at=expected_expiry
      and i.consumed_at is null and i.cancelled_at is null and i.expires_at>clock_timestamp()
    for update;
  if not found or private.can_cancel_staff_invitation(invite) is not true then raise insufficient_privilege; end if;
  if not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429'; end if;
  insert into private.member_lifecycle_transactions(transaction_id,actor_id) values(txid_current(),auth.uid())
    on conflict do nothing returning true into made_guard;
  update private.workspace_invites i
    set cancelled_at=statement_timestamp(),cancelled_by=auth.uid(),expires_at=statement_timestamp()
    where i.digest=invite.digest;
  if made_guard then delete from private.member_lifecycle_transactions where transaction_id=txid_current(); end if;
end $$;

create function public.cancel_staff_invitation(wid uuid,invite_email text,expected_expiry timestamptz)
returns void language sql security invoker set search_path='' as $$
  select private.cancel_staff_invitation(wid,invite_email,expected_expiry)
$$;

create function private.staff_invitation_lifecycle(wid uuid)
returns table(workspace_id uuid,workspace_name text,email text,display_name text,member_role text,department_code text,
  status text,updated_at timestamptz,expires_at timestamptz,reports_to uuid,supervisor_name text,can_cancel boolean,inviter_name text)
language sql stable security definer set search_path='' as $$
  select w.id,w.name,i.email,i.display_name,case when i.grants_platform_admin then 'super_admin' else i.member_role end,i.department_code,
    case when i.consumed_at is not null then 'accepted' when i.cancelled_at is not null then 'cancelled'
      when i.expires_at>statement_timestamp() then 'pending' else 'expired' end,
    coalesce(i.cancelled_at,i.consumed_at,i.email_requested_at,i.expires_at-interval '48 hours'),i.expires_at,i.reports_to,
    coalesce(nullif(m.display_name,''),supervisor.email::text),
    i.consumed_at is null and i.cancelled_at is null and i.expires_at>statement_timestamp()
      and private.can_cancel_staff_invitation(i),
    coalesce(nullif(inviter.raw_user_meta_data->>'display_name',''),inviter.email::text)
  from private.workspace_invites i
  join public.workspaces w on w.id=i.workspace_id join auth.users inviter on inviter.id=i.invited_by
  left join public.workspace_members m on m.workspace_id=i.workspace_id and m.user_id=i.reports_to
  left join auth.users supervisor on supervisor.id=m.user_id
  where private.current_account_is_approved() and private.oauth_client() is null
    and (i.workspace_id=wid or (wid is null and i.grants_platform_admin and private.is_platform_admin()))
    and (private.is_platform_admin() or (not i.grants_platform_admin and (
      coalesce(private.personnel_role(i.workspace_id),'') in ('owner','admin')
      or (i.invited_by=(select auth.uid()) and exists(
        select 1 from public.workspace_members actor where actor.workspace_id=i.workspace_id and actor.user_id=i.invited_by
          and actor.role in ('md','head','lead') and private.can_use_workspace_feature(actor.workspace_id,'team')
      ))
    )))
  order by 8 desc,i.digest limit 100
$$;

create function public.staff_invitation_lifecycle(wid uuid)
returns table(workspace_id uuid,workspace_name text,email text,display_name text,member_role text,department_code text,
  status text,updated_at timestamptz,expires_at timestamptz,reports_to uuid,supervisor_name text,can_cancel boolean,inviter_name text)
language sql stable security invoker set search_path='' as $$
  select * from private.staff_invitation_lifecycle(wid)
$$;

create function private.platform_invitation_workspaces()
returns table(id uuid,name text) language sql stable security definer set search_path='' as $$
  select w.id,w.name from public.workspaces w where private.is_platform_admin()
    and not exists(select 1 from private.workspace_demos d where d.workspace_id=w.id)
  order by w.name,w.id
$$;
create function public.platform_invitation_workspaces()
returns table(id uuid,name text) language sql stable security invoker set search_path='' as $$
  select * from private.platform_invitation_workspaces()
$$;

create table private.workspace_member_removals (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  removed_by uuid,
  member_role text not null,
  removed_at timestamptz not null default statement_timestamp(),
  primary key(workspace_id,user_id)
);
create index workspace_member_removals_user_idx on private.workspace_member_removals(user_id,removed_at desc);
alter table private.workspace_member_removals enable row level security;
revoke all on private.workspace_member_removals from public,anon,authenticated,service_role;

create function private.record_recoverable_membership()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is not null and exists(select 1 from auth.users u where u.id=old.user_id)
    and exists(select 1 from public.workspaces w where w.id=old.workspace_id)
    and not exists(select 1 from private.workspace_demos d where d.workspace_id=old.workspace_id) then
    insert into private.workspace_member_removals(workspace_id,user_id,removed_by,member_role)
      values(old.workspace_id,old.user_id,auth.uid(),old.role)
      on conflict(workspace_id,user_id) do update set removed_by=excluded.removed_by,
        member_role=excluded.member_role,removed_at=excluded.removed_at;
  end if;
  return old;
end $$;
create trigger record_recoverable_membership after delete on public.workspace_members
  for each row execute function private.record_recoverable_membership();

create function private.platform_recoverable_accounts()
returns table(member_id uuid,email text,display_name text,workspace_id uuid,workspace_name text,
  previous_role text,removed_at timestamptz,has_workspace boolean)
language sql stable security definer set search_path='' as $$
  select u.id,u.email::text,coalesce(u.raw_user_meta_data->>'display_name',''),removed.workspace_id,w.name,
    removed.member_role,removed.removed_at,exists(select 1 from public.workspace_members m where m.user_id=u.id)
  from auth.users u
  left join lateral (
    select r.workspace_id,r.member_role,r.removed_at from private.workspace_member_removals r
    where r.user_id=u.id and not exists(
      select 1 from public.workspace_members m where m.workspace_id=r.workspace_id and m.user_id=r.user_id
    )
    order by r.removed_at desc limit 1
  ) removed on true
  left join public.workspaces w on w.id=removed.workspace_id
  where private.is_platform_admin() and u.email is not null and private.account_is_approved(u.id)
    and not exists(select 1 from private.platform_administrators a where a.user_id=u.id)
    and (removed.workspace_id is not null or not exists(select 1 from public.workspace_members m where m.user_id=u.id)
      or exists(select 1 from private.user_events e where e.subject_id=u.id and e.event_code='platform_access_revoked'))
  order by removed.removed_at desc nulls last,u.id
$$;
create function public.platform_recoverable_accounts()
returns table(member_id uuid,email text,display_name text,workspace_id uuid,workspace_name text,
  previous_role text,removed_at timestamptz,has_workspace boolean)
language sql stable security invoker set search_path='' as $$
  select * from private.platform_recoverable_accounts()
$$;

create function private.revoke_platform_administrator(member uuid,confirmation text)
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); email text;
begin
  if not private.is_platform_admin() or actor=member then raise insufficient_privilege; end if;
  perform pg_advisory_xact_lock(hashtextextended('platform-account-management',0));
  if not private.is_platform_admin() then raise insufficient_privilege; end if;
  select u.email into email from private.platform_administrators a join auth.users u on u.id=a.user_id
    where a.user_id=member for update of a;
  if not found then raise no_data_found; end if;
  if lower(trim(confirmation)) is distinct from lower(email) then raise check_violation; end if;
  if not exists(select 1 from private.platform_administrators a where a.user_id<>member and private.account_is_approved(a.user_id))
    then raise sqlstate 'PT412'; end if;
  if not private.consume_budget(actor,'00000000-0000-0000-0000-000000000000','mutation') then raise sqlstate 'PT429'; end if;
  delete from private.platform_administrators a where a.user_id=member;
  insert into private.user_events(event_group,event_code,actor_id,subject_id)
    values('account','platform_access_revoked',actor,member);
end $$;
create function public.revoke_platform_administrator(member uuid,confirmation text)
returns void language sql security invoker set search_path='' as $$
  select private.revoke_platform_administrator(member,confirmation)
$$;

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
  if target_role='owner' and not exists(select 1 from public.workspace_members m where m.workspace_id=wid
    and m.role='owner' and m.user_id<>member and private.account_is_approved(m.user_id)) then raise sqlstate 'PT412'; end if;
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

create function private.remove_workspace_access(wid uuid,member uuid,successor uuid)
returns void language plpgsql security definer set search_path='' as $$
declare target_role text; org uuid;
begin
  if member=auth.uid() or private.can_manage_member_lifecycle(wid) is not true then raise insufficient_privilege; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,38));
  select m.role into target_role from public.workspace_members m where m.workspace_id=wid and m.user_id=member for update;
  if target_role='owner' then
    if private.is_platform_admin() is not true then raise insufficient_privilege; end if;
    if successor is not null then
      if successor=member or not private.account_is_approved(successor) or not exists(
        select 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=successor
      ) then raise foreign_key_violation; end if;
      select w.organization_id into strict org from public.workspaces w where w.id=wid;
      insert into public.organization_members(organization_id,user_id,role) values(org,successor,'owner')
        on conflict(organization_id,user_id) do update set role='owner';
      update public.workspace_members m set role='owner',custom_role_id=null,access_level='full'
        where m.workspace_id=wid and m.user_id=successor;
    end if;
    if not exists(select 1 from public.workspace_members m where m.workspace_id=wid and m.user_id<>member and m.role='owner'
      and private.account_is_approved(m.user_id)) then raise sqlstate 'PT412'; end if;
  end if;
  perform private.remove_workspace_staff(wid,member);
end $$;
create function public.remove_workspace_access(wid uuid,member uuid,successor uuid)
returns void language sql security invoker set search_path='' as $$
  select private.remove_workspace_access(wid,member,successor)
$$;

create or replace function private.issue_staff_invitation(wid uuid,invite_email text,invite_role text,department text,invite_name text,
  invite_title text,supervisor uuid,send_email boolean)
returns text language plpgsql security definer set search_path='' as $$
declare code text; base_role text:=invite_role; is_super boolean:=invite_role='super_admin';
  normalized_email text:=lower(trim(invite_email)); issued_at timestamptz:=statement_timestamp();
begin
  if not private.current_account_is_approved() or private.oauth_client() is not null
    or coalesce(private.personnel_role(wid),'') not in ('owner','admin')
    or private.can_manage_workspace_feature(wid,'staff') is not true then raise insufficient_privilege; end if;
  if is_super then
    if not private.is_platform_admin() or send_email is not true or not exists(select 1 from public.workspaces w where w.id=wid)
      then raise insufficient_privilege; end if;
    if department is not null then raise check_violation; end if;
    select available.role_code into base_role
    from unnest(array['admin','member','viewer','analyst','lead','manager']) with ordinality available(role_code,priority)
    where not exists(select 1 from private.workspace_builtin_role_options o
      where o.workspace_id=wid and o.role_code=available.role_code and o.archived)
    order by available.priority limit 1;
    if base_role is null then raise sqlstate 'PT409' using message='No active role is available for enrollment'; end if;
  end if;
  if not private.eligible_staff_supervisor(wid,supervisor,invite_role)
    or exists(select 1 from auth.users u where u.id=supervisor and lower(u.email)=lower(trim(invite_email)))
    then raise foreign_key_violation; end if;
  if is_super and exists(
    select 1 from public.workspace_members m join auth.users u on u.id=m.user_id
    where m.workspace_id=wid and lower(u.email)=normalized_email
  ) then
    -- A revoked platform administrator may still hold an ordinary membership.
    perform pg_advisory_xact_lock(hashtextextended(wid::text||':'||normalized_email,30));
    if not private.is_platform_admin() then raise insufficient_privilege; end if;
    if exists(select 1 from auth.users u join private.platform_administrators a on a.user_id=u.id
      where lower(u.email)=normalized_email) then raise unique_violation; end if;
    if not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429'; end if;
    perform pg_advisory_xact_lock(hashtextextended(wid::text,29));
    if exists(select 1 from private.workspace_invites i where i.workspace_id=wid and i.email=normalized_email
      and i.email_requested_at>issued_at-interval '1 minute') then raise sqlstate 'PT429'; end if;
    update private.workspace_invites i set expires_at=issued_at where i.workspace_id=wid and i.email=normalized_email
      and i.consumed_at is null and i.expires_at>issued_at;
    if (select count(*) from private.workspace_invites i where i.workspace_id=wid and i.consumed_at is null and i.expires_at>issued_at)>=50
      then raise check_violation; end if;
    code:=replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
    insert into private.workspace_invites(digest,workspace_id,email,member_role,invited_by,expires_at,
      display_name,job_title,email_requested_at,grants_platform_admin)
    values(sha256(convert_to(code,'UTF8')),wid,normalized_email,base_role,auth.uid(),issued_at+interval '1 hour',
      trim(coalesce(invite_name,'')),trim(coalesce(invite_title,'')),issued_at,true);
  elsif send_email then
    code:=private.create_staff_email_invite(wid,invite_email,base_role,department,invite_name,invite_title);
  else
    code:=public.create_workspace_person_invite(wid,invite_email,base_role,department,invite_name,invite_title);
  end if;
  update private.workspace_invites set reports_to=supervisor,grants_platform_admin=is_super
    where digest=sha256(convert_to(code,'UTF8'));
  return code;
end $$;

create or replace function public.redeem_workspace_invite(invite_code text)
returns uuid language plpgsql security definer set search_path='' as $$
declare invitation private.workspace_invites; actor uuid:=auth.uid(); org uuid; enrolled uuid; target_workspace uuid; owns_lifecycle_guard boolean;
begin
  if actor is null or private.oauth_client() is not null or invite_code is null or invite_code !~ '^[a-f0-9]{64}$'
    then raise insufficient_privilege; end if;
  select * into invitation from private.workspace_invites where digest=sha256(convert_to(invite_code,'UTF8'));
  if not found or not private.workspace_invite_is_eligible(invitation) then raise insufficient_privilege; end if;
  target_workspace:=invitation.workspace_id;
  -- Member removal takes the workspace lock before touching invitations.
  perform pg_advisory_xact_lock(hashtextextended(target_workspace::text,38));
  select * into invitation from private.workspace_invites where workspace_id=target_workspace
    and digest=sha256(convert_to(invite_code,'UTF8')) for update;
  if not found or not private.workspace_invite_is_eligible(invitation) then raise insufficient_privilege; end if;
  perform 1 from public.workspace_members m where m.workspace_id=invitation.workspace_id
    and m.user_id in (invitation.invited_by,invitation.reports_to,actor) order by m.user_id for share;
  perform 1 from private.platform_administrators p where p.user_id=invitation.invited_by for share;
  perform 1 from auth.users u where u.id=actor for update;
  if not private.workspace_invite_is_eligible(invitation) then raise insufficient_privilege; end if;

  if exists(select 1 from auth.users u where u.id=actor and u.invited_at is not null
    and coalesce(u.encrypted_password,'')='') then raise sqlstate 'PT422' using message='Password setup is required'; end if;
  if not private.current_account_is_approved() then
    if not private.is_platform_admin_actor(invitation.invited_by) then raise sqlstate 'PT403'; end if;
    update private.account_approvals a set approved_at=statement_timestamp(),approved_by=invitation.invited_by
      where a.user_id=actor and a.approved_at is null;
  end if;
  -- The invitee's eventual Staff level cannot block completing this validated enrollment.
  insert into private.member_lifecycle_transactions(transaction_id,actor_id) values(txid_current(),actor)
    on conflict do nothing returning true into owns_lifecycle_guard;
  select w.organization_id into strict org from public.workspaces w where w.id=invitation.workspace_id for key share;
  insert into public.organization_members(organization_id,user_id,role) values(org,actor,'member') on conflict do nothing;
  if not exists(select 1 from public.workspace_members m where m.workspace_id=invitation.workspace_id and m.user_id=actor) then
    insert into public.workspace_members(workspace_id,user_id,role,department_code,display_name,job_title)
      values(invitation.workspace_id,actor,invitation.member_role,invitation.department_code,invitation.display_name,invitation.job_title)
      on conflict do nothing returning user_id into enrolled;
  end if;
  if invitation.grants_platform_admin then
    insert into private.platform_administrators(user_id) values(actor) on conflict do nothing;
  end if;
  if enrolled is not null and invitation.reports_to is not null then
    insert into private.workspace_staff_settings(workspace_id,user_id,reports_to)
      values(invitation.workspace_id,actor,invitation.reports_to);
  end if;
  update private.workspace_invites set consumed_at=statement_timestamp() where digest=invitation.digest;
  if owns_lifecycle_guard then
    delete from private.member_lifecycle_transactions where transaction_id=txid_current() and actor_id=actor;
  end if;
  return invitation.workspace_id;
end $$;

create function public.refresh_staff_invitation_email(invite_email text)
returns text language plpgsql security definer set search_path='' as $$
declare invite private.workspace_invites; code text;
begin
  select * into invite from private.workspace_invites i where i.email=lower(trim(invite_email))
    and i.consumed_at is null and i.cancelled_at is null and i.expires_at>statement_timestamp()
    and private.invitation_issuer_valid(i)
  order by i.expires_at desc,i.digest limit 1 for update;
  if not found or invite.email_requested_at>statement_timestamp()-interval '1 minute' then return null; end if;
  code:=replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
  update private.workspace_invites i set digest=sha256(convert_to(code,'UTF8')),
    email_requested_at=statement_timestamp(),expires_at=statement_timestamp()+interval '1 hour'
    where i.digest=invite.digest;
  return code;
end $$;

create function public.staff_invitation_recipient(invite_code text)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('workspace',w.name,'role',case when i.grants_platform_admin then 'super_admin' else i.member_role end,
    'needsPassword',coalesce(u.encrypted_password,'')='')
  from private.workspace_invites i join public.workspaces w on w.id=i.workspace_id
  join auth.users u on u.id=(select auth.uid())
  where invite_code ~ '^[a-f0-9]{64}$' and i.digest=sha256(convert_to(invite_code,'UTF8'))
    and private.workspace_invite_is_eligible(i)
$$;

create function public.staff_invitation_link_status(invite_code text)
returns text language sql stable security definer set search_path='' as $$
  select case when i.cancelled_at is not null then 'cancelled'
    when i.consumed_at is not null or i.expires_at<=statement_timestamp() or not private.invitation_issuer_valid(i) then 'expired'
    else 'active' end
  from private.workspace_invites i where invite_code ~ '^[a-f0-9]{64}$'
    and i.digest=sha256(convert_to(invite_code,'UTF8'))
$$;

create or replace function public.check_account_approval_request()
returns void language plpgsql stable security invoker set search_path='' as $$
begin
  if current_user<>'authenticated' then return; end if;
  if coalesce(current_setting('request.path',true),'') not in (
    '/rpc/my_account_approval','/rpc/can_accept_workspace_invite','/rpc/redeem_workspace_invite',
    '/rpc/portal_notification_feed','/rpc/set_portal_notification_state','/rpc/staff_invitation_recipient'
  ) and not private.current_account_is_approved() then
    raise insufficient_privilege using message='This account requires Super Admin approval';
  end if;
end $$;

revoke all on function private.can_cancel_staff_invitation(private.workspace_invites),
  private.record_recoverable_membership(),private.cancel_staff_invitation(uuid,text,timestamptz),
  public.cancel_staff_invitation(uuid,text,timestamptz),private.staff_invitation_lifecycle(uuid),public.staff_invitation_lifecycle(uuid),
  private.platform_invitation_workspaces(),public.platform_invitation_workspaces(),
  private.platform_recoverable_accounts(),public.platform_recoverable_accounts(),
  private.revoke_platform_administrator(uuid,text),public.revoke_platform_administrator(uuid,text),
  private.remove_workspace_access(uuid,uuid,uuid),public.remove_workspace_access(uuid,uuid,uuid),
  public.refresh_staff_invitation_email(text),public.staff_invitation_recipient(text),
  public.staff_invitation_link_status(text) from public,anon,authenticated,service_role;
grant execute on function private.cancel_staff_invitation(uuid,text,timestamptz),
  public.cancel_staff_invitation(uuid,text,timestamptz),private.staff_invitation_lifecycle(uuid),public.staff_invitation_lifecycle(uuid),
  private.platform_invitation_workspaces(),public.platform_invitation_workspaces(),
  private.platform_recoverable_accounts(),public.platform_recoverable_accounts(),
  private.revoke_platform_administrator(uuid,text),public.revoke_platform_administrator(uuid,text),
  private.remove_workspace_access(uuid,uuid,uuid),public.remove_workspace_access(uuid,uuid,uuid),
  public.staff_invitation_recipient(text) to authenticated;
grant execute on function public.refresh_staff_invitation_email(text),public.staff_invitation_link_status(text) to service_role;

notify pgrst,'reload schema';
commit;
