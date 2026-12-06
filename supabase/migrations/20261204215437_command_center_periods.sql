-- Reporting lines may cross departments. Two managers in the same department
-- can oversee different teams.
create function private.workspace_reporting_members(wid uuid)
returns setof uuid language sql stable security invoker set search_path='' as $$
  with recursive actor as (
    select m.user_id,m.role from public.workspace_members m
    where m.workspace_id=wid and m.user_id=(select auth.uid())
      and private.oauth_client() is null and private.current_account_is_approved()
  ), team(id) as (
    select user_id from actor
    union
    select s.user_id from team
    join private.workspace_staff_settings s on s.workspace_id=wid and s.reports_to=team.id
    where exists(select 1 from actor where role in ('owner','admin','md','head','manager','lead'))
  )
  select id from team
$$;
revoke all on function private.workspace_reporting_members(uuid) from public,anon,authenticated,service_role;

create or replace function private.workspace_profile_members(wid uuid, member_ids uuid[])
returns setof uuid language sql stable security invoker set search_path='' as $$
  select m.user_id from public.workspace_members m
  where m.workspace_id=wid and (member_ids is null or (cardinality(member_ids)<=200 and m.user_id=any(member_ids)))
    and private.oauth_client() is null and private.current_account_is_approved()
    and (private.workspace_role(wid)='owner' or m.user_id in (select private.workspace_reporting_members(wid)))
$$;

create function private.workspace_member_monthly_hours(wid uuid, member uuid)
returns table(seconds bigint,task_seconds bigint,monthly_target numeric)
language sql stable security definer set search_path='' as $$
  select coalesce(sum(e.elapsed_seconds),0),coalesce(sum(e.elapsed_seconds) filter(where e.task_id is not null and private.can_use_workspace_feature(wid,'tasks')),0),
    s.monthly_hours
  from private.workspace_profile_members(wid,array[member]) p(id)
  left join private.workspace_staff_settings s on s.workspace_id=wid and s.user_id=p.id
  left join public.time_entries e on e.workspace_id=wid and e.user_id=p.id and e.state='stopped'
    and e.started_at >= date_trunc('month',statement_timestamp() at time zone 'Africa/Cairo') at time zone 'Africa/Cairo'
    and e.started_at <= statement_timestamp()
  where private.can_use_workspace_feature(wid,'time')
  group by p.id,s.monthly_hours
$$;
create function public.workspace_member_monthly_hours(wid uuid, member uuid)
returns table(seconds bigint,task_seconds bigint,monthly_target numeric)
language sql stable security invoker set search_path='' as $$
  select * from private.workspace_member_monthly_hours(wid,member)
