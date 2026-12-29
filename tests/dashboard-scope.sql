-- Run after replaying migrations in a scratch database.
begin;

create temporary table fixture_ids(name text primary key, id uuid not null);
insert into fixture_ids
select name, gen_random_uuid()
from unnest(array['owner','new_owner','member','other_owner','workspace','other_workspace','project','other_project','task','source','other_source']) name;
create function pg_temp.fixture_id(key text) returns uuid language sql stable as $$
  select id from fixture_ids where name=key
$$;
grant select on fixture_ids to authenticated;

insert into auth.users(id,email,email_confirmed_at)
select id,name||'@dashboard.test',now() from fixture_ids where name in ('owner','new_owner','member','other_owner');
update private.account_approvals set approved_at=now() where user_id in (
  select id from fixture_ids where name in ('owner','new_owner','member','other_owner')
);
insert into public.organizations(id,name) values (pg_temp.fixture_id('workspace'),'Dashboard checks');
insert into public.workspaces(id,organization_id,name) values
  (pg_temp.fixture_id('workspace'),pg_temp.fixture_id('workspace'),'Delivery'),
  (pg_temp.fixture_id('other_workspace'),pg_temp.fixture_id('workspace'),'Other workspace');
insert into public.workspace_members(workspace_id,user_id,role) values
  (pg_temp.fixture_id('workspace'),pg_temp.fixture_id('owner'),'owner'),
  (pg_temp.fixture_id('workspace'),pg_temp.fixture_id('new_owner'),'owner'),
  (pg_temp.fixture_id('workspace'),pg_temp.fixture_id('member'),'member'),
  (pg_temp.fixture_id('other_workspace'),pg_temp.fixture_id('other_owner'),'owner');
insert into private.workspace_staff_settings(workspace_id,user_id,reports_to) values
  (pg_temp.fixture_id('workspace'),pg_temp.fixture_id('member'),pg_temp.fixture_id('owner'));
insert into public.projects(id,workspace_id,name) values
  (pg_temp.fixture_id('project'),pg_temp.fixture_id('workspace'),'Delivery plan'),
  (pg_temp.fixture_id('other_project'),pg_temp.fixture_id('other_workspace'),'Other plan');
insert into private.workspace_feature_overrides(workspace_id,user_id,settings)
values (pg_temp.fixture_id('workspace'),pg_temp.fixture_id('member'),'{"listening":true}');
insert into public.sources(id,workspace_id,project_id,name,platform,reference) values
  (pg_temp.fixture_id('source'),pg_temp.fixture_id('workspace'),pg_temp.fixture_id('project'),'Home source','facebook_page','dashboardhome'),
  (pg_temp.fixture_id('other_source'),pg_temp.fixture_id('other_workspace'),pg_temp.fixture_id('other_project'),'Other source','facebook_page','dashboardother');
insert into public.signals(workspace_id,project_id,source_id,external_id,content,search_text,observed_at) values
  (pg_temp.fixture_id('workspace'),pg_temp.fixture_id('project'),pg_temp.fixture_id('source'),'home-signal','Home signal','home signal',now()),
  (pg_temp.fixture_id('other_workspace'),pg_temp.fixture_id('other_project'),pg_temp.fixture_id('other_source'),'other-signal','Other signal','other signal',now());
insert into public.tasks(id,workspace_id,project_id,title,created_by,assignee,status,review_rating) values
  (pg_temp.fixture_id('task'),pg_temp.fixture_id('workspace'),pg_temp.fixture_id('project'),'Member task',pg_temp.fixture_id('owner'),pg_temp.fixture_id('member'),'doing',null),
  (gen_random_uuid(),pg_temp.fixture_id('workspace'),pg_temp.fixture_id('project'),'Owner task',pg_temp.fixture_id('owner'),pg_temp.fixture_id('owner'),'approved',4),
  (gen_random_uuid(),pg_temp.fixture_id('other_workspace'),pg_temp.fixture_id('other_project'),'Outside scope',pg_temp.fixture_id('other_owner'),pg_temp.fixture_id('other_owner'),'review',null);
