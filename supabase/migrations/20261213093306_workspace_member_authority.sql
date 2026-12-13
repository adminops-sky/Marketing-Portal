set local lock_timeout='5s';

-- Role parity is limited to workspace removal and invitations. Never use it for account deletion.
create function private.can_manage_member_role(wid uuid, actor uuid, target_role text)
returns boolean language sql stable security invoker set search_path='' as $$
  select private.oauth_client() is null and private.account_is_approved(actor)
    and target_role in ('super_admin','owner','admin','md','head','manager','lead','member','analyst','viewer')
    and (private.is_platform_admin_actor(actor) or exists (
      select 1 from public.workspace_members m
      where m.workspace_id=wid and m.user_id=actor and m.role in ('owner','admin','md')
        and target_role<>'super_admin' and (m.role='owner' or target_role<>'owner')
        and (m.role<>'md' or target_role<>'admin')
        and private.workspace_feature_for(wid,actor,case when m.role='md' then 'team' else 'staff' end)
        and private.member_section_level(wid,actor,case when m.role='md' then 'team' else 'staff' end)='full'
    ))
$$;
revoke all on function private.can_manage_member_role(uuid,uuid,text) from public,anon,authenticated,service_role;

create or replace function private.invitation_issuer_valid(invite private.workspace_invites)
returns boolean language sql stable set search_path='' as $$
  select private.can_manage_member_role(invite.workspace_id,invite.invited_by,
    case when invite.grants_platform_admin then 'super_admin' else invite.member_role end)
$$;

create or replace function private.can_cancel_staff_invitation(invite private.workspace_invites)
returns boolean language sql stable set search_path='' as $$
  select private.current_account_is_approved() and private.can_manage_member_role(invite.workspace_id,auth.uid(),
    case when invite.grants_platform_admin then 'super_admin' else invite.member_role end)
$$;

-- Apply the same scope and validation to email and code invitations, including the legacy RPCs.
create or replace function private.issue_staff_invitation(wid uuid,invite_email text,invite_role text,department text,invite_name text,
  invite_title text,supervisor uuid,send_email boolean)
returns text language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=auth.uid(); code text; base_role text:=invite_role; is_super boolean:=invite_role='super_admin';
  normalized_email text:=lower(trim(invite_email)); issued_at timestamptz:=statement_timestamp();
begin
  if not private.current_account_is_approved() or invite_role='owner'
    or private.can_manage_member_role(wid,actor,invite_role) is not true then raise insufficient_privilege; end if;
  if normalized_email is null or length(normalized_email)>254 or normalized_email !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'
    or (invite_role='head' and department is null) or send_email is null then raise check_violation; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,38));
  perform 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=actor for share;
  perform 1 from private.platform_administrators p where p.user_id=actor for share;
  if private.can_manage_member_role(wid,actor,invite_role) is not true or not exists(select 1 from public.workspaces w where w.id=wid)
    then raise insufficient_privilege; end if;
  if is_super then
    if not send_email or department is not null then raise insufficient_privilege; end if;
    select available.role_code into base_role
    from unnest(array['admin','member','viewer','analyst','lead','manager']) with ordinality available(role_code,priority)
    where not exists(select 1 from private.workspace_builtin_role_options o
      where o.workspace_id=wid and o.role_code=available.role_code and o.archived)
    order by available.priority limit 1;
    if base_role is null then raise sqlstate 'PT409'; end if;
  end if;
  if not private.eligible_staff_supervisor(wid,supervisor,invite_role)
    or exists(select 1 from auth.users u where u.id=supervisor and lower(u.email)=normalized_email)
    then raise foreign_key_violation; end if;
  if exists(select 1 from auth.users u where lower(u.email)=normalized_email and (
    u.id=actor or private.is_platform_admin_actor(u.id)
    or (not is_super and exists(select 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=u.id))
  )) then raise unique_violation; end if;
  if not private.consume_budget(actor,wid,'mutation') then raise sqlstate 'PT429'; end if;
  if exists(select 1 from private.workspace_invites i where i.workspace_id=wid and i.email=normalized_email
    and i.consumed_at is null and i.expires_at>issued_at and not private.can_cancel_staff_invitation(i))
    then raise insufficient_privilege; end if;
  if send_email and exists(select 1 from private.workspace_invites i where i.workspace_id=wid and i.email=normalized_email
    and i.email_requested_at>issued_at-interval '1 minute') then raise sqlstate 'PT429'; end if;
  update private.workspace_invites i set expires_at=issued_at,cancelled_at=issued_at,cancelled_by=actor
    where i.workspace_id=wid and i.email=normalized_email and i.consumed_at is null and i.expires_at>issued_at;
  if (select count(*) from private.workspace_invites i where i.workspace_id=wid and i.consumed_at is null and i.expires_at>issued_at)>=50
    then raise check_violation; end if;
  code:=replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
  insert into private.workspace_invites(digest,workspace_id,email,member_role,invited_by,expires_at,display_name,job_title,
    department_code,reports_to,email_requested_at,grants_platform_admin)
  values(sha256(convert_to(code,'UTF8')),wid,normalized_email,base_role,actor,
    issued_at+case when send_email then interval '1 hour' else interval '48 hours' end,
    trim(coalesce(invite_name,'')),trim(coalesce(invite_title,'')),case when invite_role='md' then null else department end,
    supervisor,case when send_email then issued_at end,is_super);
  return code;
