-- Compare aggregate and entry filtering using real authenticated scope.
begin;
insert into auth.users(id,email,email_confirmed_at) values
  ('b6100000-0000-4000-8000-000000000001','duration@fixture.test',now()),
  ('b6100000-0000-4000-8000-000000000002','unrelated@duration-fixture.test',now());
update private.account_approvals set approved_at=now() where user_id::text like 'b6100000-%';
insert into public.organizations(id,name) values('b6200000-0000-4000-8000-000000000001','Duration');
insert into public.workspaces(id,organization_id,name)
values('b6300000-0000-4000-8000-000000000001','b6200000-0000-4000-8000-000000000001','Duration');
insert into public.workspace_members(workspace_id,user_id,role)
values('b6300000-0000-4000-8000-000000000001','b6100000-0000-4000-8000-000000000001','owner');
insert into public.projects(id,workspace_id,name)
values('b6400000-0000-4000-8000-000000000001','b6300000-0000-4000-8000-000000000001','Duration project');
insert into public.tasks(id,workspace_id,project_id,created_by,assignee,title) values
 ('b6500000-0000-4000-8000-000000000001','b6300000-0000-4000-8000-000000000001','b6400000-0000-4000-8000-000000000001','b6100000-0000-4000-8000-000000000001','b6100000-0000-4000-8000-000000000001','Task A'),
 ('b6500000-0000-4000-8000-000000000002','b6300000-0000-4000-8000-000000000001','b6400000-0000-4000-8000-000000000001','b6100000-0000-4000-8000-000000000001','b6100000-0000-4000-8000-000000000001','Task B');
insert into public.time_entries(workspace_id,user_id,task_id,entry_kind,state,started_at,ended_at,elapsed_seconds)
select 'b6300000-0000-4000-8000-000000000001','b6100000-0000-4000-8000-000000000001',
 ('b6500000-0000-4000-8000-00000000000'||task)::uuid,'task','stopped',
 now()-make_interval(hours=>hours),now()-make_interval(hours=>hours,secs=>-elapsed),elapsed
from (values (1,5,2400),(1,4,2400),(2,3,3000)) r(task,hours,elapsed);

insert into public.time_entries(workspace_id,user_id,task_id,entry_kind,state,started_at,resumed_at,elapsed_seconds)
values('b6300000-0000-4000-8000-000000000001','b6100000-0000-4000-8000-000000000001',
  'b6500000-0000-4000-8000-000000000002','task','running',greatest(now()-interval '3 minutes',date_trunc('day',now() at time zone 'Africa/Cairo') at time zone 'Africa/Cairo'),now()-interval '1 minute',120);

set local role authenticated;
do $$
declare wid uuid:='b6300000-0000-4000-8000-000000000001'; tasks jsonb; logs jsonb;
begin
 perform set_config('request.jwt.claim.sub','b6100000-0000-4000-8000-000000000001',true);
 tasks:=public.task_time_duration(wid,'all','mine','all',1,3600,null,false);
 logs:=public.time_log_duration(wid,'all','mine','all','all',1,3600,null,false);
 if tasks->'rows'->0->>'title'<>'Task A' or (tasks->'summary'->>'seconds')::int<>4800 or (tasks->'summary'->>'tasks')::int<>1
   then raise exception 'Task reporting filtered individual rows instead of task totals'; end if;
 if (logs->'summary'->>'entries')::int<>0 then raise exception 'Log reporting did not filter individual entries'; end if;
 logs:=public.time_log_duration(wid,'all','mine','all','all',1,null,2400,true,1);
 if (logs->'summary'->>'entries')::int<>0 then raise exception 'Strict max included a boundary value'; end if;
 logs:=public.time_log_duration(wid,'all','mine','all','all',2,2400,2400,false,1);
 if (logs->'summary'->>'entries')::int<>2 or jsonb_array_length(logs->'rows')<>1
   then raise exception 'Pagination was applied before inclusive duration filtering'; end if;
 -- Sorting covers the whole list before it is cut into pages, and an unknown sort gives the usual order.
 if public.task_time_duration(wid,'all','mine','all',1,null,null,false)#>>'{rows,0,title}'<>'Task A'
   or public.task_time_duration(wid,'all','mine','all',1,null,null,false,1,'seconds')#>>'{rows,0,title}'<>'Task B'
   or public.task_time_duration(wid,'all','mine','all',2,null,null,false,1,'-title')#>>'{rows,0,title}'<>'Task A'
   or public.task_time_duration(wid,'all','mine','all',1,null,null,false,10,'entries')#>>'{rows,1,title}'<>'Task A'
   or public.task_time_duration(wid,'all','mine','all',1,null,null,false,10,'x')
     is distinct from public.task_time_duration(wid,'all','mine','all',1,null,null,false,10) then raise exception 'Task time order'; end if;
 logs:=public.time_log_duration(wid,'all','mine','all','all',1,null,null,false,10);
 if public.time_log_duration(wid,'all','mine','all','all',1,null,null,false,1,'-seconds')#>>'{rows,0,seconds}'<>'3000'
   or public.time_log_duration(wid,'all','mine','all','all',3,null,null,false,1,'seconds')#>>'{rows,0,seconds}'<>'3000'
   or public.time_log_duration(wid,'all','mine','all','all',1,null,null,false,1,'started')#>'{rows,0}' is distinct from logs#>'{rows,2}'
   or public.time_log_duration(wid,'all','mine','all','all',1,null,null,false,10,'x') is distinct from logs then raise exception 'Time log order'; end if;
 if (select count(*) from public.tasks_with_logged_time(wid,null,null,null,'all','all',3600,null,false))<>1
   or (select logged_seconds from public.tasks_with_logged_time(wid,null,null,null,'all','all',3600,null,false))<>4800
   then raise exception 'Task board duration was not filtered after per-task aggregation'; end if;
 if exists(select 1 from public.tasks_with_logged_time(wid,null,null,null,'all','approved',1,null,false))
   then raise exception 'Pending entries leaked into approved task totals'; end if;
 if (select logged_seconds from public.tasks_with_logged_time(wid,null,null,
   'b6500000-0000-4000-8000-000000000002','all','all',null,null,false)) is distinct from 3000
   then raise exception 'The running timer was included in saved time'; end if;
 perform set_config('request.jwt.claim.sub','b6100000-0000-4000-8000-000000000002',true);
 begin perform public.task_time_duration(wid,'all','visible','all',1,null,null,false); raise exception 'Foreign user obtained task aggregate';
 exception when insufficient_privilege then null; end;
 if exists(select 1 from public.tasks_with_logged_time(wid,null,null,null,'all','all',null,null,false))
   then raise exception 'Foreign user obtained task board totals'; end if;
