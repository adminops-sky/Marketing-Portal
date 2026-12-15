begin;
insert into auth.users(id,email,email_confirmed_at,created_at,invited_at) values
  ('fd010000-0000-4000-8000-000000000001','platform@setup-cleanup.test',now(),now(),null),
  ('fd010000-0000-4000-8000-000000000002','owner@setup-cleanup.test',now(),now(),null),
  ('fd010000-0000-4000-8000-000000000003','pending@setup-cleanup.test',null,now()-interval '20 minutes',now()-interval '20 minutes'),
  ('fd010000-0000-4000-8000-000000000004','verified@setup-cleanup.test',now(),now()-interval '20 minutes',now()-interval '20 minutes'),
  ('fd010000-0000-4000-8000-000000000005','existing@setup-cleanup.test',null,now()-interval '2 days',now()-interval '20 minutes');
update private.account_approvals set approved_at=now() where user_id in
  ('fd010000-0000-4000-8000-000000000001','fd010000-0000-4000-8000-000000000002');
insert into private.platform_administrators(user_id) values('fd010000-0000-4000-8000-000000000001');
insert into public.organizations(id,name) values('fd020000-0000-4000-8000-000000000001','Cleanup fixture');
insert into public.workspaces(id,organization_id,name)
values('fd030000-0000-4000-8000-000000000001','fd020000-0000-4000-8000-000000000001','Cleanup workspace');
insert into public.workspace_members(workspace_id,user_id,role)
values('fd030000-0000-4000-8000-000000000001','fd010000-0000-4000-8000-000000000002','owner');
insert into private.workspace_invites(invitation_id,digest,workspace_id,email,member_role,invited_by,email_requested_at,expires_at)
select id,sha256(convert_to(email,'UTF8')),'fd030000-0000-4000-8000-000000000001',email,'member',
  'fd010000-0000-4000-8000-000000000001',now()-interval '30 minutes',now()+interval '30 minutes'
from auth.users where email in ('pending@setup-cleanup.test','verified@setup-cleanup.test','existing@setup-cleanup.test');

set local role authenticated;
do $$
declare
  wid uuid:='fd030000-0000-4000-8000-000000000001';
  pending uuid:='fd010000-0000-4000-8000-000000000003';
  verified uuid:='fd010000-0000-4000-8000-000000000004';
begin
  perform set_config('request.jwt.claim.sub','fd010000-0000-4000-8000-000000000002',true);
  if exists(select 1 from public.platform_unfinished_invitation_accounts()) then
    raise exception 'Workspace owner saw pending auth accounts'; end if;
  begin
    perform public.remove_unfinished_invitation_account(wid,pending,pending,'pending@setup-cleanup.test');
    raise exception 'Workspace owner removed a pending auth account';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub','fd010000-0000-4000-8000-000000000001',true);
  if (select array_agg(member_id) from public.platform_unfinished_invitation_accounts()) is distinct from array[pending] then
    raise exception 'Cleanup listing included an existing or verified account'; end if;
  begin
    perform public.remove_unfinished_invitation_account(wid,verified,verified,'verified@setup-cleanup.test');
    raise exception 'Verified account was removed';
  exception when insufficient_privilege then null; end;
  begin
    perform public.remove_unfinished_invitation_account(wid,pending,pending,'wrong@setup-cleanup.test');
    raise exception 'Cleanup accepted a different confirmation email';
  exception when check_violation then null; end;
  perform public.remove_unfinished_invitation_account(wid,pending,pending,'Pending@setup-cleanup.test');
end $$;
reset role;
do $$ begin
  if exists(select 1 from auth.users where email='pending@setup-cleanup.test')
    or not exists(select 1 from private.workspace_invites where email='pending@setup-cleanup.test' and cancelled_at is not null)
    or (select count(*) from auth.users where email in ('verified@setup-cleanup.test','existing@setup-cleanup.test'))<>2
    or not exists(select 1 from private.user_events where subject_id='fd010000-0000-4000-8000-000000000003' and event_code='account_deleted')
    then raise exception 'Cleanup did not revoke, protect or audit the expected records'; end if;
end $$;
rollback;