end $$;

create or replace function public.create_workspace_person_invite(wid uuid,invite_email text,invite_role text,department text,
  invite_name text default '',invite_title text default '')
returns text language sql security invoker set search_path='' as $$
  select private.issue_staff_invitation(wid,invite_email,invite_role,department,invite_name,invite_title,null,false)
$$;

create or replace function private.create_staff_email_invite(wid uuid,invite_email text,invite_role text,department text,
  invite_name text,invite_title text)
returns text language sql security invoker set search_path='' as $$
  select private.issue_staff_invitation(wid,invite_email,invite_role,department,invite_name,invite_title,null,true)
$$;

-- Apply Team access levels to MD invitations as well as member and department changes.
do $$
declare definition text; updated text;
begin
  definition:=pg_get_functiondef('private.enforce_workspace_access_level()'::regprocedure);
  updated:=replace(definition,$before$('workspace_members','workspace_departments') and exists$before$,
    $after$('workspace_members','workspace_departments','workspace_invites') and exists$after$);
  if definition=updated then raise exception 'Expected MD section mapping'; end if;
  execute updated;
end $$;

create or replace function private.staff_manager_choices(wid uuid)
returns table(member_id uuid,display_name text,member_role text,department_code text)
language sql stable security definer set search_path='' as $$
  select m.user_id,coalesce(nullif(m.display_name,''),nullif(left(u.raw_user_meta_data->>'display_name',80),''),u.email::text,'Workspace member'),
    m.role,m.department_code
  from public.workspace_members m join auth.users u on u.id=m.user_id
  where m.workspace_id=wid and private.current_account_is_approved() and private.can_manage_member_role(wid,auth.uid(),'member')
    and private.eligible_staff_supervisor(wid,m.user_id,'member')
  order by 2,1
$$;

create or replace function private.staff_invitation_lifecycle(wid uuid)
returns table(workspace_id uuid,workspace_name text,email text,display_name text,member_role text,department_code text,
  status text,updated_at timestamptz,expires_at timestamptz,reports_to uuid,supervisor_name text,can_cancel boolean,inviter_name text,invitation_id uuid)