end $$;
reset role;
insert into public.tasks(id,workspace_id,project_id,created_by,assignee,title) values
 ('b6500000-0000-4000-8000-000000000003','b6300000-0000-4000-8000-000000000001','b6400000-0000-4000-8000-000000000001',
 'b6100000-0000-4000-8000-000000000001','b6100000-0000-4000-8000-000000000001','Overnight task');
insert into public.time_entries(workspace_id,user_id,task_id,entry_kind,state,started_at,ended_at,elapsed_seconds)
select 'b6300000-0000-4000-8000-000000000001','b6100000-0000-4000-8000-000000000001',
 'b6500000-0000-4000-8000-000000000003','task','stopped',midnight-interval '15 minutes',midnight+interval '15 minutes',1800
from (select date_trunc('day',statement_timestamp() at time zone 'Africa/Cairo') at time zone 'Africa/Cairo' as midnight) a;
set local role authenticated;
set local request.jwt.claim.sub='b6100000-0000-4000-8000-000000000001';
do $$ declare wid uuid:='b6300000-0000-4000-8000-000000000001';
  overnight uuid:='b6500000-0000-4000-8000-000000000003';
begin
 if (select logged_seconds from public.tasks_with_logged_time(wid,null,null,overnight,'today','all',null,null,false)) is distinct from 0
   or (select logged_seconds from public.tasks_with_logged_time(wid,null,null,overnight,'all','all',null,null,false)) is distinct from 1800
   then raise exception 'Overnight entry did not use its original Cairo start date'; end if;
end $$;

-- Repeated starts reuse the current task timer. A different task can run in parallel.
do $$
declare
  wid uuid := 'b6300000-0000-4000-8000-000000000001';
  task_id_b uuid := 'b6500000-0000-4000-8000-000000000002';
  task_id_c uuid := 'b6500000-0000-4000-8000-000000000003';
  active_id uuid;
  second_id uuid;
  paused jsonb;
begin
  select id into strict active_id from public.time_entries where task_id=task_id_b and state='running';
  if (public.change_live_timer(wid,'start',null,task_id_b,'','task',null)->>'id')::uuid
      is distinct from active_id then raise exception 'Repeated start replaced the active timer'; end if;
  second_id := (public.change_live_timer(wid,'start',null,task_id_c,'','meeting',null)->>'id')::uuid;
  if second_id is null or second_id=active_id
      or (select count(*) from public.time_entries where workspace_id=wid and state='running')<>2 then
    raise exception 'Starting another task disturbed the first timer';
  end if;
  paused := public.change_live_timer(wid,'pause',active_id,null,'','task',null);
  if paused->>'state' is distinct from 'paused' or (paused->>'elapsed_seconds')::integer<120 then
    raise exception 'Pause lost the server-recorded duration';
  end if;
  begin
    perform public.change_live_timer(wid,'pause',active_id,null,'','task',null);
    raise exception 'Stale pause was accepted';
  exception when sqlstate 'PT409' then null; end;
  perform public.change_live_timer(wid,'resume',active_id,null,'','task',null);
  perform public.change_live_timer(wid,'stop',active_id,null,'','task',null);
  if not exists(select 1 from public.time_entries where id=active_id and state='stopped'
      and ended_at is not null and elapsed_seconds>=(paused->>'elapsed_seconds')::integer)
      or not exists(select 1 from public.time_entries where id=second_id and state='running') then
    raise exception 'Stopping the first timer lost time or affected the other task';
  end if;
  begin
    perform public.change_live_timer(wid,'stop',active_id,null,'','task',null);
    raise exception 'Stale stop was accepted';
  exception when sqlstate 'PT409' then null; end;
  perform set_config('request.jwt.claim.sub','b6100000-0000-4000-8000-000000000002',true);
  begin
    perform public.change_live_timer(wid,'stop',second_id,null,'','task',null);
    raise exception 'A nonmember stopped another user’s timer';
  exception when insufficient_privilege then null; end;
end $$;
rollback;
