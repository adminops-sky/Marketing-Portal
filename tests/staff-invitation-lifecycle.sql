-- Run after replaying migrations in a scratch database.
begin;
insert into auth.users(id,email,email_confirmed_at,invited_at) values
 ('81000000-0000-4000-8000-000000000001','platform-one@fixture.test',now(),null),
 ('81000000-0000-4000-8000-000000000002','platform-two@fixture.test',now(),null),
 ('81000000-0000-4000-8000-000000000003','owner@fixture.test',now(),null),
 ('81000000-0000-4000-8000-000000000004','lead@fixture.test',now(),null),
 ('81000000-0000-4000-8000-000000000005','new-user@fixture.test',now(),now()),
 ('81000000-0000-4000-8000-000000000006','unconfirmed-admin@fixture.test',null,null);
update private.account_approvals set approved_at=now() where user_id in
 ('81000000-0000-4000-8000-000000000001','81000000-0000-4000-8000-000000000002',
  '81000000-0000-4000-8000-000000000003','81000000-0000-4000-8000-000000000004');
insert into private.platform_administrators(user_id) values
 ('81000000-0000-4000-8000-000000000001'),('81000000-0000-4000-8000-000000000002');
insert into public.organizations(id,name) values('82000000-0000-4000-8000-000000000001','Lifecycle test');
insert into public.workspaces(id,organization_id,name)
  values('83000000-0000-4000-8000-000000000001','82000000-0000-4000-8000-000000000001','Lifecycle workspace');
insert into public.organization_members(organization_id,user_id,role)
  values('82000000-0000-4000-8000-000000000001','81000000-0000-4000-8000-000000000003','owner');
insert into public.workspace_members(workspace_id,user_id,role) values
 ('83000000-0000-4000-8000-000000000001','81000000-0000-4000-8000-000000000002','admin'),
 ('83000000-0000-4000-8000-000000000001','81000000-0000-4000-8000-000000000003','owner'),
 ('83000000-0000-4000-8000-000000000001','81000000-0000-4000-8000-000000000004','lead');

-- A delegated invitation from an older onboarding flow can only be cancelled by an authorized manager.
insert into private.workspace_invites(digest,workspace_id,email,member_role,invited_by,expires_at)
values (sha256(convert_to(repeat('a',64),'UTF8')),'83000000-0000-4000-8000-000000000001','cancel@fixture.test',
 'member','81000000-0000-4000-8000-000000000004',statement_timestamp()+interval '30 minutes');

set local role authenticated;
set local request.jwt.claim.sub='81000000-0000-4000-8000-000000000004';
do $$
declare wid uuid:='83000000-0000-4000-8000-000000000001'; expiry timestamptz;
begin
  select i.expires_at into expiry from public.staff_invitation_lifecycle(wid) i where i.email='cancel@fixture.test' and not i.can_cancel;
  if not found then raise exception 'Lead cannot see their own pending invitation'; end if;
  begin
    perform public.hide_staff_invitation(wid,(select invitation_id from public.staff_invitation_lifecycle(wid) where email='cancel@fixture.test'));
    raise exception 'Pending invitation was hidden';
  exception when insufficient_privilege then null; end;
  begin
    perform public.cancel_staff_invitation(wid,'cancel@fixture.test',expiry);
    raise exception 'Lead cancelled an invitation';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub','81000000-0000-4000-8000-000000000003',true);
  perform public.cancel_staff_invitation(wid,'cancel@fixture.test',expiry);
  perform set_config('request.jwt.claim.sub','81000000-0000-4000-8000-000000000004',true);
  if not exists(select 1 from public.staff_invitation_lifecycle(wid) i where i.email='cancel@fixture.test' and i.status='cancelled' and not i.can_cancel)
    then raise exception 'Cancelled invitation did not reach its terminal state'; end if;
  perform public.hide_staff_invitation(wid,(select invitation_id from public.staff_invitation_lifecycle(wid) where email='cancel@fixture.test'));
  if exists(select 1 from public.staff_invitation_lifecycle(wid) where email='cancel@fixture.test')
    then raise exception 'Hidden entry is still visible'; end if;
  perform set_config('request.jwt.claim.sub','81000000-0000-4000-8000-000000000003',true);
  if not exists(select 1 from public.staff_invitation_lifecycle(wid) where email='cancel@fixture.test' and status='cancelled')
    then raise exception 'Hiding an entry affected another viewer'; end if;
