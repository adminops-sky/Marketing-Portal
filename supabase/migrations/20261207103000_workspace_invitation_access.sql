set local lock_timeout='5s';

alter table private.workspace_invites
  add column reports_to uuid,
  add column grants_platform_admin boolean not null default false;

create or replace function private.platform_user_role(wid uuid,operator text,requested_role text,department text)
returns void language plpgsql stable set search_path='' as $$
begin
  if wid is null or requested_role='super_admin' then raise insufficient_privilege; end if;
  if requested_role is null or requested_role not in ('admin','md','head','manager','lead','member','analyst','viewer')
    or (requested_role='head' and department is null) or (requested_role='md' and department is not null)
    then raise check_violation; end if;
  if operator='admin' and requested_role in ('admin','md') then raise insufficient_privilege; end if;
  if exists(select 1 from private.workspace_builtin_role_options o
    where o.workspace_id=wid and o.role_code=requested_role and o.archived) then raise sqlstate 'PT409'; end if;
  if department is not null and not exists(select 1 from public.workspace_departments d
    where d.workspace_id=wid and d.code=department) then raise foreign_key_violation; end if;
end $$;

create function private.eligible_staff_supervisor(wid uuid,supervisor uuid,report_role text)
returns boolean language sql stable set search_path='' as $$
  select supervisor is null or exists(
    select 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=supervisor
      and private.account_is_approved(m.user_id)
      and m.role in ('owner','admin','md','head','manager','lead')
      and (report_role not in ('md','super_admin') or m.role in ('owner','admin'))
  )
$$;

create function private.invitation_issuer_valid(invite private.workspace_invites)
returns boolean language sql stable set search_path='' as $$
  select private.is_platform_admin_actor(invite.invited_by)
    or (not invite.grants_platform_admin and private.account_is_approved(invite.invited_by) and exists (
      select 1 from public.workspace_members m where m.workspace_id=invite.workspace_id and m.user_id=invite.invited_by
        and (m.role='owner' or (m.role in ('admin','md') and invite.member_role not in ('admin','md')))
        and private.workspace_feature_for(m.workspace_id,m.user_id,case when m.role='md' then 'team' else 'staff' end)
        and private.member_section_level(m.workspace_id,m.user_id,case when m.role='md' then 'team' else 'staff' end)='full'
    ))
$$;

create or replace function private.workspace_invite_is_eligible(invite private.workspace_invites)
returns boolean language sql stable set search_path='' as $$
  select private.oauth_client() is null and invite.expires_at>statement_timestamp() and invite.consumed_at is null
    and exists(select 1 from auth.users u where u.id=(select auth.uid()) and lower(u.email)=invite.email and u.email_confirmed_at is not null)
    and private.invitation_issuer_valid(invite)
    and invite.reports_to is distinct from (select auth.uid())
    and private.eligible_staff_supervisor(invite.workspace_id,invite.reports_to,
      case when invite.grants_platform_admin then 'super_admin' else invite.member_role end)
$$;

create or replace function public.create_workspace_person_invite(wid uuid,invite_email text,invite_role text,department text,invite_name text default '',invite_title text default '')
returns text language plpgsql security definer set search_path='' as $$
declare caller text:=private.personnel_role(wid); code text; normalized_email text:=lower(trim(invite_email));
begin
  if caller is null or invite_role='owner' or (caller<>'owner' and invite_role in ('admin','md')) then raise insufficient_privilege; end if;
  if normalized_email is null or length(normalized_email)>254 or normalized_email !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'
    or (invite_role='head' and department is null) then raise check_violation; end if;
  if not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429'; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,29));
  if not private.is_platform_admin() and exists(
    select 1 from private.workspace_invites i
    where i.workspace_id=wid and i.email=normalized_email and i.grants_platform_admin
      and i.consumed_at is null and i.expires_at>statement_timestamp()
  ) then raise insufficient_privilege; end if;
  if exists(select 1 from public.workspace_members m join auth.users u on u.id=m.user_id where m.workspace_id=wid and lower(u.email)=normalized_email)
    then raise unique_violation; end if;
  update private.workspace_invites set expires_at=now() where workspace_id=wid and email=normalized_email and consumed_at is null and expires_at>now();
  if (select count(*) from private.workspace_invites where workspace_id=wid and consumed_at is null and expires_at>now())>=50 then raise check_violation; end if;
  code:=replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
  insert into private.workspace_invites(digest,workspace_id,email,member_role,invited_by,expires_at,display_name,job_title,department_code)
  values(sha256(convert_to(code,'UTF8')),wid,normalized_email,invite_role,auth.uid(),now()+interval '48 hours',
    trim(coalesce(invite_name,'')),trim(coalesce(invite_title,'')),case when invite_role='md' then null else department end);
  return code;
