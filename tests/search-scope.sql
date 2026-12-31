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
 ('c7500000-0000-4000-8000-000000000003','c7300000-0000-4000-8000-000000000001','c7400000-0000-4000-8000-000000000001','c7100000-0000-4000-8000-000000000002','c7100000-0000-4000-8000-000000000001','Launch archive','cancelled'),
 ('c7500000-0000-4000-8000-00000000000a','c7300000-0000-4000-8000-000000000001','c7400000-0000-4000-8000-000000000001','c7100000-0000-4000-8000-000000000002','c7100000-0000-4000-8000-000000000001',U&'Call \2068Ahmed\2069 today','todo');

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
-- A new earlier result cannot shift an existing page. Equal labels are ordered
-- by type, then ID, even if the previous page's row has since been removed.
reset role;
insert into public.tasks(id,workspace_id,project_id,created_by,assignee,title,status)
select ('c7500000-0000-4000-8000-00000000000'||n)::uuid,workspace_id,project_id,created_by,assignee,
  case n when 4 then 'Launch' when 5 then 'Launch plan' else 'Q4 launch' end,'todo'
from public.tasks cross join generate_series(4,6) n where id='c7500000-0000-4000-8000-000000000001';
set local role authenticated;
do $$
declare
 wid uuid:='c7300000-0000-4000-8000-000000000001';
 first_id uuid:='c7500000-0000-4000-8000-000000000001';
begin
 if (select entity_id from public.portal_search_page(wid,'launch','all',1,null,null,null,null)) is distinct from first_id
    then raise exception 'Exact match order changed'; end if;
 if (select array_agg(right(entity_id::text,1)) from public.portal_search_page(wid,'launch','task',20,0,'Launch','task',first_id))
   is distinct from array['4','5','6'] then raise exception 'Task page skipped a tie or included forbidden tasks'; end if;
 if (select array_agg(match_rank) from public.portal_search_page(wid,'launch','all',20,1,'Launch plan','project','c7400000-0000-4000-8000-000000000001'))
   is distinct from array[1,2] then raise exception 'Cross-kind ordering failed'; end if;
 if exists(select from public.portal_search_page('c7300000-0000-4000-8000-000000000002','launch','all',20,null,null,null,null))
    then raise exception 'Search leaked another workspace'; end if;
 if exists(select from public.portal_search_page(wid,'%%','all',20,null,null,null,null))
    then raise exception 'Search accepted wildcards'; end if;
 if (select match_rank from public.portal_search_page(wid,'call ahmed today','task',20,null,null,null,null)) is distinct from 0
    then raise exception 'A hidden mark inside a title hides the task'; end if;
 begin
   perform public.portal_search_page(wid,'launch','task',20,1,null,'task',first_id);
   raise exception 'Incomplete cursor accepted';
 exception when invalid_parameter_value then null; end;
end $$;
rollback;
