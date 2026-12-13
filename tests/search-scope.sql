-- Run against an isolated migrated database using an ordinary authenticated account.
begin;
insert into auth.users(id,email,email_confirmed_at) values
 ('c7100000-0000-4000-8000-000000000001','search@fixture.test',now()),
 ('c7100000-0000-4000-8000-000000000002','foreign@search-fixture.test',now());
update private.account_approvals set approved_at=now() where user_id::text like 'c7100000-%';
insert into public.organizations(id,name) values('c7200000-0000-4000-8000-000000000001','Search test');
insert into public.workspaces(id,organization_id,name) values
 ('c7300000-0000-4000-8000-000000000001','c7200000-0000-4000-8000-000000000001','Search'),
 ('c7300000-0000-4000-8000-000000000002','c7200000-0000-4000-8000-000000000001','Private');
insert into public.workspace_members(workspace_id,user_id,role) values
 ('c7300000-0000-4000-8000-000000000001','c7100000-0000-4000-8000-000000000001','member'),
 ('c7300000-0000-4000-8000-000000000001','c7100000-0000-4000-8000-000000000002','member'),
 ('c7300000-0000-4000-8000-000000000002','c7100000-0000-4000-8000-000000000002','owner');
insert into public.projects(id,workspace_id,name) values
 ('c7400000-0000-4000-8000-000000000001','c7300000-0000-4000-8000-000000000001','Launch plan'),
 ('c7400000-0000-4000-8000-000000000002','c7300000-0000-4000-8000-000000000002','Launch');
insert into public.tasks(id,workspace_id,project_id,created_by,assignee,title,status) values
 ('c7500000-0000-4000-8000-000000000001','c7300000-0000-4000-8000-000000000001','c7400000-0000-4000-8000-000000000001','c7100000-0000-4000-8000-000000000002','c7100000-0000-4000-8000-000000000001','Launch','todo'),
 ('c7500000-0000-4000-8000-000000000002','c7300000-0000-4000-8000-000000000001','c7400000-0000-4000-8000-000000000001','c7100000-0000-4000-8000-000000000002','c7100000-0000-4000-8000-000000000002','Launch private','todo'),
 ('c7500000-0000-4000-8000-000000000003','c7300000-0000-4000-8000-000000000001','c7400000-0000-4000-8000-000000000001','c7100000-0000-4000-8000-000000000002','c7100000-0000-4000-8000-000000000001','Launch archive','cancelled');

set local role authenticated;
set local request.jwt.claim.sub='c7100000-0000-4000-8000-000000000001';
do $$
declare wid uuid:='c7300000-0000-4000-8000-000000000001'; foreign_workspace uuid:='c7300000-0000-4000-8000-000000000002';
begin
  if (select title from public.portal_search_entities(wid,'lAuNcH','all',1,0))<>'Launch'
    then raise exception 'Exact result was not first'; end if;
  if (select count(*) from public.portal_search_entities(wid,'launch','task',20,0))<>1 then
    raise exception 'Search included a foreign assignee or cancelled task'; end if;
  if exists(select 1 from public.portal_search_entities(foreign_workspace,'launch','all',20,0))
    then raise exception 'A cross-workspace search returned a result'; end if;
  if exists(select 1 from public.portal_search_entities(wid,'%%','all',20,0))
    then raise exception 'Wildcard input was treated as match-all'; end if;
  if (select title from public.portal_search_entities(wid,'c7500000-0000-4000-8000-000000000001','task',20,0))<>'Launch'
    then raise exception 'An authorized exact task ID was not resolved'; end if;
end $$;
rollback;
