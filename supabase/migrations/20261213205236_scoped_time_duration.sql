set local lock_timeout='5s';

create or replace function private.can_plan_hours(wid uuid,member uuid)
returns boolean language sql stable set search_path='' as $$
  select auth.uid()<>member and private.current_account_is_approved() and private.account_is_approved(member)
    and private.can_edit_workspace_feature(wid,'time') and private.oauth_client() is null
    and not private.is_platform_admin_actor(member)
    and exists(
      select 1 from public.workspace_members m
      left join public.workspace_members a on a.workspace_id=m.workspace_id and a.user_id=auth.uid()
      where m.workspace_id=wid and m.user_id=member and (
        private.is_platform_admin() or (a.role='owner' and m.role<>'owner')
        or (a.role in ('admin','md') and m.role not in ('owner','admin','md'))
        or (a.role in ('head','manager','lead') and private.lower_task_role(a.role,m.role)
          and m.user_id in (select private.reporting_descendants(wid,a.user_id)))))
$$;

create table private.weekly_hour_target_audit (
  id bigint primary key generated always as identity,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  week_start date not null,
  changed_at timestamptz not null default statement_timestamp(),
  changed_by uuid references auth.users(id) on delete set null,
  hours numeric(5,2) not null,
  working_days integer[] not null
);
alter table private.weekly_hour_target_audit enable row level security;
revoke all on private.weekly_hour_target_audit from public,anon,authenticated,service_role;
create index weekly_hour_target_audit_history on private.weekly_hour_target_audit(workspace_id,user_id,week_start,id desc);
create index weekly_hour_target_audit_user on private.weekly_hour_target_audit(user_id);
create index weekly_hour_target_audit_actor on private.weekly_hour_target_audit(changed_by) where changed_by is not null;

create function private.capture_weekly_hour_target()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into private.weekly_hour_target_audit(workspace_id,user_id,week_start,changed_by,hours,working_days)
  values(new.workspace_id,new.user_id,new.week_start,new.assigned_by,new.hours,new.working_days);
  return null;
end $$;
revoke all on function private.capture_weekly_hour_target() from public,anon,authenticated,service_role;
create trigger capture_weekly_hour_target after insert or update on private.weekly_hour_targets
  for each row execute function private.capture_weekly_hour_target();

create function private.time_duration_window(period_code text)
returns table(first_day date,last_day date) language sql stable set search_path='' as $$
  select case period_code when 'today' then today when 'last' then today-extract(dow from today)::int-7
    when '2w' then today-extract(dow from today)::int-7 when '30' then today-29
    when 'all' then null else today-extract(dow from today)::int end,
    case period_code when 'last' then today-extract(dow from today)::int-3 else today end
  from (select (statement_timestamp() at time zone 'Africa/Cairo')::date as today) a
  where period_code in ('today','week','last','2w','30','all')
$$;

create function private.valid_duration_bounds(min_seconds bigint,max_seconds bigint,exclusive_max boolean)
returns boolean language plpgsql immutable set search_path='' as $$
begin
  if min_seconds not between 0 and 9007199254740991 or max_seconds not between 0 and 9007199254740991
    or min_seconds>max_seconds or exclusive_max is null then
    raise invalid_parameter_value using message='Invalid duration bounds';
  end if;
  return true;
end $$;
revoke all on function private.time_duration_window(text), private.valid_duration_bounds(bigint,bigint,boolean)
  from public,anon,authenticated,service_role;
grant execute on function private.time_duration_window(text), private.valid_duration_bounds(bigint,bigint,boolean) to authenticated;

create function public.time_log_duration(wid uuid,period_code text,scope_code text,kind_filter text,status_filter text,page_number integer,
  min_seconds bigint,max_seconds bigint,exclusive_max boolean,page_size integer default 25)