insert into public.time_accounts(id,workspace_id,name,account_group)
values(pg_temp.fixture_id('workspace'),pg_temp.fixture_id('workspace'),'Portal client','ext');
-- The posts of a project follow its client, so the member works for the client.
update public.projects set client_id=pg_temp.fixture_id('workspace') where id=pg_temp.fixture_id('project');
insert into public.time_account_assignments(workspace_id,account_id,user_id)
values(pg_temp.fixture_id('workspace'),pg_temp.fixture_id('workspace'),pg_temp.fixture_id('member'));
insert into public.google_report_mappings(workspace_id,client_id,source,resource_id,resource_name,history_days,refresh_hours,priorities,status)
values(pg_temp.fixture_id('workspace'),pg_temp.fixture_id('workspace'),'ga4','12345','Analytics',30,24,'','pending');
update public.google_report_mappings set status='failed' where workspace_id=pg_temp.fixture_id('workspace');
update public.google_report_mappings set status='permission' where workspace_id=pg_temp.fixture_id('workspace');
update public.google_report_mappings set status='ready' where workspace_id=pg_temp.fixture_id('workspace');
do $$ begin
  if (select count(*) from private.portal_notification_events where workspace_id=pg_temp.fixture_id('workspace')
      and detail_code in ('google_failed','google_recovered'))<>2
    then raise exception 'Google state transition alerts did not deduplicate'; end if;
  if has_function_privilege('authenticated','public.google_worker_configured(text,text)','execute')
    or has_function_privilege('anon','public.google_worker_configured(text,text)','execute')
    then raise exception 'Google worker health check exposed'; end if;
end $$;
insert into private.agent_workspace_grants(workspace_id,user_id,oauth_client_id,resource_uri,expires_at) values
  (pg_temp.fixture_id('workspace'),pg_temp.fixture_id('owner'),'fixture-client','https://dashboard.test/api/mcp',now()+interval '1 hour');

-- Assignment-only topics must also catch creation with a future due date.
savepoint inbox_future;
do $$
declare
  wid uuid:=pg_temp.fixture_id('workspace');
  assigned uuid:=pg_temp.fixture_id('member');
  task uuid:=gen_random_uuid();
  deadline date:=current_date+90;
  items jsonb;
begin
  insert into private.portal_notification_topic_settings values(wid,true);
  insert into private.portal_notification_topics(workspace_id,name,mappings)
    values(wid,'Assigned only',array['task:assigned']);
  perform set_config('request.jwt.claim.sub',pg_temp.fixture_id('new_owner')::text,true);
  insert into public.tasks(id,workspace_id,project_id,created_by,assignee,title,status,due_on)
    values(task,wid,pg_temp.fixture_id('project'),pg_temp.fixture_id('new_owner'),assigned,'Future work','doing',deadline);
  perform set_config('request.jwt.claim.sub',assigned::text,true);
  items:=public.portal_notification_feed('bell',null,'all','task',null,null)->'items';
  if not items @> jsonb_build_array(jsonb_build_object('taskId',task,'action','assigned','eventDay',deadline,'topics',array['Assigned only']))
    then raise exception 'Future assignment missing %',items; end if;
  update private.portal_notification_topic_settings set enabled=false where workspace_id=wid;
  update public.tasks set status='review' where id=task;
  perform set_config('request.jwt.claim.sub',pg_temp.fixture_id('owner')::text,true);
  if not public.portal_notification_feed('bell',null,'all','task',null,null)->'items' @>
    jsonb_build_array(jsonb_build_object('taskId',task,'action','review'))
    then raise exception 'Supervisor missed future task review'; end if;
end $$;
rollback to inbox_future;

update public.tasks set due_on=(statement_timestamp() at time zone 'Africa/Cairo')::date where id=pg_temp.fixture_id('task');
select private.inbox_reminders();
select private.inbox_reminders();
do $$ begin
  if (select count(*) from private.portal_notification_events where resource_id=pg_temp.fixture_id('task') and detail_code='due')<>1
    then raise exception 'Expected one deadline alert'; end if;
