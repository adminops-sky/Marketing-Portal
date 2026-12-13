begin;
set local lock_timeout='5s';

-- The token digest changes on resend and must never be sent to the browser.
alter table private.workspace_invites add column invitation_id uuid not null default gen_random_uuid() unique;
create table private.hidden_invitations (
  invitation_id uuid references private.workspace_invites(invitation_id) on delete cascade,
  viewer uuid references auth.users(id) on delete cascade,
  hidden_at timestamptz not null default now(),
  primary key (viewer,invitation_id)
);
alter table private.hidden_invitations enable row level security;
revoke all on private.hidden_invitations from public,anon,authenticated,service_role;

drop function public.staff_invitation_lifecycle(uuid);
drop function private.staff_invitation_lifecycle(uuid);
create function private.staff_invitation_lifecycle(wid uuid)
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
      coalesce(private.personnel_role(i.workspace_id),'') in ('owner','admin')
      or (i.invited_by=(select auth.uid()) and exists(
        select 1 from public.workspace_members actor where actor.workspace_id=i.workspace_id and actor.user_id=i.invited_by
          and actor.role in ('md','head','lead') and private.can_use_workspace_feature(actor.workspace_id,'team')
      ))
    )))
    and not exists(select 1 from private.hidden_invitations h
      where h.viewer=(select auth.uid()) and h.invitation_id=i.invitation_id)
  order by 8 desc,i.digest limit 100
$$;

create function public.staff_invitation_lifecycle(wid uuid)
returns table(workspace_id uuid,workspace_name text,email text,display_name text,member_role text,department_code text,
  status text,updated_at timestamptz,expires_at timestamptz,reports_to uuid,supervisor_name text,can_cancel boolean,inviter_name text,invitation_id uuid)
language sql stable security invoker set search_path='' as $$
  select * from private.staff_invitation_lifecycle(wid)
$$;

create function private.hide_staff_invitation(wid uuid, target uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
  if not exists(
    select 1 from private.staff_invitation_lifecycle(wid) i
    where i.invitation_id=target and i.status in ('accepted','expired','cancelled')
  ) then raise insufficient_privilege; end if;

  insert into private.hidden_invitations(invitation_id,viewer)
    select i.invitation_id,auth.uid() from private.workspace_invites i
    where i.invitation_id=target and (wid is null or i.workspace_id=wid)
      and (i.consumed_at is not null or i.cancelled_at is not null or i.expires_at<=statement_timestamp())
    for update
    on conflict do nothing;
  if not found then raise insufficient_privilege; end if;
end $$;

create function public.hide_staff_invitation(wid uuid, target uuid)
returns void language sql security invoker set search_path='' as $$
  select private.hide_staff_invitation(wid,target)
$$;

revoke all on function private.staff_invitation_lifecycle(uuid),public.staff_invitation_lifecycle(uuid),
  private.hide_staff_invitation(uuid,uuid),public.hide_staff_invitation(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function private.staff_invitation_lifecycle(uuid),public.staff_invitation_lifecycle(uuid),
  private.hide_staff_invitation(uuid,uuid),public.hide_staff_invitation(uuid,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
