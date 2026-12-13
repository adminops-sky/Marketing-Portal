-- Run against an isolated database with the migrations applied.
begin;
insert into auth.users(id,email,email_confirmed_at) select ('81000000-0000-4000-8000-00000000000'||n)::uuid,
  'role-'||n||'@fixture.test',now() from generate_series(1,5) n;
update private.account_approvals set approved_at=now() where user_id::text like '81000000-0000-4000-8000-00000000000_' and user_id<>'81000000-0000-4000-8000-000000000005';
insert into private.platform_administrators(user_id) values ('81000000-0000-4000-8000-000000000001');
insert into public.organizations(id,name) values('82000000-0000-4000-8000-000000000001','Roles');
insert into public.workspaces(id,organization_id,name)
  values('83000000-0000-4000-8000-000000000001','82000000-0000-4000-8000-000000000001','Roles');
insert into public.workspace_members(workspace_id,user_id,role) values
 ('83000000-0000-4000-8000-000000000001','81000000-0000-4000-8000-000000000002','admin'),
 ('83000000-0000-4000-8000-000000000001','81000000-0000-4000-8000-000000000003','owner'),
 ('83000000-0000-4000-8000-000000000001','81000000-0000-4000-8000-000000000004','lead'),
 ('83000000-0000-4000-8000-000000000001','81000000-0000-4000-8000-000000000005','member');
insert into private.workspace_feature_overrides(workspace_id,user_id,settings)
 values('83000000-0000-4000-8000-000000000001','81000000-0000-4000-8000-000000000002','{"staff":true}');
insert into private.workspace_member_section_levels(workspace_id,user_id,levels)
 values('83000000-0000-4000-8000-000000000001','81000000-0000-4000-8000-000000000002','{"staff":"view"}');
update public.workspace_members set access_level='view' where user_id='81000000-0000-4000-8000-000000000002';
set local role authenticated;
do $$
declare
  wid uuid:='83000000-0000-4000-8000-000000000001';
  actor uuid:='81000000-0000-4000-8000-000000000001';
  target uuid:='81000000-0000-4000-8000-000000000002';
  owner_id uuid:='81000000-0000-4000-8000-000000000003';
begin
  perform set_config('request.jwt.claim.sub',target::text,true);
  begin
    perform public.create_workspace_invite(wid,'blocked@fixture.test','member');
    raise exception 'View-only admin issued an invitation';
  exception when insufficient_privilege then null; end;
  begin
    perform public.update_workspace_member_role(wid,'81000000-0000-4000-8000-000000000004','member');
    raise exception 'View-only admin changed a role via Team';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  begin
    perform public.update_staff_access(wid,target,'super_admin',null);
    raise exception 'Workspace owner granted platform access';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',actor::text,true);
  begin
    perform public.revoke_platform_administrator(actor,'role-1@fixture.test');
    raise exception 'Last administrator revoked self';
  exception when insufficient_privilege then null; end;
  begin
    perform public.update_staff_access(wid,owner_id,'super_admin',null);
    raise exception 'Owner protection bypassed';
  exception when insufficient_privilege then null; end;
  begin
    perform public.update_staff_access(wid,'81000000-0000-4000-8000-000000000005','super_admin',null);
    raise exception 'Unapproved user promoted';
  exception when insufficient_privilege then null; end;
  begin
    perform public.update_staff_access(wid,target,'owner',null);
    raise exception 'Direct owner promotion bypassed transfer';
  exception when insufficient_privilege then null; end;
  begin
    perform public.update_workspace_member_role(wid,owner_id,'member');
    raise exception 'Owner demoted through Team';
  exception when insufficient_privilege then null; end;
  perform public.update_staff_access(wid,target,'super_admin',null);
  if not exists(select 1 from public.workspace_member_profiles(wid,array[target]) where member_role='super_admin')
    then raise exception 'Profile does not show granted role'; end if;
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  begin
    perform public.set_member_department(wid,target,null);
    raise exception 'Owner modified a Super Admin department';
  exception when insufficient_privilege then null; end;
  begin
    perform public.save_staff_section_access(wid,target,'{}','{"staff":"view"}');
    raise exception 'Workspace permissions edited for a platform administrator';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',actor::text,true);
  perform public.set_member_department(wid,'81000000-0000-4000-8000-000000000004',null);
  perform public.revoke_platform_administrator(target,'role-2@fixture.test');
  perform set_config('request.jwt.claim.sub',target::text,true);
  if public.is_platform_admin() or not exists(select 1 from public.workspace_members where workspace_id=wid
      and user_id=target and role='member' and custom_role_id is null and access_level='full')
    then raise exception 'Revocation did not restore Member'; end if;
  perform set_config('request.jwt.claim.sub',actor::text,true);
  perform public.edit_platform_user(wid,'81000000-0000-4000-8000-000000000004','Lead','','super_admin',null);
  if not exists(select 1 from public.platform_user_accounts(wid) where member_id='81000000-0000-4000-8000-000000000004' and member_role='super_admin')
    then raise exception 'Platform editor did not grant access'; end if;
end $$;
reset role;
do $$ begin
 if exists(select 1 from private.workspace_feature_overrides where user_id='81000000-0000-4000-8000-000000000002')
   or exists(select 1 from private.workspace_member_section_levels where user_id='81000000-0000-4000-8000-000000000002')
   then raise exception 'Removed role retained overrides'; end if;
end $$;
rollback;
