begin;
set local lock_timeout='5s';

create table private.weekly_hour_targets (
  workspace_id uuid not null,
  user_id uuid not null,
  week_start date not null check(extract(dow from week_start)=0),
  hours numeric(5,2) not null check(hours between 0 and 168),
  working_days integer[] not null,
  assigned_by uuid not null,
  primary key(workspace_id,user_id,week_start),
  foreign key(workspace_id,user_id) references public.workspace_members(workspace_id,user_id) on delete cascade
);
alter table private.weekly_hour_targets enable row level security;
revoke all on private.weekly_hour_targets from public,anon,authenticated,service_role;

create function private.can_plan_hours(wid uuid,member uuid)
returns boolean language sql stable set search_path='' as $$
  select auth.uid()<>member and private.current_account_is_approved()
    and private.can_edit_workspace_feature(wid,'time') and private.oauth_client() is null
    and not private.is_platform_admin_actor(member)
    and exists(
      select 1 from public.workspace_members m
      left join public.workspace_members a on a.workspace_id=m.workspace_id and a.user_id=auth.uid()
      where m.workspace_id=wid and m.user_id=member and (
        private.is_platform_admin() or (a.role='owner' and m.role<>'owner')
        or (a.role in ('admin','md') and m.role not in ('owner','admin','md'))
        or (a.role in ('head','manager','lead') and a.department_code=m.department_code
          and private.lower_task_role(a.role,m.role))))
$$;

create function public.set_weekly_hours(wid uuid,member uuid,week_of date,target numeric,days integer[])
returns void language plpgsql security definer set search_path='' as $$
begin
  perform 1 from public.workspace_members m where m.workspace_id=wid and m.user_id in (auth.uid(),member)
    order by m.user_id for share;
  if private.can_plan_hours(wid,member) is not true then raise insufficient_privilege; end if;
  if week_of is null or not isfinite(week_of) or extract(dow from week_of)<>0
    or days is null or cardinality(days) not between 1 and 7 or array_ndims(days)<>1
    or (select count(distinct d) from unnest(days) d where d between 0 and 6)<>cardinality(days)
    or target is null or target<>round(target,2) or target not between 0 and 24*cardinality(days)
    then raise invalid_parameter_value; end if;
  if not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429'; end if;
  insert into private.weekly_hour_targets as t(workspace_id,user_id,week_start,hours,working_days,assigned_by)
    values(wid,member,week_of,target,days,auth.uid())
    on conflict(workspace_id,user_id,week_start) do update
      set hours=excluded.hours,working_days=excluded.working_days,assigned_by=excluded.assigned_by
      where (t.hours,t.working_days) is distinct from (excluded.hours,excluded.working_days);
end $$;

create function public.working_hours(wid uuid,anchor_day date,period_unit text,scheduled_only boolean)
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
  with people as materialized (select * from private.time_report_members(wid,'visible')),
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
revoke all on function private.can_plan_hours(uuid,uuid),public.set_weekly_hours(uuid,uuid,date,numeric,integer[]),
  public.working_hours(uuid,date,text,boolean) from public,anon,authenticated,service_role;
grant execute on function public.set_weekly_hours(uuid,uuid,date,numeric,integer[]), public.working_hours(uuid,date,text,boolean) to authenticated;
commit;
