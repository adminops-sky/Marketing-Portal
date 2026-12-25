-- Run only against a disposable migrated database.
begin;
insert into auth.users(id,email,email_confirmed_at)
select ('a4100000-0000-4000-8000-00000000000'||n)::uuid,'approval-'||n||'@fixture.test',now()
from generate_series(1,4) n;
update private.account_approvals set approved_at=now()
where user_id in ('a4100000-0000-4000-8000-000000000001','a4100000-0000-4000-8000-000000000004');
insert into private.platform_administrators(user_id) values('a4100000-0000-4000-8000-000000000001');
update auth.users set banned_until=now()+interval '1 hour' where id='a4100000-0000-4000-8000-000000000004';
insert into public.organizations(id,name) values('a4200000-0000-4000-8000-000000000001','Approvals');
insert into public.workspaces(id,organization_id,name) values
 ('a4300000-0000-4000-8000-000000000001','a4200000-0000-4000-8000-000000000001','Approvals'),
 ('a4300000-0000-4000-8000-000000000002','a4200000-0000-4000-8000-000000000001','Unassigned');

-- Repeated checks in one session must follow the actor and later changes.
do $$
declare
  allowed uuid:='a4100000-0000-4000-8000-000000000001';
  pending uuid:='a4100000-0000-4000-8000-000000000002';
begin
  for i in 1..8 loop
    if private.account_is_approved(allowed) is not true or private.account_is_approved(pending) is not false
      or private.account_is_approved(null) is not false then raise exception 'Approval state crossed actors'; end if;
  end loop;
  update auth.users set banned_until=now()+interval '1 day' where id=allowed;
  if private.account_is_approved(allowed) is not false then raise exception 'Ban ignored'; end if;
  update auth.users set banned_until=null where id=allowed;
  if private.account_is_approved(allowed) is not true then raise exception 'Ban removal ignored'; end if;
  update auth.users set deleted_at=now() where id=allowed;
  if private.account_is_approved(allowed) is not false then raise exception 'Deletion ignored'; end if;
  update auth.users set deleted_at=null where id=allowed;
  if private.account_is_approved('a4100000-0000-4000-8000-000000000004') then
    raise exception 'Disabled account retained an approved authorization state';
  end if;
end $$;

set local role authenticated;
do $$
declare
  wid uuid:='a4300000-0000-4000-8000-000000000001';
  other uuid:='a4300000-0000-4000-8000-000000000002';
  pending uuid:='a4100000-0000-4000-8000-000000000002';
  unassigned uuid:='a4100000-0000-4000-8000-000000000003';
  code text;
begin
  perform set_config('request.jwt.claim.sub','a4100000-0000-4000-8000-000000000001',true);
  code:=public.issue_staff_invitation(wid,'approval-2@fixture.test','member',null,'Invitee','',null,false);
  if (select count(*) from public.pending_account_workspace_options(array[pending,unassigned]))<>1 then
    raise exception 'Approver received an unassigned or foreign option';
  end if;
  begin
    perform public.approve_workspace_account(other,pending);
    raise exception 'Accepted a workspace outside the recorded assignment';
  exception when insufficient_privilege then null; end;
  begin
    perform public.approve_workspace_account(wid,unassigned);
    raise exception 'Approved an account without a workspace assignment';
  exception when insufficient_privilege then null; end;
  begin
    perform public.approve_account(unassigned);
    raise exception 'Legacy approval bypassed workspace assignment';
  exception when insufficient_privilege then null; end;
  perform public.approve_workspace_account(wid,pending);
  perform public.approve_workspace_account(wid,pending);
  if exists(select 1 from public.workspace_members where workspace_id=wid and user_id=pending) then
    raise exception 'Approval activated an invitation without redemption';
  end if;
  perform set_config('request.jwt.claim.sub',pending::text,true);
  if public.redeem_workspace_invite(code)<>wid then raise exception 'Validated invite did not activate its workspace'; end if;
end $$;
rollback;