returns jsonb language sql stable security invoker set search_path='' as $$
  with bounds as (
    select * from private.time_duration_window(period_code) where private.valid_duration_bounds(min_seconds,max_seconds,exclusive_max)
  ), roster as (
    select user_id,display_name,can_review from private.time_report_members(wid,scope_code)
    where user_id=(select auth.uid()) or (select private.workspace_role(wid)) in ('owner','admin','md')
      or user_id in (select private.team_roster_members(wid))
  ), visible as materialized (
    select e.id,e.user_id,e.started_at,e.elapsed_seconds,e.review_status,r.display_name,r.can_review
    from roster r join public.time_entries e on e.workspace_id=wid and e.user_id=r.user_id
    cross join bounds b where e.state='stopped'
      and (b.first_day is null or e.started_at >= (b.first_day::timestamp at time zone 'Africa/Cairo'))
      and e.started_at < ((b.last_day+1)::timestamp at time zone 'Africa/Cairo')
      and (kind_filter='all' or e.entry_kind=kind_filter)
      and (status_filter='all' or e.review_status=status_filter)
      and (min_seconds is null or e.elapsed_seconds>=min_seconds)
      and (max_seconds is null or case when exclusive_max then e.elapsed_seconds<max_seconds else e.elapsed_seconds<=max_seconds end)
  ), sliced as (
    select * from visible order by started_at desc,id desc
    limit least(greatest(page_size,1),5000) offset ((least(greatest(page_number,1),100000)-1)*least(greatest(page_size,1),5000))
  ), directory as materialized (
    select member_id,email from public.workspace_directory(wid)
  )
  select jsonb_build_object(
    'summary',(select jsonb_build_object('entries',count(*),'seconds',coalesce(sum(elapsed_seconds),0),
      'approvedSeconds',coalesce(sum(elapsed_seconds) filter(where review_status='approved'),0)) from visible),
    'capacityHours',(select case when first_day is not null then greatest(1,(
      select count(*) from generate_series(first_day::timestamp,last_day::timestamp,interval '1 day') d
      where extract(dow from d) between 0 and 4)) * 8 end from bounds),
    'rows',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'mine',s.user_id=(select auth.uid()),
      'person',coalesce(p.email,s.display_name),'title',coalesce(nullif(e.note,''),t.title,'Workspace time'),
      'taskId',e.task_id,'taskTitle',t.title,'accountId',e.account_id,'accountName',a.name,'note',e.note,
      'kind',e.entry_kind,'source',e.entry_source,'edited',e.edited,'status',s.review_status,'rating',e.review_rating,
      'startedAt',s.started_at,'endedAt',e.ended_at,'seconds',s.elapsed_seconds,'canReview',s.can_review,'notes',(
        select coalesce(jsonb_agg(jsonb_build_object('id',n.id,'person',n.email,'body',n.body,'at',n.created_at)
          order by n.created_at,n.id),'[]'::jsonb)
        from (select msg.id,msg.body,msg.created_at,author.email from public.time_entry_notes msg
          left join directory author on author.member_id=msg.author_id
          where msg.entry_id=s.id order by msg.created_at desc,msg.id desc limit 5) n))
      order by s.started_at desc,s.id desc)
      from sliced s join public.time_entries e on e.id=s.id
      left join directory p on p.member_id=s.user_id
      left join public.tasks t on t.id=e.task_id and t.workspace_id=wid
      left join public.time_accounts a on a.id=e.account_id and a.workspace_id=wid),'[]'::jsonb))
$$;

create function public.task_time_duration(wid uuid,period_code text,scope_code text,status_filter text,page_number integer,
  min_seconds bigint,max_seconds bigint,exclusive_max boolean,page_size integer default 25)
returns jsonb language sql stable security invoker set search_path='' as $$
  with bounds as (
    select * from private.time_duration_window(period_code)
    where private.valid_duration_bounds(min_seconds,max_seconds,exclusive_max)
  ), totals as (
    select t.id,t.title,count(*) as entries,sum(e.elapsed_seconds) as seconds,
      coalesce(sum(e.elapsed_seconds) filter(where e.review_status='approved'),0) as approved_seconds
    from private.time_report_members(wid,scope_code) r
    join public.time_entries e on e.workspace_id=wid and e.user_id=r.user_id
    join public.tasks t on t.workspace_id=wid and t.id=e.task_id
    cross join bounds b
    where e.state='stopped' and e.entry_kind='task'
      and (r.user_id=(select auth.uid()) or (select private.workspace_role(wid)) in ('owner','admin','md')
        or r.user_id in (select private.team_roster_members(wid)))
      and (b.first_day is null or e.started_at>=b.first_day::timestamp at time zone 'Africa/Cairo')
      and e.started_at<(b.last_day+1)::timestamp at time zone 'Africa/Cairo'
      and (status_filter='all' or e.review_status=status_filter)
    group by t.id,t.title
  ), filtered as materialized (
    select * from totals where (min_seconds is null or seconds>=min_seconds)
      and (max_seconds is null or case when exclusive_max then seconds<max_seconds else seconds<=max_seconds end)
  ), sliced as (
    select * from filtered order by seconds desc,id limit least(greatest(page_size,1),5000) offset ((least(greatest(page_number,1),100000)-1)*least(greatest(page_size,1),5000))
  )
  select jsonb_build_object('summary',(select jsonb_build_object('tasks',count(*),'seconds',coalesce(sum(seconds),0),
      'approvedSeconds',coalesce(sum(approved_seconds),0)) from filtered),
    'rows',coalesce((select jsonb_agg(jsonb_build_object('id',id,'title',title,'entries',entries,'seconds',seconds,
      'approvedSeconds',approved_seconds) order by seconds desc,id) from sliced),'[]'::jsonb))
