set local lock_timeout='5s';

-- Historical invitations have no trustworthy initial issue date. Never infer it from expiry.
alter table private.workspace_invites add column first_issued_at timestamptz;
alter table private.workspace_invites alter column first_issued_at set default statement_timestamp();
create index pending_staff_by_workspace on private.workspace_invites(workspace_id,expires_at desc,invitation_id)
 where cancelled_at is null and consumed_at is null;

create function private.platform_pending_invitations(wid uuid,stage text,search_text text,page_number integer)
returns table(invitation_id uuid,workspace_id uuid,workspace_name text,email text,member_role text,invited_at timestamptz,
 expires_at timestamptz,onboarding text,delivery text,can_resend boolean)
language sql stable security definer set search_path='' as $$
  select i.invitation_id,w.id,w.name,i.email,case when i.grants_platform_admin then 'super_admin' else i.member_role end,
    i.first_issued_at,i.expires_at,s.onboarding,s.delivery,
    private.invitation_issuer_valid(i) and (private.is_platform_admin() or i.invited_by=auth.uid())
  from private.workspace_invites i
  join public.workspaces w on w.id=i.workspace_id
  left join private.staff_invitation_deliveries d on d.invitation_id=i.invitation_id and d.version_digest=i.digest
  cross join lateral (
    select case when i.expires_at<=statement_timestamp() then 'expired' else 'pending' end onboarding,
      coalesce(d.status,'link') delivery
  ) s
  where private.current_account_is_approved() and private.oauth_client() is null
    and (wid is null or w.id=wid) and i.cancelled_at is null and i.consumed_at is null
    and private.can_cancel_staff_invitation(i)
    and (private.is_platform_admin() or (not i.grants_platform_admin and exists(
      select from public.workspace_members m where m.workspace_id=w.id and m.user_id=auth.uid() and m.role='admin')))
    and (stage='all' or stage=s.onboarding or (stage='failed' and s.delivery in ('failed','rate_limited')))
    and (coalesce(search_text,'')='' or strpos(lower(i.email||' '||w.name),lower(left(search_text,120)))>0)
  order by i.expires_at desc,i.invitation_id
  limit 16 offset 15*(least(greatest(page_number,1),100000)-1)
$$;
create function public.platform_pending_invitations(wid uuid,stage text,search_text text,page_number integer)
returns table(invitation_id uuid,workspace_id uuid,workspace_name text,email text,member_role text,invited_at timestamptz,
 expires_at timestamptz,onboarding text,delivery text,can_resend boolean)
language sql stable security invoker set search_path='' as $$
 select * from private.platform_pending_invitations(wid,stage,search_text,page_number)
$$;

create function private.manage_pending_invitation(wid uuid,target uuid,expected_expiry timestamptz,operation text)
returns text language plpgsql security definer set search_path='' as $$
declare invite private.workspace_invites; guarded boolean;
begin
 if not private.current_account_is_approved() or private.oauth_client() is not null or auth.uid() is null then
   raise insufficient_privilege;
 end if;
 perform pg_advisory_xact_lock(hashtextextended(wid::text,38));
 select * into invite from private.workspace_invites i where i.workspace_id=wid and i.invitation_id=target for update;
 if not found or private.can_cancel_staff_invitation(invite) is not true
   or not (private.is_platform_admin() or (not invite.grants_platform_admin and exists(
     select from public.workspace_members m where m.workspace_id=wid and m.user_id=auth.uid() and m.role='admin')))
   then raise insufficient_privilege; end if;
 if invite.consumed_at is not null then raise sqlstate 'PT410'; end if;
 if invite.cancelled_at is not null or invite.expires_at is distinct from expected_expiry then raise sqlstate 'PT409'; end if;
 if operation='resend' then
   -- The existing queue rechecks that the requester is the issuer or a platform administrator.
   if invite.invited_by<>auth.uid() and not private.is_platform_admin() then raise insufficient_privilege; end if;
   return private.rotate_staff_setup_invitation(wid,target);
 end if;
 if operation is distinct from 'cancel' then raise check_violation; end if;
 if not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429'; end if;
 insert into private.member_lifecycle_transactions(transaction_id,actor_id) values(txid_current(),auth.uid())
   on conflict do nothing returning true into guarded;
 update private.workspace_invites set cancelled_at=statement_timestamp(),cancelled_by=auth.uid(),
   expires_at=least(expires_at,statement_timestamp()) where invitation_id=target;
 if guarded then delete from private.member_lifecycle_transactions where transaction_id=txid_current(); end if;
 return 'cancelled';
end $$;
create function public.manage_pending_invitation(wid uuid,target uuid,expected_expiry timestamptz,operation text)
returns text language sql security invoker set search_path='' as $$
 select private.manage_pending_invitation(wid,target,expected_expiry,operation)
$$;
revoke all on function private.platform_pending_invitations(uuid,text,text,integer),public.platform_pending_invitations(uuid,text,text,integer),
 private.manage_pending_invitation(uuid,uuid,timestamptz,text),public.manage_pending_invitation(uuid,uuid,timestamptz,text)
 from public,anon,authenticated,service_role;
grant execute on function private.platform_pending_invitations(uuid,text,text,integer),public.platform_pending_invitations(uuid,text,text,integer),
 private.manage_pending_invitation(uuid,uuid,timestamptz,text),public.manage_pending_invitation(uuid,uuid,timestamptz,text)
 to authenticated;
notify pgrst,'reload schema';