end $$;
insert into public.time_entries(workspace_id,user_id,task_id,entry_kind,state,started_at,ended_at,elapsed_seconds)
values(pg_temp.fixture_id('workspace'),pg_temp.fixture_id('member'),pg_temp.fixture_id('task'),'task','stopped',
  greatest(date_trunc('day',statement_timestamp() at time zone 'Africa/Cairo') at time zone 'Africa/Cairo',
    statement_timestamp()-interval '90 minutes'),statement_timestamp(),5400);
select set_config('request.jwt.claim.sub',pg_temp.fixture_id('owner')::text,true);
set local role authenticated;

do $$
declare
  wid uuid := pg_temp.fixture_id('workspace');
  call text; outside uuid := pg_temp.fixture_id('other_workspace');
  mission jsonb := public.mission_control_summary(wid,false,true,false);
  page jsonb := public.command_center_task_page(wid,null,'all',1);
  period jsonb := public.command_center_period_analytics(wid,'month',(now() at time zone 'Africa/Cairo')::date);
  today date := (statement_timestamp() at time zone 'Africa/Cairo')::date;
  custom jsonb := public.command_center_range_analytics(wid,today-1,today);
  portal_counts jsonb;
  delegated jsonb;
begin
  if public.personal_dashboard_totals(outside,true,true) is not null
    or public.personal_dashboard_totals(wid,true,true) is distinct from (public.overview(wid)-'series'-'last_sync'-'open_tasks')
    or public.personal_dashboard_totals(wid,false,true) ? 'signals'
    then raise exception 'Personal totals mismatch'; end if;
  if public.portal_shell_context(outside) is not null
    or public.portal_shell_context(wid)#>>'{workspaces,0,id}' is distinct from wid::text
    or jsonb_array_length(public.portal_shell_context(wid)->'workspaces')<>1
    then raise exception 'Unauthorized workspace in switcher'; end if;
  if public.management_advisor_settings(wid,null,null,null)->>'priority' is distinct from 'balanced'
    then raise exception 'Incorrect advisor default'; end if;
  perform public.management_advisor_settings(wid,'Review decisions','Check for delays','delivery');
  perform public.management_advisor_pilot(wid,true);
  if public.management_advisor_settings(wid,null,null,null) is distinct from
    '{"instructions":"Review decisions","criteria":"Check for delays","priority":"delivery","pilot":true}'::jsonb
    then raise exception 'Guidance was not preserved'; end if;
  begin
    perform public.management_advisor_settings(outside,'','','delivery');
    raise exception 'Foreign guidance changed';
  exception when insufficient_privilege then null; end;
  begin
    perform public.management_advisor_settings(wid,repeat('x',1201),'','delivery');
    raise exception 'Oversized guidance accepted';
  exception when check_violation then null; end;
  begin
    perform public.management_advisor_settings(wid,'','','unsupported');
    raise exception 'Invalid priority accepted';
  exception when check_violation then null; end;
  if period#>>'{accounts,0,assigned}' is distinct from '0' or period#>>'{accounts,0,created_at}' is null
    then raise exception 'Client totals missing'; end if;
  if jsonb_array_length(public.mission_control_period(wid,false,true,false,today,today)->'queue')<>1
    or public.command_center_period_tasks(wid,null,'all',1,today,today)->>'total' is distinct from '2'
    or public.command_center_period_tasks(wid,null,'all',1,today,today)#>>'{rows,0,created_at}' is null
    or public.command_center_period_tasks(wid,null,'all',1,today-1,today-1)->>'total' is distinct from '0'
    or public.management_advisor_period(wid,today,today)->'current' is null
    then raise exception 'Period dashboard failed'; end if;
  if public.command_center_duration_tasks(wid,null,'all',1,today,today,3600,5400,false)
      #>>'{rows,0,seconds}' is distinct from '5400'
    or public.command_center_duration_tasks(wid,null,'all',1,today,today,3600,5400,false)
      #>>'{statuses,doing}' is distinct from '1'
    or public.command_center_duration_tasks(wid,null,'all',1,today,today,3600,5400,true)->>'total' is distinct from '0'
    or public.command_center_duration_tasks(wid,null,'all',2,today,today,3600,5400,false)->'rows' is distinct from '[]'::jsonb
    then raise exception 'Tracked-time scope, boundaries, counts or pagination changed'; end if;
  if public.command_center_duration_tasks(wid,null,'all',1,today,today,0,null,false)
      is distinct from public.command_center_period_tasks(wid,null,'all',1,today,today)
    then raise exception 'Tracked-time results with a zero minimum differ from the existing assignment page'; end if;
  if public.command_center_search_tasks(wid,null,'all',1,today,today,3600,null,false,' MEMBER task ')
      #>>'{rows,0,seconds}' is distinct from '5400'
    or public.command_center_search_tasks(wid,null,'all',1,today,today,null,null,false,'Member')
      ->'statuses' is distinct from '{"doing":1}'::jsonb
    or public.command_center_search_tasks(wid,null,'all',1,today-1,today-1,null,null,false,'Member')->>'total' is distinct from '0'
    or public.command_center_search_tasks(wid,null,'all',1,today,today,null,null,false,'%')->>'total' is distinct from '0'
    then raise exception 'Task title search bypassed date, literal text or duration bounds'; end if;
  if public.command_center_search_tasks(wid,null,'all',1,today,today,null,null,false,null)
      is distinct from public.command_center_period_tasks(wid,null,'all',1,today,today)
    or public.command_center_search_tasks(wid,null,'all',1,today,today,null,null,false,null,1,'title')->'rows'->0
      is distinct from public.command_center_search_tasks(wid,null,'all',2,today,today,null,null,false,null,1,'-title')->'rows'->0
    or public.command_center_search_tasks(wid,null,'all',1,today,today,null,null,false,null,1,'-seconds')#>>'{rows,0,seconds}' is distinct from '5400'
    then raise exception 'Assignments without a search, page size or order'; end if;
  begin
    perform public.command_center_search_tasks(wid,null,'all',1,today,today,null,null,false,null,5000);
    raise exception 'Assignment page size accepted';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.command_center_search_tasks(outside,null,'all',1,today,today,null,null,false,'Outside');
    raise exception 'Task title search opened another workspace';
  exception when insufficient_privilege then null; end;
  if has_function_privilege('anon','public.command_center_duration_tasks(uuid,uuid,text,integer,date,date,bigint,bigint,boolean)','execute')
    or has_function_privilege('service_role','public.command_center_duration_tasks(uuid,uuid,text,integer,date,date,bigint,bigint,boolean)','execute')
    then raise exception 'Tracked-time execution granted outside the authenticated role'; end if;
  begin
    perform public.command_center_duration_tasks(wid,null,'all',1,today,today,5400,3600,false);
    raise exception 'Reversed tracked-time bounds accepted';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.command_center_duration_tasks(outside,null,'all',1,today,today,1,null,false);
    raise exception 'Foreign tracked-time rows visible';
  exception when insufficient_privilege then null; end;
  if (select count(*) from public.tasks where workspace_id=wid)<>2 or page->>'total' is distinct from '2'
    or period->'tasks'->>'assigned' is distinct from '2'
    or (select sum(active+in_review+finished) from public.task_progress_details(wid,null,false)) is distinct from 2::numeric
    or mission->'review' is distinct from (select to_jsonb(r) from public.task_review_analytics(wid,false) r)
    or (select sum((day->>'active')::int+(day->>'review')::int+(day->>'finished')::int)
         from jsonb_array_elements(mission->'trend') day) is distinct from 2::bigint
    then raise exception 'Owner aggregates do not match the visible task list (page total %, Mission Control %)', page->>'total', mission->'review'; end if;
  if jsonb_array_length(custom->'tasks'->'series') is distinct from 2
    or custom->'tasks'->'series'->0 is distinct from jsonb_build_object('day',today-1,'total',0)
    or custom->'tasks'->'series'->1 is distinct from jsonb_build_object('day',today,'total',2)
    then raise exception 'Custom range must include both Cairo dates and count only the scoped tasks'; end if;
  if has_function_privilege('anon','public.command_center_range_analytics(uuid,date,date)','execute')
    then raise exception 'Anonymous range execution granted'; end if;
  begin
    perform public.command_center_range_analytics(wid,today-93,today);
    raise exception 'Unbounded custom range accepted';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.command_center_range_analytics(outside,today,today);
    raise exception 'Foreign range rows visible';
  exception when insufficient_privilege then null; end;
  -- Each of these answers for a workspace of one's own and refuses for any other.
  foreach call in array array['overview(%L)','mission_control_summary(%L,false,true,true)','mission_control_period(%L,false,true,true,current_date,current_date)','listening_activity(%L)',
    'listening_activity_range(%L,current_date,current_date)','time_log(%L,''all'',''mine'',''all'',''all'',1)','time_log_duration(%L,''all'',''mine'',''all'',''all'',1,null,null,false)',
    'task_time_duration(%L,''all'',''mine'',''all'',1,null,null,false)','time_insights(%L,''all'',''mine'',''all'',''all'',1,null,null,null,null)'] loop
    execute 'select from public.'||format(call,wid);
    begin execute 'select from public.'||format(call,outside); raise exception '% answered an outsider',call;
    exception when insufficient_privilege then null; end;
  end loop;
  if has_function_privilege('anon','public.mission_control_summary(uuid,boolean,boolean,boolean)','execute')
    or has_function_privilege('anon','public.task_progress_details(uuid,text,boolean)','execute')
    or has_function_privilege('anon','public.command_center_task_page(uuid,uuid,text,integer)','execute')
    then raise exception 'Anonymous chart execution granted'; end if;
  if exists(select 1 from public.task_progress_details(outside,null,false)) then raise exception 'Foreign chart rows visible'; end if;
  if not (public.mission_control_summary(wid,false,false,false) @> '{"review":null,"trend":[],"timers":[]}')
    then raise exception 'Disabled sections returned Mission Control values'; end if;

  if public.overview(wid)->>'open_tasks' is distinct from '1' then raise exception 'Approved task counted as open'; end if;
  select jsonb_build_object(
    'projects',(select count(*) from public.projects where workspace_id=wid),
    'open_tasks',(select count(*) from public.tasks where workspace_id=wid and status not in ('approved','done','cancelled')),
    'collected_signals',(select count(*) from public.signals where workspace_id=wid),
    'unreviewed_signals',(select count(*) from public.signals where workspace_id=wid and review_status='pending')
  ) into portal_counts;
  perform set_config('request.jwt.claims','{"client_id":"fixture-client","aud":"https://dashboard.test/api/mcp"}',true);
  delegated := public.read_agent_workspace('https://dashboard.test/api/mcp',wid,'overview');
  if delegated is distinct from portal_counts then raise exception 'Connector overview differs from portal scope'; end if;
  begin
    perform public.read_agent_workspace('https://dashboard.test/api/mcp',outside,'overview');
    raise exception 'Connector opened another workspace';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims','{}',true);
