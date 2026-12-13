-- Run after replaying migrations in a scratch database.
begin;
insert into auth.users(id,email,email_confirmed_at) values
 ('10000000-0000-4000-8000-000000000001','owner@example.test',now()),
 ('10000000-0000-4000-8000-000000000002','md@example.test',now()),
 ('10000000-0000-4000-8000-000000000003','head@example.test',now()),
 ('10000000-0000-4000-8000-000000000004','report@example.test',now());
update private.account_approvals set approved_at=now();
insert into public.organizations(id,name) values ('20000000-0000-4000-8000-000000000001','Fixture');
insert into public.workspaces(id,organization_id,name) values
 ('30000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','Fixture workspace');
insert into public.workspace_departments(workspace_id,code,name) values
 ('30000000-0000-4000-8000-000000000001','DG','Digital'),
 ('30000000-0000-4000-8000-000000000001','CR','Creative')
 on conflict do nothing;
insert into public.workspace_members(workspace_id,user_id,role,department_code) values
 ('30000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','owner',null),
 ('30000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002','md',null),
 ('30000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000003','head','DG'),
 ('30000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000004','member','CR');
insert into public.projects(id,workspace_id,name) values
 ('40000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','Reports');
insert into public.tasks(id,workspace_id,project_id,title,assignee,created_by) values
 ('50000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001',
  'Cross-department task','10000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000001');
insert into public.workspaces(id,organization_id,name) values
 ('30000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000001','Second workspace');
insert into public.time_accounts(id,workspace_id,name,account_group,archived_at) values
 ('60000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','Client','ext',null),
 ('60000000-0000-4000-8000-000000000002','30000000-0000-4000-8000-000000000001','Archived client','ext',now()),
 ('60000000-0000-4000-8000-000000000003','30000000-0000-4000-8000-000000000002','Other workspace client','ext',null);
insert into public.time_account_assignments(workspace_id,account_id,user_id) values
 ('30000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001'),
 ('30000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000003');
-- Backdate the disposable snapshot so it precedes the function's statement cutoff.
update private.management_history_start set captured_at=statement_timestamp()-interval '2 days';
update public.workspaces set created_at=statement_timestamp()-interval '2 days';
update private.management_task_history set happened_at=statement_timestamp()-interval '1 day';
set local request.jwt.claim.sub='10000000-0000-4000-8000-000000000001';
set local role authenticated;
do $$
declare wid uuid:='30000000-0000-4000-8000-000000000001';
  md uuid:='10000000-0000-4000-8000-000000000002';
  head uuid:='10000000-0000-4000-8000-000000000003';
  staff uuid:='10000000-0000-4000-8000-000000000004';
  client uuid:='60000000-0000-4000-8000-000000000001';
  client_task uuid;
  candidate uuid;
  logged uuid;
begin
  if public.add_signal_topic(wid,'Charging network') is distinct from 'charging network' then raise exception 'Could not add topic'; end if;
  perform public.add_signal_topic(wid,'قطع الغيار');
  perform public.save_signal_topic_keywords(wid,'charging network','[]','["fast charger"]');
  if public.signal_keyword_rules(wid)->'charging network' is distinct from '["fast charger"]'::jsonb then raise exception 'Topic phrases did not persist'; end if;
  if not 'قطع الغيار'=any(public.workspace_signal_topic_types(wid)) then raise exception 'Arabic topic did not persist'; end if;
  begin
    perform public.add_signal_topic(wid,'Charging network');
    raise exception 'Duplicate topic accepted';
  exception when unique_violation then null; end;
  if exists(select 1 from public.staff_reporting_options(wid,array[md]) r cross join jsonb_array_elements(r.options) entry
      where entry->>'value'=head::text) then raise exception 'A department head is offered as MD supervisor'; end if;
  begin
    perform public.set_staff_supervisor(wid,md,head,null);
    raise exception 'A department head was saved above the MD';
  exception when check_violation then null; end;
  perform public.set_staff_supervisor(wid,head,md,null);
  perform public.set_staff_supervisor(wid,staff,head,null);
  perform public.management_advisor_pilot(wid,true);
  insert into public.tasks(workspace_id,client_account_id,title,created_by)
    values (wid,client,'Direct client task',auth.uid()) returning id into client_task;
  if not exists(select 1 from public.tasks where workspace_id=wid and project_id is null and title='Direct client task')
    then raise exception 'Client task was not stored'; end if;
  logged:=(public.change_live_timer(wid,'start',null,client_task,'','task','60000000-0000-4000-8000-000000000002')->>'id')::uuid;
  if not exists(select 1 from public.time_entries where id=logged and task_id=client_task and account_id=client)
    then raise exception 'Timer did not inherit the selected task account'; end if;
  perform public.change_live_timer(wid,'stop',logged,null,'','task',null);
  logged:=(public.log_account_cairo_time(wid,client_task,'','task',(now() at time zone 'Africa/Cairo')::date-2,
    '10:00','10:10',null,null)->>'id')::uuid;
  if not exists(select 1 from public.time_entries where id=logged and task_id=client_task and account_id=client)
    then raise exception 'Manual entry did not inherit the selected task account'; end if;
  begin
    insert into public.tasks(workspace_id,project_id,client_account_id,title,created_by)
      values (wid,'40000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000001','Two destinations',auth.uid());
    raise exception 'Task with two destinations was accepted';
  exception when check_violation then null; end;
  begin
    insert into public.tasks(workspace_id,title,created_by) values (wid,'No destination',auth.uid());
    raise exception 'Task without a destination was accepted';
  exception when check_violation then null; end;
  for candidate in select id from (values
    ('60000000-0000-4000-8000-000000000002'::uuid),
    ('60000000-0000-4000-8000-000000000003'::uuid)
  ) as accounts(id) loop
    begin
      insert into public.tasks(workspace_id,client_account_id,title,created_by)
        values (wid,candidate,'Disallowed client task',auth.uid());
      raise exception 'Archived or cross-workspace task destination was accepted';
    exception when insufficient_privilege then null; end;
  end loop;
end $$;
set local request.jwt.claim.sub='10000000-0000-4000-8000-000000000002';
do $$
declare report jsonb:=public.management_advisor_kpis('30000000-0000-4000-8000-000000000001');
begin
  if not coalesce(report->'scopes' @> '[{"kind":"department"}]'::jsonb,false)
    or not coalesce(report->'rows' @> '[{"title":"Cross-department task"}]'::jsonb,false)
    then raise exception 'Managing director lacks authorized department evidence'; end if;
end $$;
set local request.jwt.claim.sub='10000000-0000-4000-8000-000000000003';
do $$
declare wid uuid:='30000000-0000-4000-8000-000000000001';
  task uuid:='50000000-0000-4000-8000-000000000001';
  timer uuid;
begin
  if exists(select 1 from public.tasks where id=task) then raise exception 'Reporting line crossed department scope'; end if;
  perform set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000004',true);
  if not exists(select 1 from public.tasks where id=task) then raise exception 'Assignee cannot see their task'; end if;
  timer:=(public.change_live_timer(wid,'start',null,task,'Review the brief','task',null)->>'id')::uuid;
  if timer is null then raise exception 'An eligible task could not start a timer'; end if;
  perform public.change_live_timer(wid,'stop',timer,null,'','task',null);
  if not exists(select 1 from public.time_entries where id=timer and task_id=task and account_id is null and state='stopped' and ended_at is not null)
    then raise exception 'The stopped timer was not saved with its task'; end if;
end $$;
rollback;
