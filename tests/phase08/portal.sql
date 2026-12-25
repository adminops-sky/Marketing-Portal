\ir ids.sql
insert into auth.users(id,email,email_confirmed_at)
  select id,id::text||'@phase08.test',now() from unnest(array[:'admin',:'alice',:'bob']::uuid[]) id;
update private.account_approvals set approved_at=now();
insert into public.organizations(id,name) values(:'wid','Test');
insert into public.workspaces(id,organization_id,name) values(:'wid',:'wid','East'),(:'other',:'wid','West');
insert into public.workspace_members(workspace_id,user_id,role) values
  (:'wid',:'admin','admin'),(:'wid',:'alice','member'),(:'wid',:'bob','member'),(:'other',:'bob','member');
insert into public.projects(id,workspace_id,name) values(:'wid',:'wid','Legacy');
insert into public.tasks(workspace_id,project_id,created_by,assignee,title)
  values(:'wid',:'wid',:'admin',:'alice','Existing task');