end $$;

-- A newly invited owner has no reporting descendants or personal assignments.
-- Shared dashboard results must be independent of those relationships.
do $$
declare
  wid uuid := pg_temp.fixture_id('workspace');
  outside uuid := pg_temp.fixture_id('other_workspace');
  today date := (statement_timestamp() at time zone 'Africa/Cairo')::date;
  original_page jsonb := public.command_center_task_page(wid,null,'all',1);
  original_period jsonb := public.command_center_period_analytics(wid,'month',today);
  original_range jsonb := public.command_center_range_analytics(wid,today-1,today);
begin
  perform set_config('request.jwt.claim.sub',pg_temp.fixture_id('new_owner')::text,true);
  if public.is_platform_admin() then
    raise exception 'New owner fixture must not be a platform administrator';
  end if;
  if public.command_center_task_page(wid,null,'all',1) is distinct from original_page
    or public.command_center_period_analytics(wid,'month',today) is distinct from original_period
    or public.command_center_range_analytics(wid,today-1,today) is distinct from original_range
    or (select sum(active+in_review+finished) from public.task_progress_details(wid,null,false)) is distinct from 2::numeric
    or jsonb_array_length(original_period->'members') is distinct from 3
    then raise exception 'Workspace owners must receive the same shared dashboard without reporting assignments'; end if;
  if exists(select 1 from public.task_progress_details(outside,null,false)) then
    raise exception 'New owner saw a foreign workspace chart';
  end if;
  begin
    perform public.command_center_task_page(outside,null,'all',1);
    raise exception 'New owner opened a foreign workspace assignment page';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',pg_temp.fixture_id('owner')::text,true);
