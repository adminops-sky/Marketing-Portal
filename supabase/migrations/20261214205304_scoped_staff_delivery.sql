set local lock_timeout = '5s';

create table private.staff_invitation_deliveries (
  id uuid primary key default gen_random_uuid(),
  invitation_id uuid not null references private.workspace_invites(invitation_id) on delete cascade,
  version_digest bytea not null,
  requested_by uuid references auth.users(id) on delete set null,
  requested_at timestamptz not null default statement_timestamp(),
  finished_at timestamptz,
  status text not null default 'sending' check (status in ('sending','accepted','failed','rate_limited')),
  unique (invitation_id,version_digest)
);
alter table private.staff_invitation_deliveries enable row level security;
revoke all on private.staff_invitation_deliveries from public,anon,authenticated,service_role;

create function private.reserve_staff_invitation_delivery(wid uuid,invite_code text)
returns table(delivery_id uuid,recipient text) language plpgsql security definer set search_path='' as $$
declare invite private.workspace_invites;
begin
  if auth.uid() is null or invite_code is null or invite_code !~ '^[a-f0-9]{64}$' then raise insufficient_privilege; end if;
  select * into invite from private.workspace_invites i
  where i.workspace_id=wid and i.digest=sha256(convert_to(invite_code,'UTF8')) for update;
  if not found or invite.cancelled_at is not null or invite.consumed_at is not null
    or invite.expires_at<=statement_timestamp() or invite.email_requested_at is null
    or private.can_cancel_staff_invitation(invite) is not true or private.invitation_issuer_valid(invite) is not true
    then raise insufficient_privilege; end if;
  return query insert into private.staff_invitation_deliveries(invitation_id,version_digest,requested_by)
    values(invite.invitation_id,invite.digest,auth.uid())
    on conflict(invitation_id,version_digest) do nothing
    returning id,invite.email;
end $$;

create function private.finish_staff_invitation_delivery(delivery uuid,result text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if result is null or result not in ('accepted','failed','rate_limited') then raise check_violation; end if;
  update private.staff_invitation_deliveries set status=result,finished_at=statement_timestamp()
  where id=delivery and auth.uid() is not null and private.oauth_client() is null
    and requested_by=auth.uid() and status='sending';
  if not found then raise insufficient_privilege; end if;
end $$;

create function private.rotate_staff_setup_invitation(wid uuid,target uuid)
returns text language plpgsql security definer set search_path='' as $$
declare invite private.workspace_invites; code text; now_at timestamptz:=statement_timestamp();
begin
  if auth.uid() is null then raise insufficient_privilege; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,38));
  select * into invite from private.workspace_invites i where i.workspace_id=wid and i.invitation_id=target for update;
  if not found or invite.cancelled_at is not null or invite.consumed_at is not null
    or private.can_cancel_staff_invitation(invite) is not true or private.invitation_issuer_valid(invite) is not true
    then raise insufficient_privilege; end if;
  if exists(select 1 from private.workspace_invites i
    where i.workspace_id=wid and i.email=invite.email and i.invitation_id<>target
      and i.cancelled_at is null and i.consumed_at is null and i.expires_at>now_at)
    then raise sqlstate 'PT409' using message='A newer invitation is active'; end if;
  if invite.email_requested_at>now_at-interval '1 minute'
    or exists(select 1 from private.staff_invitation_deliveries d
      where d.invitation_id=target and d.version_digest=invite.digest and d.status='rate_limited'
        and d.finished_at>now_at-interval '5 minutes')
    then raise sqlstate 'PT429'; end if;
  if not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429'; end if;
  code:=replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
  update private.workspace_invites set digest=sha256(convert_to(code,'UTF8')),
    email_requested_at=now_at,expires_at=now_at+interval '1 hour'
    where invitation_id=target;
  return code;
end $$;

create function public.reserve_staff_invitation_delivery(wid uuid,invite_code text)
returns table(delivery_id uuid,recipient text) language sql security invoker set search_path='' as $$
  select * from private.reserve_staff_invitation_delivery(wid,invite_code)
$$;
create function public.finish_staff_invitation_delivery(delivery uuid,result text)
returns void language sql security invoker set search_path='' as $$
  select private.finish_staff_invitation_delivery(delivery,result)
$$;
create function public.rotate_staff_setup_invitation(wid uuid,target uuid)
returns text language sql security invoker set search_path='' as $$
  select private.rotate_staff_setup_invitation(wid,target)
$$;
revoke all on function private.reserve_staff_invitation_delivery(uuid,text),private.finish_staff_invitation_delivery(uuid,text),
  private.rotate_staff_setup_invitation(uuid,uuid),public.reserve_staff_invitation_delivery(uuid,text),
  public.finish_staff_invitation_delivery(uuid,text),public.rotate_staff_setup_invitation(uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function private.reserve_staff_invitation_delivery(uuid,text),private.finish_staff_invitation_delivery(uuid,text),
  private.rotate_staff_setup_invitation(uuid,uuid),public.reserve_staff_invitation_delivery(uuid,text),
  public.finish_staff_invitation_delivery(uuid,text),public.rotate_staff_setup_invitation(uuid,uuid) to authenticated;


-- A privately shared link still requires a verified recipient and the normal redemption gates.
create or replace function private.issue_staff_invitation(wid uuid,invite_email text,invite_role text,department text,invite_name text,
  invite_title text,supervisor uuid,send_email boolean)
returns text language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=auth.uid(); code text; base_role text:=invite_role; is_super boolean:=invite_role='super_admin';
  normalized_email text:=lower(trim(invite_email)); issued_at timestamptz:=statement_timestamp();
begin
  if not private.current_account_is_approved() or invite_role='owner'
    or private.can_manage_member_role(wid,actor,invite_role) is not true then raise insufficient_privilege; end if;
  -- Preserve compatibility with older clients that still submit a department for Admin.
  if invite_role='admin' then department:=null; end if;
  if normalized_email is null or length(normalized_email)>254 or normalized_email !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'
    or (invite_role='head' and department is null)
    or (invite_role in ('md','super_admin') and department is not null) or send_email is null then raise check_violation; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,38));
  perform 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=actor for share;
  perform 1 from private.platform_administrators p where p.user_id=actor for share;
  if private.can_manage_member_role(wid,actor,invite_role) is not true or not exists(select 1 from public.workspaces w where w.id=wid)
    then raise insufficient_privilege; end if;
  if is_super then
    if department is not null then raise check_violation; end if;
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