end $$;
reset role;
do $$ begin
  if public.staff_invitation_link_status(repeat('a',64)) is distinct from 'cancelled'
    or public.staff_invitation_active(repeat('a',64)) then raise exception 'Cancelled link is still active'; end if;
end $$;

set local role authenticated;
set local request.jwt.claim.sub='81000000-0000-4000-8000-000000000001';
do $$
declare
  wid uuid:='83000000-0000-4000-8000-000000000001';
  other_admin uuid:='81000000-0000-4000-8000-000000000002';
  former_owner uuid:='81000000-0000-4000-8000-000000000003';
  successor uuid:='81000000-0000-4000-8000-000000000004';
  invite text;
  unconfirmed_invite text;
  private_invite_email text:='platform-two@fixture.test';
begin
  perform public.revoke_platform_administrator(other_admin,'platform-two@fixture.test');
  perform set_config('request.jwt.claim.sub',other_admin::text,true);
  if public.is_platform_admin() then raise exception 'Revoked account still has platform access'; end if;
  if not exists(select 1 from public.workspace_members where workspace_id=wid and user_id=other_admin)
    then raise exception 'Revocation removed an existing workspace membership'; end if;

  perform set_config('request.jwt.claim.sub',former_owner::text,true);
  begin
    perform public.issue_staff_invitation(wid,private_invite_email,'super_admin',null,'Returning admin','',null,false);
    raise exception 'Workspace owner issued a Super Admin invitation';
  exception when insufficient_privilege then null; end;

  perform set_config('request.jwt.claim.sub','81000000-0000-4000-8000-000000000001',true);
  invite:=public.issue_staff_invitation(wid,private_invite_email,'super_admin',null,'Returning admin','',null,false);
  unconfirmed_invite:=public.issue_staff_invitation(wid,'unconfirmed-admin@fixture.test','super_admin',null,'Unconfirmed admin','',null,false);
  if length(invite) is distinct from 64 or not exists(
    select 1 from public.staff_invitation_lifecycle(wid)
    where email=private_invite_email and status='pending' and expires_at=statement_timestamp()+interval '48 hours'
  ) then raise exception 'Super Admin private link did not use the standard code lifetime'; end if;
  perform set_config('request.jwt.claim.sub',former_owner::text,true);
  begin
    perform public.redeem_workspace_invite(invite);
    raise exception 'A different verified account redeemed the Super Admin invitation';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub','81000000-0000-4000-8000-000000000006',true);
  begin
    perform public.redeem_workspace_invite(unconfirmed_invite);
    raise exception 'An unconfirmed email redeemed the Super Admin invitation';
  exception when insufficient_privilege then null; end;

  perform set_config('request.jwt.claim.sub',other_admin::text,true);
  if public.redeem_workspace_invite(invite) is distinct from wid then raise exception 'Existing account could not accept restored platform access'; end if;
  if not public.is_platform_admin() then raise exception 'Invitation did not restore platform authority'; end if;
  begin
    perform public.redeem_workspace_invite(invite);
    raise exception 'Super Admin invitation could be reused';
  exception when insufficient_privilege then null; end;

  begin
    perform public.remove_workspace_staff(wid,former_owner);
    raise exception 'Legacy removal bypassed workspace owner continuity';
  exception when sqlstate 'PT412' then null; end;
  perform public.remove_workspace_access(wid,former_owner,successor);
  if not exists(select 1 from public.workspace_members where workspace_id=wid and user_id=successor and role='owner')
    or not exists(select 1 from public.platform_recoverable_accounts() where member_id=former_owner and not has_workspace) then
    raise exception 'Owner removal lost the preserved account or did not transfer ownership'; end if;

  invite:=public.issue_staff_invitation(wid,'new-user@fixture.test','member',null,'New hire','',null,true);
  perform set_config('portal_lifecycle.invite',invite,true);
  perform set_config('request.jwt.claim.sub','81000000-0000-4000-8000-000000000005',true);
  perform set_config('request.path','/rpc/staff_invitation_recipient',true);
  perform public.check_account_approval_request();
  if (public.staff_invitation_recipient(invite)->>'needsPassword')::boolean is distinct from true
    then raise exception 'First-time invite did not require password setup'; end if;
  begin
    perform public.redeem_workspace_invite(invite);
    raise exception 'Passwordless invite activated a workspace membership';
  exception when sqlstate 'PT422' then null; end;