end $$;

select set_config('request.jwt.claim.sub',pg_temp.fixture_id('member')::text,true);
do $$
declare
  wid uuid := pg_temp.fixture_id('workspace');
  mine jsonb := public.mission_control_summary(wid,true,true,false);
begin
  begin
    perform public.management_advisor_settings(wid,'','','review');
    raise exception 'Member changed guidance';
  exception when insufficient_privilege then null; end;
  if (select sum(posts+comments) from public.listening_activity_range(wid,current_date-120,current_date+1))<>1
    then raise exception 'Wrong listening range totals'; end if;
  if (public.dashboard_listening_activity(wid,(now() at time zone 'Africa/Cairo')::date,
    (now() at time zone 'Africa/Cairo')::date)->'series'->0->>'total')::integer is distinct from 1
    then raise exception 'Personal Listening did not count the member-visible signal'; end if;
  begin
    perform public.dashboard_listening_activity(pg_temp.fixture_id('other_workspace'),(now() at time zone 'Africa/Cairo')::date,
      (now() at time zone 'Africa/Cairo')::date);
    raise exception 'Personal Listening exposed a foreign workspace';
  exception when insufficient_privilege then null; end;
  if not (mine->'review' @> '{"active":1,"finished":0,"rated":0}')
    or (select sum(active+in_review+finished) from public.task_progress_details(wid,null,true)) is distinct from 1::numeric
    then raise exception 'Member chart includes another assignee'; end if;
  begin
    perform public.command_center_task_page(wid,null,'all',1);
    raise exception 'Member opened manager assignments';
  exception when insufficient_privilege then null; end;

  perform public.move_task(wid,pg_temp.fixture_id('task'),'review');
  mine := public.mission_control_summary(wid,true,true,false);
  if not (mine->'review' @> '{"active":0,"in_review":1}')
    or (select sum(in_review) from public.task_progress_details(wid,null,true)) is distinct from 1::numeric
    then raise exception 'Chart data remained stale after a task move'; end if;
