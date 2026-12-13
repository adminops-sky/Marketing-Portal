-- Run against an isolated database after applying migrations.
begin;
insert into auth.users(id,email,email_confirmed_at) values
  ('c1000000-0000-4000-8000-000000000001','admin@role-fixture.test',now()),
  ('c1000000-0000-4000-8000-000000000002','platform@role-fixture.test',now()),
  ('c1000000-0000-4000-8000-000000000003','supervisor@role-fixture.test',now());
update private.account_approvals set approved_at=now() where user_id::text like 'c1000000-%';
insert into public.organizations(id,name) values('c2000000-0000-4000-8000-000000000001','Role fixture');
insert into public.workspaces(id,organization_id,name)
values('c3000000-0000-4000-8000-000000000001','c2000000-0000-4000-8000-000000000001','Role fixture');
insert into public.workspace_departments(workspace_id,code,name)
values('c3000000-0000-4000-8000-000000000001','QA','Quality');
insert into public.workspace_members(workspace_id,user_id,role,department_code) values
  ('c3000000-0000-4000-8000-000000000001','c1000000-0000-4000-8000-000000000001','admin',null),
  ('c3000000-0000-4000-8000-000000000001','c1000000-0000-4000-8000-000000000002','member','QA'),
  ('c3000000-0000-4000-8000-000000000001','c1000000-0000-4000-8000-000000000003','owner',null);

do $$
declare
  wid uuid := 'c3000000-0000-4000-8000-000000000001';
  workspace_admin uuid := 'c1000000-0000-4000-8000-000000000001';
  platform_admin uuid := 'c1000000-0000-4000-8000-000000000002';
  supervisor uuid := 'c1000000-0000-4000-8000-000000000003';
begin
  begin
    update public.workspace_members set department_code='QA' where workspace_id=wid and user_id=workspace_admin;
    raise exception 'Admin department was accepted';
  exception when check_violation then null; end;
  insert into private.platform_administrators(user_id) values(platform_admin),(supervisor);
  if exists(select 1 from public.workspace_members where workspace_id=wid and user_id=platform_admin and department_code is not null)
    then raise exception 'Super Admin promotion retained a department'; end if;
  begin
    insert into private.workspace_staff_settings(workspace_id,user_id,reports_to) values(wid,platform_admin,workspace_admin);
    raise exception 'Workspace Admin became the supervisor of a Super Admin';
  exception when foreign_key_violation then null; end;
  insert into private.workspace_staff_settings(workspace_id,user_id,reports_to) values(wid,platform_admin,supervisor);
  begin
    insert into private.workspace_staff_settings(workspace_id,user_id,reports_to) values(wid,supervisor,platform_admin);
    raise exception 'Cyclic Super Admin reporting was accepted';
  exception when check_violation then null; end;
end $$;
rollback;
