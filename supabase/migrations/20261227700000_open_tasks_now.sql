-- The Overview counts overdue work, work in review and the next due tasks from every open task,
-- also when it was created before the selected dates. Charts, finished work and ratings keep the dates.
set local lock_timeout='4s';

create function pg_temp.patch(fn regprocedure,before_text text,after_text text) returns void language plpgsql as $$
declare body text:=pg_get_functiondef(fn);
begin
  if strpos(body,before_text)=0 then raise exception '% changed near: %',fn,left(before_text,80); end if;
  execute replace(body,before_text,after_text);
end $$;

-- 1. Managers. `assigned`, `finished` and the ratings stay on the dates.
select pg_temp.patch('private.command_center_analytics_window(uuid,text,date,date)',
  $q$      select t.* from public.tasks t join roster r on r.id=t.assignee
      where t.workspace_id=wid and t.status<>'cancelled'
    ), assigned as materialized (
      select * from visible where period_unit='week' or (
        created_at >= period_start at time zone 'Africa/Cairo'
        and created_at < period_end at time zone 'Africa/Cairo' and created_at <= statement_timestamp())
    ), workloads as (
      select assignee,grouping(assignee) as overall,count(*) as assigned,$q$,
  $q$      select t.*,period_unit='week' or (
        t.created_at >= period_start at time zone 'Africa/Cairo'
        and t.created_at < period_end at time zone 'Africa/Cairo' and t.created_at <= statement_timestamp()) as in_period
      from public.tasks t join roster r on r.id=t.assignee
      where t.workspace_id=wid and t.status<>'cancelled'
    ), assigned as materialized (
      select * from visible where in_period
    ), workloads as (
      select assignee,grouping(assignee) as overall,count(*) filter(where in_period) as assigned,$q$);
select pg_temp.patch('private.command_center_analytics_window(uuid,text,date,date)',
  $q$        count(*) filter(where status in ('approved','done')) as finished,
        count(*) filter(where due_on<today and status not in ('approved','done')) as overdue,
        round(avg(review_rating),1) as rating,count(review_rating) as rated
      from assigned where has_tasks$q$,
  $q$        count(*) filter(where in_period and status in ('approved','done')) as finished,
        count(*) filter(where due_on<today and status not in ('approved','done')) as overdue,
        round(avg(review_rating) filter(where in_period),1) as rating,count(review_rating) filter(where in_period) as rated
      from visible where has_tasks$q$);
select pg_temp.patch('private.command_center_analytics_window(uuid,text,date,date)',
  'from assigned t left join public.projects p','from visible t left join public.projects p');

-- 2. Everyone else, and Operations. `open` and `waiting` are new: the existing counts feed a chart of the selected dates.
select pg_temp.patch('public.mission_control_period(uuid,boolean,boolean,boolean,date,date)',
  '  with visible_tasks as materialized (',
  $q$  with open_tasks as materialized (
    select t.status,t.created_at,t.id,t.title,t.project_id,t.due_on,t.priority
    from public.tasks t
    where show_tasks and t.workspace_id=wid and t.status not in ('approved','done','cancelled')
      and (not only_mine or t.assignee=(select auth.uid()))
  ), visible_tasks as materialized ($q$);
select pg_temp.patch('public.mission_control_period(uuid,boolean,boolean,boolean,date,date)',
  $q$      count(*) filter(where status not in ('approved','done') and due_on<(statement_timestamp() at time zone 'Africa/Cairo')::date) as overdue,$q$,
  $q$      (select count(*) from open_tasks where due_on<(statement_timestamp() at time zone 'Africa/Cairo')::date) as overdue,
      (select count(*) from open_tasks) as open,(select count(*) from open_tasks where status='review') as waiting,$q$);
select pg_temp.patch('public.mission_control_period(uuid,boolean,boolean,boolean,date,date)',
  $q$status,created_at from visible_tasks
        where status not in ('approved','done') order by$q$,
  $q$status,created_at from open_tasks
        order by$q$);

drop function pg_temp.patch(regprocedure,text,text);