end $$;

reset role;
update public.tasks set assignee=pg_temp.fixture_id('owner') where id=pg_temp.fixture_id('task');
set local role authenticated;
do $$
declare wid uuid := pg_temp.fixture_id('workspace');
begin
  if exists(select 1 from public.task_progress_details(wid,null,true))
    or not (public.mission_control_summary(wid,true,true,false)->'review' @> '{"in_review":0}')
    then raise exception 'Reassigned work remained in the member chart'; end if;
end $$;

reset role;
update public.tasks set assignee=null where workspace_id=pg_temp.fixture_id('workspace') and assignee=pg_temp.fixture_id('owner');
delete from public.workspace_members where workspace_id=pg_temp.fixture_id('workspace') and user_id=pg_temp.fixture_id('owner');
select set_config('request.jwt.claim.sub',pg_temp.fixture_id('owner')::text,true);
select set_config('request.jwt.claims','{"client_id":"fixture-client","aud":"https://dashboard.test/api/mcp"}',true);
set local role authenticated;
do $$
begin
  begin
    perform public.read_agent_workspace('https://dashboard.test/api/mcp',pg_temp.fixture_id('workspace'),'overview');
    raise exception 'Connector persisted after membership revocation';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims','{}',true);
  if exists(select 1 from public.task_progress_details(pg_temp.fixture_id('workspace'),null,false))
    then raise exception 'Chart rows persisted after membership revocation'; end if;
end $$;
rollback;