end $$;
reset role;
update auth.users set encrypted_password='fixture' where id='81000000-0000-4000-8000-000000000005';
set local role authenticated;
do $$ begin
  if public.redeem_workspace_invite(current_setting('portal_lifecycle.invite')) is distinct from '83000000-0000-4000-8000-000000000001'::uuid
    then raise exception 'Verified user could not join after setting a password'; end if;
end $$;
reset role;

-- The invited name becomes the name of the account. A name somebody chose stays.
do $$ begin
  if (select raw_user_meta_data->>'display_name' from auth.users where id='81000000-0000-4000-8000-000000000005') is distinct from 'New hire'
    then raise exception 'The account did not take the name of the invitation'; end if;
end $$;
insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data) values
 ('81000000-0000-4000-8000-000000000007','named@fixture.test',now(),'{"display_name":"My own name"}'),
 ('81000000-0000-4000-8000-000000000008','waiting@fixture.test',now(),null),
 ('81000000-0000-4000-8000-000000000009','left@fixture.test',now(),null);
-- What accepting does at its end: the invitation is used.
create function pg_temp.accepts(person text,name text) returns void language sql as $$
  insert into private.workspace_invites(digest,workspace_id,email,member_role,invited_by,expires_at,display_name)
    values(sha256(convert_to(person||name,'UTF8')),'83000000-0000-4000-8000-000000000001',person,'member','81000000-0000-4000-8000-000000000001',now()+interval '1 day',name);
  update private.workspace_invites set consumed_at=now() where digest=sha256(convert_to(person||name,'UTF8'));
$$;
select pg_temp.accepts('named@fixture.test','Name of the invitation');
insert into public.workspace_members(workspace_id,user_id,role) values('83000000-0000-4000-8000-000000000001','81000000-0000-4000-8000-000000000007','member');
update private.account_approvals set approved_at=now() where user_id in ('81000000-0000-4000-8000-000000000007','81000000-0000-4000-8000-000000000009');
-- This person created a task, and owned an organization whose only workspace is gone.
insert into public.projects(id,workspace_id,name) values('84000000-0000-4000-8000-000000000001','83000000-0000-4000-8000-000000000001','Project');
insert into public.tasks(id,workspace_id,project_id,title,created_by)
  values('85000000-0000-4000-8000-000000000001','83000000-0000-4000-8000-000000000001','84000000-0000-4000-8000-000000000001','Old task','81000000-0000-4000-8000-000000000009');
insert into public.organizations(id,name) values('82000000-0000-4000-8000-000000000009','Gone');
insert into public.organization_members(organization_id,user_id,role) values('82000000-0000-4000-8000-000000000009','81000000-0000-4000-8000-000000000009','owner');
do $$ begin
  if (select raw_user_meta_data->>'display_name' from auth.users where id='81000000-0000-4000-8000-000000000007') is distinct from 'My own name'
    then raise exception 'A chosen name was replaced'; end if;
end $$;
-- An email address is no name, whether a form filled it in or it is on the account already.
insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data) values
 ('81000000-0000-4000-8000-000000000010','sara@fixture.test',now(),null),
 ('81000000-0000-4000-8000-000000000011','omar@fixture.test',now(),'{"display_name":"omar@fixture.test"}'),
 ('81000000-0000-4000-8000-000000000012','hana@fixture.test',now(),'{"display_name":"hana"}');
select pg_temp.accepts('sara@fixture.test','sara@fixture.test'),pg_temp.accepts('omar@fixture.test','Omar Adel'),pg_temp.accepts('hana@fixture.test','Hana Samy');
do $$ begin
  if (select raw_user_meta_data->>'display_name' from auth.users where id='81000000-0000-4000-8000-000000000010') is not null
    or (select raw_user_meta_data->>'display_name' from auth.users where id='81000000-0000-4000-8000-000000000011')<>'Omar Adel'
    or (select raw_user_meta_data->>'display_name' from auth.users where id='81000000-0000-4000-8000-000000000012')<>'Hana Samy' then raise exception 'An email address is a name'; end if;
end $$;

-- Whoever has an open invitation needs no decision, so only the other person is announced.
insert into private.workspace_invites(digest,workspace_id,email,member_role,invited_by,expires_at)
  values(sha256(convert_to('open invitation','UTF8')),'83000000-0000-4000-8000-000000000001','invited.now@fixture.test','member','81000000-0000-4000-8000-000000000001',now()+interval '1 day');
