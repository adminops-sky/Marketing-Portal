begin;
set local lock_timeout='5s';

-- Partial calendar periods end today. Use local midnights so DST changes never drop the final hour.
create function private.check_dashboard_days(from_day date,to_day date)
returns void language plpgsql stable security invoker set search_path='' as $$
begin
  if from_day is null or to_day is null or from_day<date '1000-01-01' or to_day<from_day
    or to_day>(statement_timestamp() at time zone 'Africa/Cairo')::date or to_day-from_day>365
    then raise invalid_parameter_value using message='Invalid dashboard dates'; end if;
end $$;
revoke all on function private.check_dashboard_days(date,date) from public,anon,service_role;
grant execute on function private.check_dashboard_days(date,date) to authenticated;

-- Selected task cohorts use creation time. Status events and first completions keep their own clocks.
-- Preserve the weekly summary contract used by older callers.
CREATE OR REPLACE FUNCTION private.command_center_analytics_window(wid uuid, period_unit text, anchor_day date, until_day date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor_role text := case when private.is_platform_admin() then 'owner' else (
    select m.role from public.workspace_members m where m.workspace_id=wid and m.user_id=auth.uid()) end;
  today date := (statement_timestamp() at time zone 'Africa/Cairo')::date;
  period_start timestamp;
  period_end timestamp;
  bucket_unit text;
  has_tasks boolean := private.can_use_workspace_feature(wid,'tasks');
  has_projects boolean := private.can_use_workspace_feature(wid,'projects');
  has_team boolean := private.can_use_workspace_feature(wid,'team') or private.can_use_workspace_feature(wid,'staff');
  has_time boolean := private.can_use_workspace_feature(wid,'time');
  has_accounts boolean := private.can_use_workspace_feature(wid,'accounts');
  has_listening boolean := private.can_use_workspace_feature(wid,'listening');
begin
  if auth.uid() is null or private.oauth_client() is not null or not private.current_account_is_approved()
    or coalesce(actor_role,'') not in ('owner','admin','md','head','manager','lead')
    or not exists(select 1 from public.workspaces w where w.id=wid) then raise insufficient_privilege; end if;

  if period_unit is null or period_unit not in ('week','day','month','year','range') or anchor_day is null
    or anchor_day < date '0001-01-01' or anchor_day > today then
    raise invalid_parameter_value using message='Invalid reporting period';
  end if;
  if period_unit='range' then
    if until_day is null or until_day>today or until_day<anchor_day or until_day-anchor_day>=93 then
      raise invalid_parameter_value using message='Invalid activity date range';
    end if;
    period_start := anchor_day;
    period_end := until_day+1;
  elsif period_unit='week' then
    period_start := anchor_day-6;
    period_end := anchor_day+1;
  else
    period_start := date_trunc(period_unit,anchor_day::timestamp);
    period_end := period_start + ('1 '||period_unit)::interval;
  end if;
  bucket_unit := case period_unit when 'day' then 'hour' when 'year' then 'month' else 'day' end;

  return (
    with roster(id) as materialized (
      select * from private.workspace_reporting_members(wid)
    ), visible as materialized (
      select t.* from public.tasks t join roster r on r.id=t.assignee
      where t.workspace_id=wid and t.status<>'cancelled'
    ), assigned as materialized (
      select * from visible where period_unit='week' or (
        created_at >= period_start at time zone 'Africa/Cairo'
        and created_at < period_end at time zone 'Africa/Cairo' and created_at <= statement_timestamp())
    ), workloads as (
      select assignee,grouping(assignee) as overall,count(*) as assigned,
        count(*) filter(where status in ('backlog','todo','doing','changes')) as active,
        count(*) filter(where status='review') as review,
        count(*) filter(where status in ('approved','done')) as finished,
        count(*) filter(where due_on<today and status not in ('approved','done')) as overdue,
        round(avg(review_rating),1) as rating,count(review_rating) as rated
      from assigned where has_tasks group by grouping sets ((assignee),())
    ), assignments as materialized (
      select a.account_id,a.user_id from public.time_account_assignments a join roster r on r.id=a.user_id
      where a.workspace_id=wid
    ), clients as (
      select a.id,a.name,a.created_at,count(s.user_id) as people from public.time_accounts a
      left join assignments s on s.account_id=a.id
      where a.workspace_id=wid and a.archived_at is null and a.account_group<>'int'
        and (actor_role in ('owner','admin','md') or s.account_id is not null) group by a.id,a.name
    ), client_tasks as (
      select client_account_id,count(*) as assigned,count(*) filter(where status in ('approved','done')) as finished
      from assigned where has_tasks and has_accounts and client_account_id is not null group by client_account_id
    ), project_scope as (
      select distinct t.project_id from visible t
    ), tracked as materialized (
      select e.user_id,e.elapsed_seconds,e.account_id,e.task_id from public.time_entries e
      join roster r on r.id=e.user_id where has_time and e.workspace_id=wid and e.state='stopped'
        and e.started_at >= (case when period_unit='week' then date_trunc('month',today::timestamp)
          else period_start end at time zone 'Africa/Cairo')
        and e.started_at < period_end at time zone 'Africa/Cairo'
        and e.started_at<=statement_timestamp()
    ), person_time as (
      select user_id,sum(elapsed_seconds) as seconds,sum(elapsed_seconds) filter(where task_id is not null) as task_seconds
      from tracked group by user_id
    ), source_scope as materialized (
      select s.id,s.last_success_at from public.sources s where has_listening and s.workspace_id=wid and
        (actor_role in ('owner','admin','md') or s.time_account_id in (select account_id from assignments)
          or (s.time_account_id is null and s.project_id in (select project_id from project_scope)))
    ), signals as materialized (
      select s.sentiment,s.review_status,date_trunc(bucket_unit,s.observed_at at time zone 'Africa/Cairo') as bucket
      from public.signals s join source_scope src on src.id=s.source_id
      where s.workspace_id=wid and s.dismissed_at is null
        and s.observed_at >= period_start at time zone 'Africa/Cairo'
        and s.observed_at < period_end at time zone 'Africa/Cairo' and s.observed_at <= statement_timestamp()
    ), buckets as (
      select bucket from generate_series(period_start,least(period_end - interval '1 microsecond',statement_timestamp() at time zone 'Africa/Cairo'),('1 '||bucket_unit)::interval) bucket
    ), completion_events as (
      select c.member_id,date_trunc(bucket_unit,c.completed_at at time zone 'Africa/Cairo') as bucket,
        c.task_id,t.title
      from private.task_first_completions c join roster r on r.id=c.member_id
      left join public.tasks t on period_unit<>'week' and t.workspace_id=wid and t.id=c.task_id
        and t.assignee in (select id from roster)
      where has_tasks and c.workspace_id=wid and c.completed_at >= period_start at time zone 'Africa/Cairo'
        and c.completed_at < period_end at time zone 'Africa/Cairo' and c.completed_at <= statement_timestamp()
    ), completion_counts as (
      select member_id,bucket,count(*) as total,
        jsonb_agg(title order by preview_rank) filter(where preview_rank<=4 and title is not null) as titles
      from (
        select *,row_number() over(partition by member_id,bucket order by title nulls last,task_id) as preview_rank
        from completion_events
      ) events group by member_id,bucket
    ), period_tasks as materialized (
      select date_trunc(bucket_unit,created_at at time zone 'Africa/Cairo') as bucket,status,assignee,id,title
      from assigned
      where has_tasks and created_at >= period_start at time zone 'Africa/Cairo'
        and created_at < period_end at time zone 'Africa/Cairo' and created_at <= statement_timestamp()
    ), created_counts as (
      select assignee,bucket,count(*) as total,jsonb_agg(title order by preview_rank) filter(where preview_rank<=4) as titles
      from (
        select *,row_number() over(partition by assignee,bucket order by title,id) as preview_rank from period_tasks
      ) events group by assignee,bucket
    ), stage_events as (
      select t.assignee,date_trunc(bucket_unit,s.happened_at at time zone 'Africa/Cairo') as bucket,s.status,t.title,s.id
      from public.tasks t join roster r on r.id=t.assignee join private.mission_task_steps s on s.task_id=t.id
      where has_tasks and period_unit<>'week' and t.workspace_id=wid and s.event_kind<>'snapshot'
        and s.happened_at >= period_start at time zone 'Africa/Cairo'
        and s.happened_at < period_end at time zone 'Africa/Cairo' and s.happened_at <= statement_timestamp()
    ), stage_counts as (
      select assignee,bucket,status,count(*) as total,
        jsonb_agg(title order by preview_rank) filter(where preview_rank<=4) as titles
      from (
        select *,row_number() over(partition by assignee,bucket,status order by title,id) as preview_rank from stage_events
      ) events group by assignee,bucket,status
    ), stage_buckets as (
      select assignee,bucket,jsonb_object_agg(status,total) as counts,jsonb_object_agg(status,titles) as titles
      from stage_counts group by assignee,bucket
    ), member_buckets as (
      select r.id,b.bucket,stages.counts,stages.titles as status_titles,c.titles as completed_titles,work.titles as created_titles,
        sum(coalesce(c.total,0)) over member_window as total,
        sum(coalesce(work.total,0)) over member_window as created
      from roster r cross join buckets b
      left join completion_counts c on c.member_id=r.id and c.bucket=b.bucket
      left join created_counts work on work.assignee=r.id and work.bucket=b.bucket
      left join stage_buckets stages on stages.assignee=r.id and stages.bucket=b.bucket
      where has_tasks and period_unit<>'week'
      window member_window as (partition by r.id order by b.bucket)
    ), member_progress as (
      select id,jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'day',case when bucket_unit='hour' then to_char(bucket,'YYYY-MM-DD"T"HH24:MI') else to_char(bucket,'YYYY-MM-DD') end,
        'total',total,'created',created,'statuses',coalesce(counts,'{}'::jsonb),
        'statusTitles',status_titles,'completedTitles',completed_titles,'createdTitles',created_titles
      )) order by bucket) as series
      from member_buckets group by id
    ), work_series as (
      select bucket,count(*) as total from period_tasks group by bucket
    ), next_tasks as (
      select t.id,t.title,t.status,t.priority,t.due_on as due,t.assignee as person,
        case when has_projects then p.name end as project,
        coalesce((select sum(e.elapsed_seconds) from tracked e where e.task_id=t.id),0) as seconds
      from assigned t left join public.projects p on p.workspace_id=wid and p.id=t.project_id
      where has_tasks and t.status not in ('approved','done')
      order by t.due_on nulls last,t.created_at desc,t.id limit 5
    )
    select jsonb_build_object(
      'members',coalesce((select jsonb_agg(jsonb_build_object(
        'id',m.user_id,'name',coalesce(nullif(m.display_name,''),nullif(left(u.raw_user_meta_data->>'display_name',80),''),
          case when has_team then u.email end,'Team member'),
        'jobTitle',case when has_team then coalesce(nullif(m.job_title,''),nullif(left(u.raw_user_meta_data->>'job_title',100),'')) end,
        'role',m.role,'department',coalesce(d.name,m.department_code),
        'assigned',coalesce(w.assigned,0),'active',coalesce(w.active,0),'review',coalesce(w.review,0),
        'finished',coalesce(w.finished,0),'overdue',coalesce(w.overdue,0),'rated',coalesce(w.rated,0),'rating',w.rating,
        'seconds',coalesce(h.seconds,0),'taskSeconds',case when has_tasks then coalesce(h.task_seconds,0) else 0 end,
        'capacity',case when has_time then staff.monthly_hours end,
        'progress',coalesce(mp.series,'[]'::jsonb))
        order by (m.role='head') desc,m.display_name nulls last,m.user_id)
        from roster r join public.workspace_members m on m.workspace_id=wid and m.user_id=r.id
        join auth.users u on u.id=r.id left join public.workspace_departments d on d.workspace_id=wid and d.code=m.department_code
        left join private.workspace_staff_settings staff on staff.workspace_id=wid and staff.user_id=r.id
        left join member_progress mp on mp.id=r.id
        left join person_time h on h.user_id=r.id left join workloads w on w.assignee=r.id
        where has_team or has_tasks),'[]'),
      'tasks',case when has_tasks then (select (to_jsonb(w)-'assignee'-'overall')||jsonb_build_object(
        'series',(select jsonb_agg(jsonb_build_object('day',case when bucket_unit='hour' then to_char(d.bucket,'YYYY-MM-DD"T"HH24:MI') else to_char(d.bucket,'YYYY-MM-DD') end,'total',coalesce(s.total,0)) order by d.bucket)
          from buckets d left join work_series s using(bucket)),
        'breakdown',jsonb_build_array(jsonb_build_object('label','Active','total',case when period_unit='week' then w.active else (select count(*) from period_tasks where status in ('backlog','todo','doing','changes')) end),
          jsonb_build_object('label','In review','total',case when period_unit='week' then w.review else (select count(*) from period_tasks where status='review') end),jsonb_build_object('label','Finished','total',case when period_unit='week' then w.finished else (select count(*) from period_tasks where status in ('approved','done')) end)),
        'queue',coalesce((select jsonb_agg(to_jsonb(t) order by t.due nulls last,t.priority,t.id) from next_tasks t),'[]'))
        from workloads w where w.overall=1) end,
      'accounts',case when has_accounts then coalesce((select jsonb_agg(to_jsonb(c)||jsonb_build_object(
        'assigned',coalesce(ct.assigned,0),'finished',coalesce(ct.finished,0),'seconds',
        coalesce((select sum(t.elapsed_seconds) from tracked t where t.account_id=c.id),0)) order by c.name,c.id) from clients c left join client_tasks ct on ct.client_account_id=c.id),'[]') end,
      'projects',case when has_projects then coalesce((select jsonb_agg(to_jsonb(p) order by p.name,p.id) from (
        select p.id,p.name,p.created_at,count(t.id) filter(where has_tasks) as assigned,
          count(t.id) filter(where has_tasks and t.status in ('approved','done')) as finished
        from public.projects p left join assigned t on t.project_id=p.id where p.workspace_id=wid
          and (actor_role in ('owner','admin','md') or p.id in (select project_id from project_scope)) group by p.id,p.name) p),'[]') end,
      'listening',case when has_listening then jsonb_build_object(
        'signals',(select count(*) from signals),'pending',(select count(*) from signals where review_status='pending'),
        'sources',(select count(*) from source_scope),'lastSync',(select max(last_success_at) from source_scope),
        'series',(select jsonb_agg(jsonb_build_object('day',case when bucket_unit='hour' then to_char(d.bucket,'YYYY-MM-DD"T"HH24:MI') else to_char(d.bucket,'YYYY-MM-DD') end,'total',coalesce(s.total,0)) order by d.bucket)
          from buckets d left join (select bucket,count(*) as total from signals group by bucket) s using(bucket)),
        'breakdown',coalesce((select jsonb_agg(to_jsonb(b) order by b.total desc,b.label) from
          (select coalesce(sentiment,'unclassified') as label,count(*) as total from signals group by 1) b),'[]')) end
    )
  );