end $$;

create function private.issue_staff_invitation(wid uuid,invite_email text,invite_role text,department text,invite_name text,
  invite_title text,supervisor uuid,send_email boolean)
returns text language plpgsql security definer set search_path='' as $$
declare code text; base_role text:=invite_role; is_super boolean:=invite_role='super_admin';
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
  if send_email then
    code:=private.create_staff_email_invite(wid,invite_email,base_role,department,invite_name,invite_title);
  else
    code:=public.create_workspace_person_invite(wid,invite_email,base_role,department,invite_name,invite_title);
  end if;
  update private.workspace_invites set reports_to=supervisor,grants_platform_admin=is_super
    where digest=sha256(convert_to(code,'UTF8'));
  return code;
end $$;

create function public.issue_staff_invitation(wid uuid,invite_email text,invite_role text,department text,invite_name text,
  invite_title text,supervisor uuid,send_email boolean)
returns text language sql security invoker set search_path='' as $$
  select private.issue_staff_invitation(wid,invite_email,invite_role,department,invite_name,invite_title,supervisor,send_email)
$$;

create or replace function public.redeem_workspace_invite(invite_code text)
returns uuid language plpgsql security definer set search_path='' as $$
declare invitation private.workspace_invites; actor uuid:=auth.uid(); org uuid; enrolled uuid; owns_lifecycle_guard boolean;
begin
  if actor is null or private.oauth_client() is not null or invite_code is null or invite_code !~ '^[a-f0-9]{64}$'
    then raise insufficient_privilege; end if;
  select * into invitation from private.workspace_invites where digest=sha256(convert_to(invite_code,'UTF8')) for update;
  if not found or not private.workspace_invite_is_eligible(invitation) then raise insufficient_privilege; end if;
  perform pg_advisory_xact_lock(hashtextextended(invitation.workspace_id::text,38));
  perform 1 from public.workspace_members m where m.workspace_id=invitation.workspace_id
    and m.user_id in (invitation.invited_by,invitation.reports_to,actor) order by m.user_id for share;
  perform 1 from private.platform_administrators p where p.user_id=invitation.invited_by for share;
  perform 1 from auth.users u where u.id=actor for update;
  if not private.workspace_invite_is_eligible(invitation) then raise insufficient_privilege; end if;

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
  insert into public.workspace_members(workspace_id,user_id,role,department_code,display_name,job_title)
    values(invitation.workspace_id,actor,invitation.member_role,invitation.department_code,invitation.display_name,invitation.job_title)
    on conflict do nothing returning user_id into enrolled;
  if invitation.grants_platform_admin then
    if enrolled is null then raise insufficient_privilege; end if;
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