language sql stable security definer set search_path='' as $$
  select w.id,w.name,i.email,i.display_name,case when i.grants_platform_admin then 'super_admin' else i.member_role end,i.department_code,
    case when i.consumed_at is not null then 'accepted' when i.cancelled_at is not null then 'cancelled'
      when i.expires_at>statement_timestamp() then 'pending' else 'expired' end,
    coalesce(i.cancelled_at,i.consumed_at,i.email_requested_at,i.expires_at-interval '48 hours'),i.expires_at,i.reports_to,
    coalesce(nullif(m.display_name,''),supervisor.email::text),
    i.consumed_at is null and i.cancelled_at is null and i.expires_at>statement_timestamp()
      and private.can_cancel_staff_invitation(i),
    coalesce(nullif(inviter.raw_user_meta_data->>'display_name',''),inviter.email::text),i.invitation_id
  from private.workspace_invites i
  join public.workspaces w on w.id=i.workspace_id join auth.users inviter on inviter.id=i.invited_by
  left join public.workspace_members m on m.workspace_id=i.workspace_id and m.user_id=i.reports_to
  left join auth.users supervisor on supervisor.id=m.user_id
  where private.current_account_is_approved() and private.oauth_client() is null
    and (i.workspace_id=wid or (wid is null and i.grants_platform_admin and private.is_platform_admin()))
    and (private.is_platform_admin() or (not i.grants_platform_admin and (
      private.can_manage_member_role(i.workspace_id,auth.uid(),i.member_role)
      or (i.invited_by=(select auth.uid()) and exists(
        select 1 from public.workspace_members actor where actor.workspace_id=i.workspace_id and actor.user_id=i.invited_by
          and actor.role in ('md','head','lead') and private.can_use_workspace_feature(actor.workspace_id,'team')
      ))
    )))
    and not exists(select 1 from private.hidden_invitations h
      where h.viewer=(select auth.uid()) and h.invitation_id=i.invitation_id)
  order by 8 desc,i.digest limit 100
$$;

create or replace function private.set_invitation_supervisor(wid uuid,invite_email text,supervisor uuid,expected_expiry timestamptz)
returns void language plpgsql security definer set search_path='' as $$
declare invite private.workspace_invites;
begin
  if not private.current_account_is_approved() or private.can_manage_member_role(wid,auth.uid(),'member') is not true
    then raise insufficient_privilege; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,38));
  select * into invite from private.workspace_invites i
    where i.workspace_id=wid and i.email=lower(trim(invite_email))
      and i.expires_at=expected_expiry and i.expires_at>statement_timestamp() and i.consumed_at is null for update;
  if not found then raise no_data_found; end if;
  if private.can_cancel_staff_invitation(invite) is not true then raise insufficient_privilege; end if;
  if not private.eligible_staff_supervisor(wid,supervisor,case when invite.grants_platform_admin then 'super_admin' else invite.member_role end)
    or exists(select 1 from auth.users u where u.id=supervisor and lower(u.email)=invite.email) then raise foreign_key_violation; end if;
  if not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429'; end if;
  update private.workspace_invites set reports_to=supervisor where digest=invite.digest;
end $$;

create or replace function private.remove_workspace_staff(wid uuid,member uuid)
returns void language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=auth.uid();
  target_role text;
  organization uuid;
  removed_at timestamptz:=clock_timestamp();
begin
  if actor is null or member is null or member=actor or private.current_account_is_approved() is not true
    or private.can_manage_member_role(wid,actor,'member') is not true then
    raise insufficient_privilege;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,38));
  perform pg_advisory_xact_lock(hashtextextended(member::text,5));
  perform 1 from public.workspace_members m where m.workspace_id=wid and m.user_id in (actor,member)
    order by m.user_id for update;
  select m.role into target_role from public.workspace_members m where m.workspace_id=wid and m.user_id=member;
  if target_role is null or private.can_manage_member_role(wid,actor,
    case when private.is_platform_admin_actor(member) then 'super_admin' else target_role end) is not true
    then raise insufficient_privilege; end if;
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
    -- Workspace removal never transfers organization ownership.
    delete from public.organization_members where organization_id=organization and user_id=member
      and role<>'owner';
  end if;
end $$;

create or replace function public.move_workspace_member(wid uuid,member uuid,destination uuid)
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
  if target.role='owner' or private.is_platform_admin_actor(member)
    or (target.role in ('admin','md') and not private.is_platform_admin()) then raise insufficient_privilege; end if;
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