$$;
revoke all on function public.time_log_duration(uuid,text,text,text,text,integer,bigint,bigint,boolean,integer),
  public.task_time_duration(uuid,text,text,text,integer,bigint,bigint,boolean,integer) from public,anon,authenticated,service_role;
grant execute on function public.time_log_duration(uuid,text,text,text,text,integer,bigint,bigint,boolean,integer),
  public.task_time_duration(uuid,text,text,text,integer,bigint,bigint,boolean,integer) to authenticated;

create or replace function public.working_hours(wid uuid,anchor_day date,period_unit text,scheduled_only boolean)
returns table(member_id uuid,member_name text,first_day date,last_day date,logged_seconds bigint,
  planned_seconds bigint,target_hours numeric,planned_days bigint,working_days integer[],can_plan boolean)
language plpgsql stable security definer set search_path='' as $$
declare start_day date; end_day date;
begin
  if private.current_account_is_approved() is not true or private.can_use_workspace_feature(wid,'time') is not true
    or private.oauth_client() is not null then raise insufficient_privilege; end if;
  if anchor_day is null or anchor_day not between date '1900-01-01' and date '9998-12-31'
    or period_unit is null or period_unit not in ('week','month','year') then raise invalid_parameter_value; end if;
  start_day:=case when period_unit='week' then anchor_day-extract(dow from anchor_day)::int
    else date_trunc(period_unit,anchor_day::timestamp)::date end;
  end_day:=case period_unit when 'week' then start_day+7 when 'month' then (start_day+interval '1 month')::date
    else (start_day+interval '1 year')::date end;

  return query
  with people as materialized (
    select p.* from private.time_report_members(wid,'visible') p
    where p.user_id=(select auth.uid()) or (select private.workspace_role(wid)) in ('owner','admin','md')
      or p.user_id in (select private.reporting_descendants(wid,(select auth.uid())))
  ),
  logged as (
    select e.user_id,(e.started_at at time zone 'Africa/Cairo')::date as day,sum(e.elapsed_seconds) as seconds
    from public.time_entries e join people p on p.user_id=e.user_id
    where e.workspace_id=wid and e.state='stopped'
      and e.started_at>=start_day::timestamp at time zone 'Africa/Cairo'
      and e.started_at<end_day::timestamp at time zone 'Africa/Cairo'
    group by 1,2
  ), calendar as (
    select p.user_id,start_day+n as day,coalesce(t.working_days,array[0,1,2,3,4]) as days,
      t.hours,extract(dow from start_day+n)::int as weekday
    from people p cross join generate_series(0,end_day-start_day-1) n
    left join private.weekly_hour_targets t on t.workspace_id=wid and t.user_id=p.user_id
      and t.week_start=start_day+n-extract(dow from start_day+n)::int
  ), totals as (
    select c.user_id,coalesce(sum(l.seconds) filter(where not scheduled_only or c.weekday=any(c.days)),0)::bigint actual,
      coalesce(sum(l.seconds) filter(where c.hours is not null and (not scheduled_only or c.weekday=any(c.days))),0)::bigint planned,
      round(sum(c.hours/cardinality(c.days)) filter(where c.weekday=any(c.days)),2) target,
      count(*) filter(where c.hours is not null and c.weekday=any(c.days)) scheduled
    from calendar c left join logged l using(user_id,day) group by c.user_id
  )
  select p.user_id,coalesce(p.display_name,nullif(u.raw_user_meta_data->>'display_name',''),'Member '||left(p.user_id::text,8)),
    start_day,end_day-1,s.actual,s.planned,s.target,s.scheduled,coalesce(t.working_days,array[0,1,2,3,4]),
    private.can_plan_hours(wid,p.user_id)
  from people p join totals s using(user_id) join auth.users u on u.id=p.user_id
  left join private.weekly_hour_targets t on t.workspace_id=wid and t.user_id=p.user_id and t.week_start=start_day
  order by 2,1;
end $$;