create or replace function private.workspace_admin_can_approve(member uuid, account_email text, scope uuid[])
returns boolean language sql stable set search_path='' as $$
  with invitations as (
    select i.workspace_id,i.member_role,i.invited_by,i.grants_platform_admin
    from private.workspace_invites i
    where i.email=lower(account_email) and i.consumed_at is null and i.expires_at>now()
  )
  select not exists(select 1 from private.platform_administrators p where p.user_id=member)
    and not exists(
      select 1 from public.workspace_members m where m.user_id=member
      and (not (m.workspace_id=any(scope)) or m.role in ('owner','admin','md'))
    )
    and not exists(
      select 1 from invitations i where not (i.workspace_id=any(scope)) or i.grants_platform_admin or i.member_role in ('admin','md')
    )
    and (
      exists(select 1 from public.workspace_members m where m.user_id=member and m.workspace_id=any(scope))
      or exists(
        select 1 from invitations i join public.workspace_members inviter
          on inviter.workspace_id=i.workspace_id and inviter.user_id=i.invited_by
        where i.workspace_id=any(scope) and inviter.role in ('owner','admin','md')
          and private.workspace_feature_for(i.workspace_id,inviter.user_id,case when inviter.role='md' then 'team' else 'staff' end)
      )
    )
$$;

create function private.finish_workspace_user_creation(wid uuid,member uuid,ticket uuid,requested_role text,department text,supervisor uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
  if not private.eligible_staff_supervisor(wid,supervisor,requested_role) or supervisor=member then raise foreign_key_violation; end if;
  perform private.finish_platform_user_creation(wid,member,ticket,requested_role,department);
  if supervisor is not null then
    perform 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=supervisor for share;
    if not private.eligible_staff_supervisor(wid,supervisor,requested_role) then raise foreign_key_violation; end if;
    insert into private.workspace_staff_settings(workspace_id,user_id,reports_to) values(wid,member,supervisor)
      on conflict(workspace_id,user_id) do nothing;
  end if;
end $$;
create function public.finish_workspace_user_creation(wid uuid,member uuid,ticket uuid,requested_role text,department text,supervisor uuid)
returns void language sql security invoker set search_path='' as $$
  select private.finish_workspace_user_creation(wid,member,ticket,requested_role,department,supervisor)
$$;

create function private.portal_entry_workspace()
returns uuid language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=auth.uid(); result uuid;
begin
  if not private.current_account_is_approved() or private.oauth_client() is not null then return null; end if;
  if private.is_platform_admin() then
    select case when count(*)=1 then (array_agg(w.id))[1] end into result from public.workspaces w
      where not exists(select 1 from private.workspace_demos d where d.workspace_id=w.id);
  else
    select m.workspace_id into result from public.workspace_members m where m.user_id=actor
      and not exists(select 1 from private.workspace_demos d where d.workspace_id=m.workspace_id)
      order by m.joined_at desc,m.workspace_id limit 1;
  end if;
  return result;
end $$;
create function public.portal_entry_workspace()
returns uuid language sql stable security invoker set search_path='' as $$
  select private.portal_entry_workspace()
$$;

revoke all on function private.eligible_staff_supervisor(uuid,uuid,text), private.invitation_issuer_valid(private.workspace_invites),
  private.issue_staff_invitation(uuid,text,text,text,text,text,uuid,boolean),
  public.issue_staff_invitation(uuid,text,text,text,text,text,uuid,boolean),
  private.finish_workspace_user_creation(uuid,uuid,uuid,text,text,uuid),
  public.finish_workspace_user_creation(uuid,uuid,uuid,text,text,uuid),
  private.portal_entry_workspace(),public.portal_entry_workspace() from public,anon,authenticated,service_role;
grant execute on function private.issue_staff_invitation(uuid,text,text,text,text,text,uuid,boolean),
  public.issue_staff_invitation(uuid,text,text,text,text,text,uuid,boolean),
  private.finish_workspace_user_creation(uuid,uuid,uuid,text,text,uuid),
  public.finish_workspace_user_creation(uuid,uuid,uuid,text,text,uuid),
  private.portal_entry_workspace(),public.portal_entry_workspace() to authenticated;
notify pgrst,'reload schema';
