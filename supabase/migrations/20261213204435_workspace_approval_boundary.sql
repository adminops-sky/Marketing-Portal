set local lock_timeout='5s';

create or replace function private.account_is_approved(actor uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from auth.users u where u.id=actor and u.deleted_at is null
    and (u.banned_until is null or u.banned_until<=statement_timestamp()))
    and not exists(select 1 from private.account_approvals a where a.user_id=actor and a.approved_at is null)
$$;

create or replace function private.my_account_approval()
returns text language sql stable security definer set search_path='' as $$
  select coalesce((
    select case
      when u.deleted_at is not null or u.banned_until>statement_timestamp() then 'disabled'
      when u.invited_at is not null and coalesce(u.encrypted_password,'')='' then 'password-required'
      when private.account_is_approved(u.id) then 'approved'
      else 'pending'
    end from auth.users u where u.id=(select auth.uid())
  ),'missing')
$$;

create function private.account_workspace_options(requested_members uuid[])
returns table(member_id uuid,workspace_id uuid,workspace_name text)
language sql stable security definer set search_path='' as $$
  with actor as (
    select private.is_platform_admin() as platform,private.workspace_admin_scope() as scope
    where auth.uid() is not null and private.current_account_is_approved() and private.oauth_client() is null
      and cardinality(requested_members) between 1 and 30
  ), subjects as (
    select u.id,lower(u.email) as email
    from auth.users u cross join actor a
    where u.id=any(requested_members) and u.deleted_at is null
      and (u.banned_until is null or u.banned_until<=statement_timestamp())
      and (a.platform or private.workspace_admin_can_approve(u.id,u.email,a.scope))
  ), assignments as (
    select s.id as member_id,m.workspace_id from subjects s
    join public.workspace_members m on m.user_id=s.id
    union
    select s.id,i.workspace_id from subjects s
    join private.workspace_invites i on i.email=s.email
    where i.consumed_at is null and i.cancelled_at is null and i.expires_at>statement_timestamp()
      and private.invitation_issuer_valid(i)
  )
  select x.member_id,w.id,w.name from assignments x join public.workspaces w on w.id=x.workspace_id
  cross join actor a where a.platform or w.id=any(a.scope)
  order by x.member_id,w.name,w.id
$$;

create function private.pending_account_workspace_options(requested_members uuid[])
returns table(member_id uuid,workspace_id uuid,workspace_name text)
language sql stable security definer set search_path='' as $$
  select o.* from private.account_workspace_options(requested_members) o
  join private.account_approvals a on a.user_id=o.member_id where a.approved_at is null
$$;

create function private.approve_workspace_account(wid uuid,member uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
  if wid is null or member is null or auth.uid() is null then raise insufficient_privilege; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,38));
  if not exists(select 1 from private.account_workspace_options(array[member]) o where o.workspace_id=wid)
    then raise insufficient_privilege; end if;
  perform private.approve_account(member);
end $$;

create function public.pending_account_workspace_options(requested_members uuid[])
returns table(member_id uuid, workspace_id uuid, workspace_name text)
language sql stable security invoker set search_path='' as $$
  select * from private.pending_account_workspace_options(requested_members)
$$;
create function public.approve_workspace_account(wid uuid,member uuid)
returns void language sql security invoker set search_path='' as $$
  select private.approve_workspace_account(wid,member)
$$;
revoke all on function private.account_workspace_options(uuid[]),private.pending_account_workspace_options(uuid[]),
  private.approve_workspace_account(uuid,uuid),public.pending_account_workspace_options(uuid[]),
  public.approve_workspace_account(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function private.pending_account_workspace_options(uuid[]),private.approve_workspace_account(uuid,uuid),
  public.pending_account_workspace_options(uuid[]),public.approve_workspace_account(uuid,uuid) to authenticated;

create or replace function private.workspace_invite_is_eligible(invite private.workspace_invites)
returns boolean language sql stable set search_path='' as $$
  select private.oauth_client() is null and invite.expires_at>statement_timestamp()
    and invite.consumed_at is null and invite.cancelled_at is null
    and exists(select 1 from auth.users u where u.id=(select auth.uid()) and lower(u.email)=invite.email
      and u.email_confirmed_at is not null and u.deleted_at is null
      and (u.banned_until is null or u.banned_until<=statement_timestamp()))
    and private.invitation_issuer_valid(invite)
    and invite.reports_to is distinct from (select auth.uid())
    and private.eligible_staff_supervisor(invite.workspace_id,invite.reports_to,
      case when invite.grants_platform_admin then 'super_admin' else invite.member_role end)
$$;

-- A legacy caller can confirm only an unambiguous assignment.
create function private.approve_account_legacy(member uuid)
returns void language plpgsql security definer set search_path='' as $$
declare candidate uuid; count_options integer;
begin
  select count(*), (array_agg(o.workspace_id order by o.workspace_id))[1]
  into count_options,candidate from private.account_workspace_options(array[member]) o;
  if count_options<>1 then raise insufficient_privilege; end if;
  perform private.approve_workspace_account(candidate,member);
end $$;

revoke all on function private.approve_account_legacy(uuid) from public,anon,authenticated,service_role;
grant execute on function private.approve_account_legacy(uuid) to authenticated;
revoke execute on function private.approve_account(uuid) from authenticated;

create or replace function public.approve_account(member uuid)
returns void language sql security invoker set search_path='' as $$
  select private.approve_account_legacy(member)
$$;
