-- Shared management data follows the workspace and position, not a person's reporting tree.
set local lock_timeout='5s';

create or replace function private.workspace_reporting_members(wid uuid)
returns setof uuid language sql stable security invoker set search_path='' as $$
  with actor as (
    select m.user_id,m.role,m.department_code from public.workspace_members m
    where m.workspace_id=wid and m.user_id=(select auth.uid())
      and private.oauth_client() is null and private.current_account_is_approved()
  )
  select m.user_id from public.workspace_members m
  where m.workspace_id=wid and private.oauth_client() is null
    and private.current_account_is_approved()
    and (private.is_platform_admin()
      or exists(select 1 from actor a where a.user_id=m.user_id
        or a.role in ('owner','admin','md')
        or (a.role in ('head','manager','lead') and a.department_code is not null
          and a.department_code=m.department_code
          and (a.role=m.role or private.lower_task_role(a.role,m.role)))))
$$;

-- A second department head must not silently demote the first.
drop index if exists public.workspace_department_head;
create index workspace_department_heads on public.workspace_members(workspace_id,department_code)
  where role='head' and department_code is not null;
create or replace function private.replace_department_head()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.role='md' then new.department_code:=null; end if;
  return new;
end $$;

-- MD baseline includes listening. Explicit individual and built-in role overrides remain intact.
CREATE OR REPLACE FUNCTION private.workspace_feature_for(wid uuid, actor uuid, feature_name text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when not coalesce(feature_name=any(private.workspace_feature_names()),false) then false
    when private.is_platform_admin_actor(actor) and exists(select 1 from public.workspaces w where w.id=wid) then true
    else coalesce((
      select case
        when m.role='owner' then true
        when r.id is not null then feature_name=any(r.features)
        when feature_name='staff' and m.role<>'admin' then false
        else coalesce((b.section_access->>feature_name)::boolean,(o.settings->>feature_name)::boolean,case
          when feature_name='listening' then m.role in ('admin','md')
            or (m.department_code='DG' and m.role in ('head','manager','lead','analyst'))
          when feature_name in ('portfolio','reports') then m.role in ('admin','md')
            or (m.department_code='DG' and m.role in ('head','manager','lead','analyst'))
          else true
        end)
      end
      from public.workspace_members m
      left join private.workspace_custom_roles r on r.workspace_id=m.workspace_id and r.id=m.custom_role_id
      left join private.workspace_feature_overrides o on o.workspace_id=m.workspace_id and o.user_id=m.user_id
      left join private.workspace_builtin_permissions b on b.workspace_id=m.workspace_id and b.role_code=m.role
      where m.workspace_id=wid and m.user_id=actor
    ),false)
  end
$function$
;

-- Top-level management sees shared projects, clients and listening sources even before assignments exist.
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
      left join assignments s on s.account_id=a.id
      where a.workspace_id=wid and a.archived_at is null and a.account_group<>'int'
        and (actor_role in ('owner','admin','md') or s.account_id is not null) group by a.id,a.name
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
      'accounts',case when has_accounts then coalesce((select jsonb_agg(to_jsonb(c)||jsonb_build_object('seconds',
        coalesce((select sum(t.elapsed_seconds) from tracked t where t.account_id=c.id),0)) order by c.name,c.id) from clients c),'[]') end,
      'projects',case when has_projects then coalesce((select jsonb_agg(to_jsonb(p) order by p.name,p.id) from (
        select p.id,p.name,count(t.id) filter(where has_tasks) as assigned,
          count(t.id) filter(where has_tasks and t.status in ('approved','done')) as finished
        from public.projects p left join assigned t on t.project_id=p.id where p.workspace_id=wid
          and (actor_role in ('owner','admin','md') or t.id is not null) group by p.id,p.name) p),'[]') end,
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

-- Read access to submitted time follows the management roster, without expanding review/write permissions.
create function private.can_view_shared_time(wid uuid,author uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select private.current_account_is_approved() and private.can_use_workspace_feature(wid,'time')
    and (private.is_platform_admin() or exists(
      select 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=auth.uid()
        and m.role in ('owner','admin','md','head','manager','lead')))
    and author in (select private.workspace_reporting_members(wid))
$$;
revoke all on function private.can_view_shared_time(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function private.can_view_shared_time(uuid,uuid) to authenticated;

alter policy read_visible_time on public.time_entries using (
  ((select auth.uid())=user_id and private.workspace_role(workspace_id) is not null)
  or (state='stopped' and (private.can_review_time(workspace_id,user_id)
    or private.can_view_shared_time(workspace_id,user_id)))
);

create or replace function private.time_report_members(wid uuid,scope_code text)
returns table(user_id uuid,department_code text,role text,display_name text,can_review boolean)
language sql stable security definer set search_path='' as $$
  select m.user_id,m.department_code,m.role,nullif(m.display_name,''),private.can_review_time(wid,m.user_id)
  from public.workspace_members m
  where m.workspace_id=wid and private.current_account_is_approved()
    and private.can_use_workspace_feature(wid,'time')
    and ((scope_code='mine' and m.user_id=(select auth.uid()))
      or (scope_code='review' and private.can_review_time(wid,m.user_id))
      or (scope_code='visible' and (m.user_id=(select auth.uid())
        or private.can_view_shared_time(wid,m.user_id))))
$$;

-- Use the same eligibility rule in the account listing and the deletion transaction.
create function private.platform_account_deletable(member uuid)
returns boolean language sql stable security invoker set search_path='' as $$
  select private.is_platform_admin() and member is not null and member<>auth.uid()
    and exists(select 1 from auth.users u where u.id=member)
    and (not exists(select 1 from private.platform_administrators a where a.user_id=member)
      or exists(select 1 from private.platform_administrators a
        where a.user_id<>member and private.account_is_approved(a.user_id)))
    and not exists(select 1 from public.workspace_members m
      where m.user_id=member and m.role='owner' and not exists(
        select 1 from public.workspace_members other where other.workspace_id=m.workspace_id
          and other.role='owner' and other.user_id<>member and private.account_is_approved(other.user_id)))
    and not exists(select 1 from public.organization_members m
      where m.user_id=member and m.role='owner'
        and not exists(select 1 from public.organization_members other
          where other.organization_id=m.organization_id and other.role='owner'
            and other.user_id<>member and private.account_is_approved(other.user_id))
        and not exists(select 1 from public.workspaces w join public.workspace_members other on other.workspace_id=w.id
          where w.organization_id=m.organization_id and other.role='owner'
            and other.user_id<>member and private.account_is_approved(other.user_id)))
$$;
revoke all on function private.platform_account_deletable(uuid) from public,anon,authenticated,service_role;

create or replace function private.delete_platform_user(wid uuid,member uuid,confirmation text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); account auth.users%rowtype; member_workspace uuid;
begin
  perform private.platform_user_scope(wid,true);
  if member is null or member=actor then raise insufficient_privilege; end if;
  if not private.is_platform_admin() then
    if wid is null then raise insufficient_privilege; end if;
    return private.delete_staff_account(wid,member,confirmation);
  end if;
  perform pg_advisory_xact_lock(hashtextextended('platform-account-management',0));
  perform private.platform_user_scope(wid,true);
  select * into account from auth.users u where u.id=member for update;
  if not found then raise insufficient_privilege; end if;
  if (wid is null and not exists(select 1 from private.platform_administrators a where a.user_id=member))
    or (wid is not null and not exists(select 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=member))
    then raise insufficient_privilege; end if;
  for member_workspace in select m.workspace_id from public.workspace_members m where m.user_id=member order by m.workspace_id loop
    perform pg_advisory_xact_lock(hashtextextended(member_workspace::text,38));
  end loop;
  perform 1 from public.workspace_members m where m.user_id=member order by m.workspace_id for update;
  perform 1 from public.organization_members m where m.user_id=member order by m.organization_id for update;
  if private.platform_account_deletable(member) is not true then
    raise sqlstate 'PT409' using message='Keep an approved Super Admin and transfer sole ownership before deletion';
  end if;
  if confirmation is null or account.email is null or lower(trim(confirmation))<>lower(account.email)
    then raise check_violation using message='Account email does not match'; end if;
  if not private.consume_budget(actor,coalesce(wid,'00000000-0000-0000-0000-000000000000'::uuid),'mutation')
    then raise sqlstate 'PT429'; end if;
  insert into private.member_lifecycle_transactions values(txid_current(),actor);
  perform public.delete_own_account(member,confirmation);
  delete from private.member_lifecycle_transactions where transaction_id=txid_current();
  return jsonb_build_object('avatar_revision',account.raw_user_meta_data->>'avatar_revision',
    'avatar_cleanup_revision',account.raw_user_meta_data->>'avatar_cleanup_revision');
end $$;

CREATE OR REPLACE FUNCTION private.delete_staff_account(wid uuid, member uuid, confirmation text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor uuid:=(select auth.uid());
  account auth.users%rowtype;
  organization uuid;
  caller_role text;
  target_role text;
  platform_admin boolean;
begin
  if actor is null or member is null or actor=member or not private.current_account_is_approved()
    or private.can_manage_member_lifecycle(wid) is not true then raise insufficient_privilege; end if;

  if private.is_platform_admin() then
    return private.delete_platform_user(wid,member,confirmation);
  end if;
  select * into account from auth.users u where u.id=member for update;
  if not found then raise insufficient_privilege; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,38));
  perform 1 from public.workspace_members m where m.user_id=member or (m.workspace_id=wid and m.user_id=actor)
    order by m.workspace_id,m.user_id for update;
  perform 1 from public.organization_members m where m.user_id=member order by m.organization_id for update;
  select w.organization_id into organization from public.workspaces w where w.id=wid for key share;
  if not found then raise insufficient_privilege; end if;
  perform 1 from private.platform_administrators a where a.user_id=actor for share;
  platform_admin:=found and private.is_platform_admin();
  select case when private.is_platform_admin() then 'owner' else (select m.role from public.workspace_members m
    where m.workspace_id=wid and m.user_id=actor) end into caller_role;
  select m.role into target_role from public.workspace_members m where m.workspace_id=wid and m.user_id=member;
  if private.can_manage_member_lifecycle(wid) is not true or coalesce(caller_role,'') not in ('owner','admin','md')
    or target_role is null or (caller_role in ('admin','md') and target_role in ('owner','admin','md'))
    then raise insufficient_privilege; end if;

  if exists (select 1 from private.platform_administrators a where a.user_id=member)
    or exists (select 1 from public.workspace_members m where m.user_id=member and m.role='owner')
    or exists (select 1 from public.organization_members m where m.user_id=member and m.role='owner')
    then raise sqlstate 'PT409' using message='Account ownership must be transferred before deletion'; end if;

  if not platform_admin and (
    exists (select 1 from public.organization_members m where m.user_id=member and m.organization_id<>organization)
    or private.account_has_other_workspace_data(wid,member,account.email)
  ) then raise sqlstate 'PT403' using message='This account has access or records in another workspace'; end if;

  if account.email is null or confirmation is null or lower(trim(confirmation))<>lower(account.email)
    then raise check_violation using message='Account email does not match'; end if;
  if not private.consume_budget(actor,wid,'mutation') then raise sqlstate 'PT429'; end if;

  insert into private.member_lifecycle_transactions values(txid_current(),actor);
  perform public.delete_own_account(member,confirmation);
  delete from private.member_lifecycle_transactions where transaction_id=txid_current();
  return jsonb_build_object('avatar_revision',account.raw_user_meta_data->>'avatar_revision',
    'avatar_cleanup_revision',account.raw_user_meta_data->>'avatar_cleanup_revision');
end $function$
;

CREATE OR REPLACE FUNCTION private.platform_user_accounts(wid uuid)
 RETURNS TABLE(member_id uuid, email text, display_name text, job_title text, member_role text, department_code text, created_at timestamp with time zone, approval_pending boolean, editable boolean, deletable boolean, custom_role_name text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller text:=private.platform_user_scope(wid,false);
  actor uuid:=(select auth.uid());
  can_manage boolean:=wid is null or private.can_manage_workspace_feature(wid,'staff');
begin
  if wid is null then
    return query select u.id,u.email::text,coalesce(left(u.raw_user_meta_data->>'display_name',80),''),
      coalesce(left(u.raw_user_meta_data->>'job_title',100),''),'super_admin'::text,null::text,u.created_at,
      not private.account_is_approved(u.id),true,private.platform_account_deletable(u.id),null::text
      from private.platform_administrators a join auth.users u on u.id=a.user_id;
  else
    return query select d.member_id,d.email,d.display_name,d.job_title,
      case when a.user_id is not null then 'super_admin' else d.member_role end,
      d.department_code,u.created_at,not private.account_is_approved(u.id),
      can_manage and a.user_id is null and u.id<>actor and d.member_role<>'owner'
        and (caller<>'admin' or d.member_role not in ('admin','md')),
      case when private.is_platform_admin() then private.platform_account_deletable(u.id)
        else can_manage and a.user_id is null and u.id<>actor and d.member_role<>'owner'
        and (caller<>'admin' or d.member_role not in ('admin','md')) end,
      r.name
    from private.staff_directory(wid) d join auth.users u on u.id=d.member_id
    join public.workspace_members m on m.workspace_id=wid and m.user_id=d.member_id
    left join private.workspace_custom_roles r on r.workspace_id=wid and r.id=m.custom_role_id
    left join private.platform_administrators a on a.user_id=d.member_id;
  end if;
end $function$
;

notify pgrst,'reload schema';
