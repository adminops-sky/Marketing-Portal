set local lock_timeout='5s';

create index if not exists workspace_invites_email_lookup_idx on private.workspace_invites(email);

create function private.is_unfinished_email_invite(i private.workspace_invites,u auth.users)
returns boolean language sql stable set search_path='' as $$
  select i.consumed_at is null and i.email_requested_at is not null
    and lower(u.email)=i.email and u.invited_at between i.email_requested_at and i.expires_at
    and u.created_at between i.email_requested_at and i.expires_at
    and u.email_confirmed_at is null and coalesce(u.encrypted_password,'')='' and u.last_sign_in_at is null
    and u.deleted_at is null
    and not exists(select 1 from auth.sessions s where s.user_id=u.id)
    and not exists(select 1 from private.account_approvals a where a.user_id=u.id and a.approved_at is not null)
    and not exists(select 1 from private.platform_administrators a where a.user_id=u.id)
    and not exists(select 1 from public.workspace_members m where m.user_id=u.id)
    and not exists(select 1 from public.organization_members m where m.user_id=u.id)
    and not exists(select 1 from private.workspace_member_removals r where r.user_id=u.id)
    and not exists(select 1 from private.workspace_invites another where another.email=i.email
      and another.invitation_id<>i.invitation_id and (another.consumed_at is not null
        or (another.cancelled_at is null and another.expires_at>statement_timestamp())))
    and not exists(select 1 from private.staff_invitation_deliveries d
      where d.invitation_id=i.invitation_id and d.status='sending')
$$;

create function private.platform_unfinished_invitation_accounts()
returns table(invitation_id uuid,workspace_id uuid,workspace_name text,member_id uuid,email text,created_at timestamptz)
language sql stable security definer set search_path='' as $$
  select i.invitation_id,i.workspace_id,w.name,u.id,i.email,u.created_at
  from auth.users u
  join private.workspace_invites i on i.email=lower(u.email)
  join public.workspaces w on w.id=i.workspace_id
  where private.is_platform_admin() and private.oauth_client() is null
    and u.invited_at is not null and u.email_confirmed_at is null
    and private.is_unfinished_email_invite(i,u)
  order by u.created_at desc,i.invitation_id limit 30
$$;

create function public.platform_unfinished_invitation_accounts()
returns table(invitation_id uuid,workspace_id uuid,workspace_name text,member_id uuid,email text,created_at timestamptz)
language sql stable security invoker set search_path='' as $$
  select * from private.platform_unfinished_invitation_accounts()
$$;

create function private.remove_unfinished_invitation_account(wid uuid,target uuid,member uuid,confirmation text)
returns void language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=auth.uid();
  invite private.workspace_invites;
  account auth.users;
begin
  if actor is null or actor=member or not private.is_platform_admin() or private.oauth_client() is not null then
    raise insufficient_privilege;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,38));
  perform 1 from private.platform_administrators a where a.user_id=actor for share;
  if not found then raise insufficient_privilege; end if;
  select * into invite from private.workspace_invites i where i.workspace_id=wid and i.invitation_id=target for update;
  if not found then raise insufficient_privilege; end if;
  select * into account from auth.users u where u.id=member for update;
  if not found then raise insufficient_privilege; end if;
  perform 1 from private.account_approvals a where a.user_id=member for update;
  perform 1 from private.staff_invitation_deliveries d where d.invitation_id=target order by d.id for update;
  if not private.is_platform_admin() or private.is_unfinished_email_invite(invite,account) is not true then
    raise insufficient_privilege;
  end if;
  if confirmation is null or lower(trim(confirmation))<>invite.email then raise check_violation; end if;

  if invite.cancelled_at is null and invite.expires_at>clock_timestamp() then
    perform private.cancel_staff_invitation(wid,invite.email,invite.expires_at);
  elsif not private.consume_budget(actor,wid,'mutation') then
    raise sqlstate 'PT429';
  end if;
  delete from auth.users u where u.id=member;
end $$;

create function public.remove_unfinished_invitation_account(wid uuid,target uuid,member uuid,confirmation text)
returns void language sql security invoker set search_path='' as $$
  select private.remove_unfinished_invitation_account(wid,target,member,confirmation)
$$;

revoke all on function private.is_unfinished_email_invite(private.workspace_invites,auth.users),
  private.platform_unfinished_invitation_accounts(),public.platform_unfinished_invitation_accounts(),
  private.remove_unfinished_invitation_account(uuid,uuid,uuid,text),public.remove_unfinished_invitation_account(uuid,uuid,uuid,text)
  from public,anon,authenticated,service_role;
grant execute on function private.platform_unfinished_invitation_accounts(),public.platform_unfinished_invitation_accounts(),
  private.remove_unfinished_invitation_account(uuid,uuid,uuid,text),public.remove_unfinished_invitation_account(uuid,uuid,uuid,text) to authenticated;

notify pgrst,'reload schema';