$$;
revoke all on function private.workspace_member_monthly_hours(uuid,uuid),public.workspace_member_monthly_hours(uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function private.workspace_member_monthly_hours(uuid,uuid),public.workspace_member_monthly_hours(uuid,uuid) to authenticated;

create function private.command_center_period_analytics(wid uuid, period_unit text, anchor_day date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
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

  if period_unit is null or period_unit not in ('week','day','month','year') or anchor_day is null
    or anchor_day < date '0001-01-01' or anchor_day > today then
    raise invalid_parameter_value using message='Invalid reporting period';
  end if;
  if period_unit='week' then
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
    ), assigned as materialized (
      select t.* from public.tasks t join roster r on r.id=t.assignee
      where t.workspace_id=wid and t.status<>'cancelled'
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
      select a.id,a.name,count(s.user_id) as people from public.time_accounts a
      join assignments s on s.account_id=a.id
      where a.workspace_id=wid and a.archived_at is null and a.account_group<>'int' group by a.id,a.name
    ), project_scope as (
      select distinct t.project_id from assigned t
    ), tracked as materialized (
      select e.user_id,e.elapsed_seconds,e.account_id,e.task_id from public.time_entries e
      join roster r on r.id=e.user_id where has_time and e.workspace_id=wid and e.state='stopped'
        and e.started_at >= (date_trunc('month',today::timestamp) at time zone 'Africa/Cairo')
        and e.started_at<=statement_timestamp()
    ), person_time as (
      select user_id,sum(elapsed_seconds) as seconds,sum(elapsed_seconds) filter(where task_id is not null) as task_seconds
      from tracked group by user_id
    ), source_scope as materialized (
      select s.id,s.last_success_at from public.sources s where has_listening and s.workspace_id=wid and
        (s.time_account_id in (select account_id from assignments)
          or (s.time_account_id is null and s.project_id in (select project_id from project_scope)))
    ), signals as materialized (
      select s.sentiment,s.review_status,date_trunc(bucket_unit,s.observed_at at time zone 'Africa/Cairo') as bucket
      from public.signals s join source_scope src on src.id=s.source_id
      where s.workspace_id=wid and s.dismissed_at is null
        and s.observed_at >= period_start at time zone 'Africa/Cairo'
        and s.observed_at < period_end at time zone 'Africa/Cairo' and s.observed_at <= statement_timestamp()
    ), buckets as (
      select bucket from generate_series(period_start,least(period_end - interval '1 microsecond',statement_timestamp() at time zone 'Africa/Cairo'),('1 '||bucket_unit)::interval) bucket
    ), period_tasks as materialized (
      select date_trunc(bucket_unit,created_at at time zone 'Africa/Cairo') as bucket,status from assigned
      where has_tasks and created_at >= period_start at time zone 'Africa/Cairo'
        and created_at < period_end at time zone 'Africa/Cairo' and created_at <= statement_timestamp()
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
        'capacity',case when has_time then staff.monthly_hours end)
        order by (m.role='head') desc,m.display_name nulls last,m.user_id)
        from roster r join public.workspace_members m on m.workspace_id=wid and m.user_id=r.id
        join auth.users u on u.id=r.id left join public.workspace_departments d on d.workspace_id=wid and d.code=m.department_code
        left join private.workspace_staff_settings staff on staff.workspace_id=wid and staff.user_id=r.id
        left join person_time h on h.user_id=r.id left join workloads w on w.assignee=r.id
        where has_team or has_tasks),'[]'),
      'tasks',case when has_tasks then (select (to_jsonb(w)-'assignee'-'overall')||jsonb_build_object(
        'series',(select jsonb_agg(jsonb_build_object('day',case when bucket_unit='hour' then to_char(d.bucket,'YYYY-MM-DD"T"HH24:MI') else to_char(d.bucket,'YYYY-MM-DD') end,'total',coalesce(s.total,0)) order by d.bucket)
          from buckets d left join work_series s using(bucket)),
        'breakdown',jsonb_build_array(jsonb_build_object('label','Active','total',case when period_unit='week' then w.active else (select count(*) from period_tasks where status in ('backlog','todo','doing','changes')) end),
          jsonb_build_object('label','In review','total',case when period_unit='week' then w.review else (select count(*) from period_tasks where status='review') end),jsonb_build_object('label','Finished','total',case when period_unit='week' then w.finished else (select count(*) from period_tasks where status in ('approved','done')) end)),
        'queue',coalesce((select jsonb_agg(to_jsonb(t) order by t.due nulls last,t.priority,t.id) from next_tasks t),'[]'))
        from workloads w where w.overall=1) end,
      'accounts',case when has_accounts then coalesce((select jsonb_agg(to_jsonb(c)||jsonb_build_object('seconds',
        coalesce((select sum(t.elapsed_seconds) from tracked t where t.account_id=c.id),0)) order by c.name,c.id) from clients c),'[]') end,
      'projects',case when has_projects then coalesce((select jsonb_agg(to_jsonb(p) order by p.name,p.id) from (
        select p.id,p.name,count(*) filter(where has_tasks) as assigned,
          count(*) filter(where has_tasks and t.status in ('approved','done')) as finished
        from public.projects p join assigned t on t.project_id=p.id where p.workspace_id=wid group by p.id,p.name) p),'[]') end,
      'listening',case when has_listening then jsonb_build_object(
        'signals',(select count(*) from signals),'pending',(select count(*) from signals where review_status='pending'),
        'sources',(select count(*) from source_scope),'lastSync',(select max(last_success_at) from source_scope),
        'series',(select jsonb_agg(jsonb_build_object('day',case when bucket_unit='hour' then to_char(d.bucket,'YYYY-MM-DD"T"HH24:MI') else to_char(d.bucket,'YYYY-MM-DD') end,'total',coalesce(s.total,0)) order by d.bucket)
          from buckets d left join (select bucket,count(*) as total from signals group by bucket) s using(bucket)),
        'breakdown',coalesce((select jsonb_agg(to_jsonb(b) order by b.total desc,b.label) from
          (select coalesce(sentiment,'unclassified') as label,count(*) as total from signals group by 1) b),'[]')) end
    )
  );
end $$;


create function public.command_center_period_analytics(wid uuid, period_unit text, anchor_day date)
returns jsonb language sql stable security invoker set search_path='' as $$
  select private.command_center_period_analytics(wid,period_unit,anchor_day)
$$;
revoke all on function public.command_center_period_analytics(uuid,text,date),private.command_center_period_analytics(uuid,text,date)
  from public,anon,authenticated,service_role;
grant execute on function public.command_center_period_analytics(uuid,text,date),private.command_center_period_analytics(uuid,text,date) to authenticated;

create or replace function private.command_center_analytics(wid uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select private.command_center_period_analytics(wid,'week',(statement_timestamp() at time zone 'Africa/Cairo')::date)
$$;
notify pgrst,'reload schema';