insert into auth.users(id,email,email_confirmed_at) values('81000000-0000-4000-8000-000000000013','invited.now@fixture.test',now());
do $$ begin
  if exists(select 1 from private.portal_notification_events where area='account' and action='requested' and subject_id='81000000-0000-4000-8000-000000000013')
    or not exists(select 1 from private.portal_notification_events where area='account' and action='requested' and subject_id='81000000-0000-4000-8000-000000000008')
    then raise exception 'The wrong people are announced as waiting'; end if;
end $$;
-- Once the invitation ends unused, somebody has to decide. The daily job says so once, and only about people who confirmed their email.
insert into private.workspace_invites(digest,workspace_id,email,member_role,invited_by,expires_at)
  values(sha256(convert_to('never opened','UTF8')),'83000000-0000-4000-8000-000000000001','never.opened@fixture.test','member','81000000-0000-4000-8000-000000000001',now()+interval '1 day');
insert into auth.users(id,email) values('81000000-0000-4000-8000-000000000014','never.opened@fixture.test');
do $$ declare told text:='select coalesce(string_agg(right(subject_id::text,2),'','' order by subject_id),''nobody'') from private.portal_notification_events where area=''account'' and action=''requested'' and right(subject_id::text,2) in (''13'',''14'')'; got text; begin
  perform private.inbox_reminders(); execute told into got;
  if got<>'nobody' then raise exception 'Announced although the invitation is open: %',got; end if;
  begin
    update private.workspace_invites set expires_at=now()-interval '1 minute' where email in ('invited.now@fixture.test','never.opened@fixture.test');
    perform private.inbox_reminders(); perform private.inbox_reminders(); execute told into got;
    if got<>'13' then raise exception 'Announced after the invitation ended: %',got; end if;
    if not exists(select from private.portal_notification_recipients x join private.portal_notification_events e on e.id=x.event_id
      where e.subject_id='81000000-0000-4000-8000-000000000013' and x.user_id='81000000-0000-4000-8000-000000000001') then raise exception 'No Super Admin was told'; end if;
    raise sqlstate 'PT499';
  exception when sqlstate 'PT499' then null; end;
end $$;

-- Only a Super Admin deletes an account without a workspace, and never one that is in use. Declining a request does the same.
set local role authenticated;
create function pg_temp.refused(person text,email text) returns boolean language plpgsql as $$
begin
  perform public.delete_platform_user(null,('81000000-0000-4000-8000-00000000000'||person)::uuid,email);
  return false;
exception when insufficient_privilege or check_violation then return true; end $$;
create function pg_temp.not_declined(person text,email text) returns boolean language plpgsql as $$
begin
  perform public.decline_account_request(('81000000-0000-4000-8000-0000000000'||person)::uuid,email);
  return false;
exception when insufficient_privilege then return true; end $$;
do $$ begin
  perform set_config('request.jwt.claim.sub','81000000-0000-4000-8000-000000000004',true);
  if not pg_temp.refused('9','left@fixture.test') or not pg_temp.not_declined('08','waiting@fixture.test') then raise exception 'A team lead deleted an account'; end if;
  perform set_config('request.jwt.claim.sub','81000000-0000-4000-8000-000000000001',true);
  if not pg_temp.refused('7','named@fixture.test') then raise exception 'An account with a workspace was deleted from this list'; end if;
  -- An old page can show somebody who was approved in the meantime. A Super Admin always was.
  if not pg_temp.not_declined('09','left@fixture.test') then raise exception 'An approved account was declined'; end if;
  if pg_temp.not_declined('13','invited.now@fixture.test') or pg_temp.not_declined('08','waiting@fixture.test') then raise exception 'A request was not declined'; end if;
  if exists(select 1 from public.pending_account_approvals(0,100) where email in ('waiting@fixture.test','invited.now@fixture.test'))
    then raise exception 'A declined request is still listed'; end if;
  if not pg_temp.refused('9','other@fixture.test') then raise exception 'The email address was not checked'; end if;
  if not exists(select 1 from public.platform_recoverable_accounts() where email='left@fixture.test') then raise exception 'The account is not in the list'; end if;
  perform public.delete_platform_user(null,'81000000-0000-4000-8000-000000000009','left@fixture.test');
  if exists(select 1 from public.platform_recoverable_accounts() where email='left@fixture.test') then raise exception 'The account was not deleted'; end if;
end $$;
reset role;
do $$ begin
  if (select created_by from public.tasks where id='85000000-0000-4000-8000-000000000001') is not null
    or not exists(select 1 from private.management_task_history where task_id='85000000-0000-4000-8000-000000000001' and creator is null) then raise exception 'The task or its history went with the account'; end if;
end $$;
rollback;
