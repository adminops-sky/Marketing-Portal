-- One rule for who manages whom, and invitations that work for everybody who may send them.
-- 1. Only an Owner or Super Admin adds, invites, removes or deletes an Admin or Managing director.
-- 2. The Owner can delete an account and move a person. A Managing director invites and removes staff, but no longer deletes or moves them.
-- 3. A valid invitation is the approval of a new account. Somebody who registers alone still waits for one.
-- 4. Whoever may invite for a role may also send the setup email again.
-- 5. A block for one person wins over "Allow" on their role.
set local lock_timeout='4s';

create or replace function pg_temp.patch(fn regprocedure,before_text text,after_text text) returns void language plpgsql as $$
declare body text:=pg_get_functiondef(fn);
begin
  if (length(body)-length(replace(body,before_text,'')))/length(before_text)<>1 then raise exception '% changed near: %',fn,left(before_text,80); end if;
  execute replace(body,before_text,after_text);
end $$;

-- 1. This rule also decides who may see, cancel and renew an invitation. An open invitation for an Admin or Managing director
-- that an Admin or Managing director sent stops working.
select pg_temp.patch('private.can_manage_member_role(uuid,uuid,text)',
  $q$and (m.role='owner' or target_role<>'owner')
        and (m.role<>'md' or target_role<>'admin')$q$,
  $q$and (m.role='owner' or target_role not in ('owner','admin','md'))$q$);
select pg_temp.patch('private.delete_staff_account(uuid,uuid,text)',
  $q$if private.can_manage_member_lifecycle(wid) is not true or coalesce(caller_role,'') not in ('owner','admin','md')
    or target_role is null or (caller_role='md' and target_role in ('owner','admin','md'))
    or (caller_role='admin' and target_role in ('owner','md'))
    then$q$,
  $q$if private.can_manage_member_lifecycle(wid) is not true or target_role is null
    or private.can_manage_member_role(wid,actor,target_role) is not true
    then$q$);
select pg_temp.patch('private.delete_staff_account(uuid,uuid,text)',$q$
  select case when private.is_platform_admin() then 'owner' else (select m.role from public.workspace_members m
    where m.workspace_id=wid and m.user_id=actor) end into caller_role;$q$,'');
select pg_temp.patch('private.delete_staff_account(uuid,uuid,text)',$q$
  caller_role text;$q$,'');
select pg_temp.patch('private.platform_user_accounts(uuid)',
  $q$and u.id<>actor and d.member_role<>'owner'
        and (caller<>'admin' or d.member_role<>'md')
        and (caller<>'admin' or d.member_role<>'admin' or (
          not private.account_has_other_workspace_data(wid,u.id,u.email)
          and not exists(select 1 from public.organization_members org
            join public.workspaces current_workspace on current_workspace.id=wid
            where org.user_id=u.id and (org.role='owner' or org.organization_id<>current_workspace.organization_id))
        )) end$q$,
  $q$and u.id<>actor and d.member_role not in ('owner','admin','md') end$q$);

-- 2. Creating a workspace keeps its own rule, so this one no longer borrows it.
create or replace function private.can_manage_member_lifecycle(wid uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select private.current_account_is_approved() and private.oauth_client() is null and (private.is_platform_admin() or
    exists(select 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=auth.uid()
      and m.role in ('owner','admin') and private.can_manage_workspace_feature(wid,'staff')))
$$;
select pg_temp.patch('public.move_workspace_member(uuid,uuid,uuid)',
  $q$(target.role in ('admin','md') and not private.is_platform_admin())$q$,
  $q$private.can_manage_member_role(wid,auth.uid(),target.role) is not true$q$);
-- Everybody owns their private demo workspace. It is no place to move a colleague to.
select pg_temp.patch('public.move_workspace_member(uuid,uuid,uuid)','if wid=destination or',
  'if wid=destination or exists(select from private.workspace_demos d where d.workspace_id=destination) or');
select pg_temp.patch('public.member_move_destinations(uuid)','and private.can_manage_member_lifecycle(w.id) order by',
  'and private.can_manage_member_lifecycle(w.id)
    and not exists(select from private.workspace_demos d where d.workspace_id=w.id) order by');

-- 3. The check above this line has already proved that the inviter may give this role today.
select pg_temp.patch('public.redeem_workspace_invite(text)',$q$
    if not private.is_platform_admin_actor(invitation.invited_by) then raise sqlstate 'PT403'; end if;$q$,'');

-- 4. The queue refused everybody but the original inviter, after the old link had already stopped working.
select pg_temp.patch('private.claim_staff_invitation_deliveries()',
  $q$and (private.is_platform_admin_actor(d.requested_by)
          or (d.requested_by=i.invited_by and not i.grants_platform_admin))$q$,
  $q$and private.can_manage_member_role(i.workspace_id,d.requested_by,
          case when i.grants_platform_admin then 'super_admin' else i.member_role end)$q$);
select pg_temp.patch('private.manage_pending_invitation(uuid,uuid,timestamptz,text)',$q$
   -- The existing queue rechecks that the requester is the issuer or a platform administrator.
   if invite.invited_by<>auth.uid() and not private.is_platform_admin() then raise insufficient_privilege; end if;$q$,'');
select pg_temp.patch('private.platform_pending_invitations(uuid,text,text,integer,integer)',
  $q$private.invitation_issuer_valid(i) and (private.is_platform_admin() or i.invited_by=auth.uid()),$q$,
  $q$private.invitation_issuer_valid(i),$q$);

-- 5. An Admin can always read a section, so a block limits an Admin to viewing.
select pg_temp.patch('private.ungrouped_workspace_feature(uuid,uuid,text)',$q$
        else coalesce((b.section_access$q$,$q$
        when (o.settings->>feature_name)='false' then false
        else coalesce((b.section_access$q$);