end $function$
;
create function private.command_center_period_tasks(wid uuid,person uuid,stage text,page_number integer,from_day date,to_day date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  has_time boolean := private.can_use_workspace_feature(wid,'time');
  actor_role text := case when private.is_platform_admin() then 'owner' else (
    select m.role from public.workspace_members m where m.workspace_id=wid and m.user_id=auth.uid()) end;
begin
  if auth.uid() is null or private.oauth_client() is not null or not private.current_account_is_approved()
    or coalesce(actor_role,'') not in ('owner','admin','md','head','manager','lead')
    or not exists(select 1 from public.workspaces w where w.id=wid)
    or private.can_use_workspace_feature(wid,'tasks') is not true then raise insufficient_privilege; end if;
  if stage is null or stage not in ('open','all','backlog','todo','doing','changes','review','approved','done')
    or page_number is null or page_number not between 1 and 10000 then raise invalid_parameter_value; end if;
  perform private.check_dashboard_days(from_day,to_day);
  return (
    with roster as materialized (select id from private.workspace_reporting_members(wid) r(id)),
    scope as materialized (
      select t.id,t.title,t.status,t.due_on,t.assignee,t.created_at from public.tasks t
      join roster r on r.id=t.assignee where t.workspace_id=wid and t.status<>'cancelled'
        and t.created_at >= from_day::timestamp at time zone 'Africa/Cairo'
        and t.created_at < (to_day+1)::timestamp at time zone 'Africa/Cairo' and t.created_at<=statement_timestamp()
        and (person is null or t.assignee=person)
    ), filtered as materialized (
      select * from scope where stage='all' or status=stage or (stage='open' and status not in ('approved','done'))
    ), page as (
      select t.id,t.title,t.status,t.due_on as due,t.assignee as person,
        case when has_time then coalesce((select sum(e.elapsed_seconds) from public.time_entries e
          where e.workspace_id=wid and e.task_id=t.id and e.user_id=t.assignee and e.state='stopped'
            and e.started_at >= from_day::timestamp at time zone 'Africa/Cairo'
            and e.started_at < (to_day+1)::timestamp at time zone 'Africa/Cairo' and e.started_at<=statement_timestamp()),0) end as seconds,
        t.created_at
      from filtered t order by t.due_on nulls last,t.created_at desc,t.id limit 12 offset (page_number-1)*12
    )
    select jsonb_build_object(
      'total',(select count(*) from filtered),
      'statuses',coalesce((select jsonb_object_agg(status,total) from (select status,count(*) as total from scope group by status) sums),'{}'),
      'rows',coalesce((select jsonb_agg(to_jsonb(p) order by p.due nulls last,p.created_at desc,p.id) from page p),'[]'))
  );
end $$;
create function public.command_center_period_tasks(wid uuid,person uuid,stage text,page_number integer,from_day date,to_day date)
returns jsonb language sql stable security invoker set search_path='' as $$
  select private.command_center_period_tasks(wid,person,stage,page_number,from_day,to_day)
$$;
revoke all on function private.command_center_period_tasks(uuid,uuid,text,integer,date,date) from public,anon,service_role;
grant execute on function private.command_center_period_tasks(uuid,uuid,text,integer,date,date) to authenticated;
revoke all on function public.command_center_period_tasks(uuid,uuid,text,integer,date,date) from public,anon,service_role;
grant execute on function public.command_center_period_tasks(uuid,uuid,text,integer,date,date) to authenticated;
create function public.mission_control_period(wid uuid, only_mine boolean, show_tasks boolean, show_time boolean,from_day date,to_day date)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
begin
  perform private.check_dashboard_days(from_day,to_day);
  return (
  with visible_tasks as materialized (
    select t.status,t.review_rating,t.created_at,t.id,t.title,t.project_id,t.due_on,t.priority
    from public.tasks t
    where show_tasks and t.workspace_id=wid and t.status<>'cancelled'
      and t.created_at >= from_day::timestamp at time zone 'Africa/Cairo'
      and t.created_at < (to_day+1)::timestamp at time zone 'Africa/Cairo' and t.created_at<=statement_timestamp()
      and (not only_mine or t.assignee=(select auth.uid()))
  ), review as (
    select count(*) filter(where status in ('backlog','todo','doing','changes')) as active,
      count(*) filter(where status='review') as in_review,
      count(*) filter(where status in ('approved','done')) as finished,
      count(review_rating) as rated,coalesce(sum(review_rating),0) as rating_points,
      array[
        count(*) filter(where review_rating=1),count(*) filter(where review_rating=2),
        count(*) filter(where review_rating=3),count(*) filter(where review_rating=4),
        count(*) filter(where review_rating=5)
      ] as ratings
    from visible_tasks
  ), activity as (
    select (t.created_at at time zone 'Africa/Cairo')::date as day,
      count(*) filter(where t.status in ('backlog','todo','doing','changes')) as active,
      count(*) filter(where t.status='review') as review,
      count(*) filter(where t.status in ('approved','done')) as finished
    from visible_tasks t
    group by 1
  ), live as materialized (
    select e.id,e.state,e.note,e.elapsed_seconds,e.resumed_at,e.started_at,e.task_id
    from public.time_entries e where show_time and e.workspace_id=wid and e.user_id=(select auth.uid())
      and e.state in ('running','paused')
  ), recent as (
    select l.id,l.state,l.note,l.elapsed_seconds,l.resumed_at,l.started_at,t.title
    from (select * from live order by (state='running') desc,started_at desc,id limit 3) l
    left join public.tasks t on t.workspace_id=wid and t.id=l.task_id
  )
  select jsonb_build_object(
    'review',case when show_tasks then (select to_jsonb(r) from review r) end,
    'queue',coalesce((select jsonb_agg(to_jsonb(q)-'created_at' order by due_on nulls last,created_at desc,id)
      from (select id,title,project_id,due_on,priority,status,created_at from visible_tasks
        where status not in ('approved','done') order by due_on nulls last,created_at desc,id limit 5) q),'[]'),
    'trend',case when show_tasks then (
      select jsonb_agg(jsonb_build_object('day',d.day::date,'active',coalesce(a.active,0),
        'review',coalesce(a.review,0),'finished',coalesce(a.finished,0)) order by d.day)
      from generate_series(from_day::timestamp,to_day::timestamp,interval '1 day') d(day)
      left join activity a on a.day=d.day::date
    ) else '[]'::jsonb end,
    'running',(select count(*) from live where state='running'),
    'paused',(select count(*) from live where state='paused'),
    'timers',coalesce((select jsonb_agg(to_jsonb(r)-'started_at' order by (r.state='running') desc,r.started_at desc,r.id) from recent r),'[]')
  )
  );
end $$;
revoke all on function public.mission_control_period(uuid,boolean,boolean,boolean,date,date) from public,anon,service_role;
grant execute on function public.mission_control_period(uuid,boolean,boolean,boolean,date,date) to authenticated;
commit;
