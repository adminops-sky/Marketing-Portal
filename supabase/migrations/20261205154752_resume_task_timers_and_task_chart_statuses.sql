set local lock_timeout='5s';

-- The partial index keeps the resume lookup independent of past manual or reviewed entries.
create index time_entries_resumable_task_idx on public.time_entries
  (workspace_id,user_id,task_id,ended_at desc,id desc)
  where state='stopped' and review_status='pending' and entry_source='timer';

create or replace function private.change_live_timer(wid uuid,command text,expected uuid,tid uuid,entry_note text,kind text,account uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); entry public.time_entries; stamp timestamptz; task_title text; resumed boolean := false;
begin
  if actor is null or private.oauth_client() is not null or not private.current_account_is_approved() or not private.can_edit_workspace_feature(wid,'time')
    or coalesce(private.workspace_role(wid),'viewer')='viewer' then raise insufficient_privilege; end if;
  if command is null or command not in ('start','pause','resume','stop') then raise check_violation; end if;
  perform pg_advisory_xact_lock(hashtextextended(actor::text,5));
  if actor is null or private.oauth_client() is not null or not private.current_account_is_approved() or not private.can_edit_workspace_feature(wid,'time')
    or coalesce(private.workspace_role(wid),'viewer')='viewer' then raise insufficient_privilege; end if;

  if command='start' then
    if not private.can_use_workspace_feature(wid,'tasks') then raise insufficient_privilege; end if;
    if tid is null then raise sqlstate 'PT422' using message='Select a task before starting the timer'; end if;
    if kind is null or kind not in ('task','meeting') then raise check_violation; end if;
    select t.title into task_title from public.tasks t where t.workspace_id=wid and t.id=tid and t.status<>'cancelled'
      and (private.is_platform_admin() or private.can_see_task(wid,t.assignee,t.created_by)) for share;
    if not found then raise foreign_key_violation using message='Select a visible task from this workspace'; end if;
    select * into entry from public.time_entries e
      where e.workspace_id=wid and e.user_id=actor and e.task_id=tid
        and e.state in ('running','paused') for update;
    if not found then
      select * into entry from public.time_entries e
        where e.workspace_id=wid and e.user_id=actor and e.task_id=tid
          and e.state='stopped' and e.review_status='pending' and e.entry_source='timer'
        order by e.ended_at desc,e.id desc limit 1 for update;
    end if;
    resumed := entry.id is not null;
    if entry.state is distinct from 'running' then
      if not private.consume_budget(actor,wid,'mutation') then raise sqlstate 'PT429'; end if;
      stamp:=clock_timestamp();
      if resumed then
        update public.time_entries set state='running', resumed_at=stamp, ended_at=null
          where id=entry.id returning * into entry;
      else
        perform private.require_time_account(wid,account,null);
        insert into public.time_entries(workspace_id,user_id,task_id,note,entry_kind,account_id,state,started_at,resumed_at)
          values(wid,actor,tid,coalesce(entry_note,''),kind,account,'running',stamp,stamp) returning * into entry;
      end if;
    end if;
  else
    select * into entry from public.time_entries where id=expected and workspace_id=wid and user_id=actor for update;
    if not found or entry.state='stopped' or
      (command='pause' and entry.state<>'running') or (command='resume' and entry.state<>'paused') then
      raise sqlstate 'PT409' using message='The active timer changed';
    end if;
    if not private.consume_budget(actor,wid,'mutation') then raise sqlstate 'PT429'; end if;
    stamp:=clock_timestamp();
    update public.time_entries set
      elapsed_seconds=entry.elapsed_seconds+coalesce(greatest(0,floor(extract(epoch from stamp-entry.resumed_at)))::int,0),
      resumed_at=case when command='resume' then stamp end,
      ended_at=case when command='stop' then stamp end,
      state=case command when 'pause' then 'paused' when 'resume' then 'running' else 'stopped' end
      where id=expected returning * into entry;
    if command='stop' then return null; end if;
    select t.title into task_title from public.tasks t where t.workspace_id=wid and t.id=entry.task_id;
  end if;
  return jsonb_build_object('id',entry.id,'task_id',entry.task_id,'note',entry.note,'state',entry.state,
    'elapsed_seconds',entry.elapsed_seconds,'resumed_at',entry.resumed_at,'title',task_title,'continued',resumed);
end $$;

alter table private.mission_task_steps enable row level security;
create index mission_task_steps_happened_at_idx on private.mission_task_steps(happened_at,task_id)
  where event_kind<>'snapshot';

create or replace function private.command_center_period_analytics(wid uuid, period_unit text, anchor_day date)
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
    ), completion_counts as (
      select c.member_id,date_trunc(bucket_unit,c.completed_at at time zone 'Africa/Cairo') as bucket,count(*) as total
      from private.task_first_completions c join roster r on r.id=c.member_id
      where has_tasks and c.workspace_id=wid and c.completed_at >= period_start at time zone 'Africa/Cairo'
        and c.completed_at < period_end at time zone 'Africa/Cairo' and c.completed_at <= statement_timestamp()
      group by c.member_id,2
    ), period_tasks as materialized (
      select date_trunc(bucket_unit,created_at at time zone 'Africa/Cairo') as bucket,status,assignee from assigned
      where has_tasks and created_at >= period_start at time zone 'Africa/Cairo'
        and created_at < period_end at time zone 'Africa/Cairo' and created_at <= statement_timestamp()
    ), created_counts as (
      select assignee,bucket,count(*) as total from period_tasks group by assignee,bucket
    ), stage_counts as (
      select t.assignee,date_trunc(bucket_unit,s.happened_at at time zone 'Africa/Cairo') as bucket,s.status,count(*) as total
      from public.tasks t join roster r on r.id=t.assignee join private.mission_task_steps s on s.task_id=t.id
      where has_tasks and period_unit<>'week' and t.workspace_id=wid and s.event_kind<>'snapshot'
        and s.happened_at >= period_start at time zone 'Africa/Cairo'
        and s.happened_at < period_end at time zone 'Africa/Cairo' and s.happened_at <= statement_timestamp()
      group by t.assignee,2,s.status
    ), stage_buckets as (
      select assignee,bucket,jsonb_object_agg(status,total) as counts from stage_counts group by assignee,bucket
    ), member_buckets as (
      select r.id,b.bucket,stages.counts,sum(coalesce(c.total,0)) over member_window as total,
        sum(coalesce(work.total,0)) over member_window as created
      from roster r cross join buckets b
      left join completion_counts c on c.member_id=r.id and c.bucket=b.bucket
      left join created_counts work on work.assignee=r.id and work.bucket=b.bucket
      left join stage_buckets stages on stages.assignee=r.id and stages.bucket=b.bucket
      where has_tasks and period_unit<>'week'
      window member_window as (partition by r.id order by b.bucket)
    ), member_progress as (
      select id,jsonb_agg(jsonb_build_object(
        'day',case when bucket_unit='hour' then to_char(bucket,'YYYY-MM-DD"T"HH24:MI') else to_char(bucket,'YYYY-MM-DD') end,
        'total',total,'created',created,'statuses',coalesce(counts,'{}'::jsonb)) order by bucket) as series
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
create function private.task_progress_statuses(wid uuid, department text, only_mine boolean)
returns table(assignee uuid,active bigint,in_review bigint,finished bigint,rated bigint,rating_points bigint,statuses jsonb)
language sql stable security definer set search_path='' as $$
  with caller as materialized (
    select private.workspace_role(wid) as role,private.is_platform_admin() as platform
    where auth.uid() is not null and private.oauth_client() is null
      and private.current_account_is_approved() and private.can_use_workspace_feature(wid,'tasks')
  ), roster as materialized (
    select member from private.workspace_reporting_members(wid) member
  ), counts as (
    select t.assignee,t.status,count(*) as total,count(t.review_rating) as ratings,coalesce(sum(t.review_rating),0) as points
    from public.tasks t cross join caller c
    where t.workspace_id=wid and (not only_mine or t.assignee=(select auth.uid()))
      and (department is null or t.assignee in (select private.department_task_assignees(wid,department)))
      and (case when c.role in ('owner','admin','md','head','manager','lead') or c.platform
        then t.assignee in (select member from roster)
        else private.can_see_task(wid,t.assignee,t.created_by) end)
    group by t.assignee,t.status
  )
  select assignee,coalesce(sum(total) filter(where status in ('backlog','todo','doing','changes')),0)::bigint,
    coalesce(sum(total) filter(where status='review'),0)::bigint,
    coalesce(sum(total) filter(where status in ('approved','done')),0)::bigint,
    coalesce(sum(ratings) filter(where status<>'cancelled'),0)::bigint,
    coalesce(sum(points) filter(where status<>'cancelled'),0)::bigint,jsonb_object_agg(status,total)
  from counts group by assignee
$$;
create function public.task_progress_statuses(wid uuid, department text, only_mine boolean)
returns table(assignee uuid,active bigint,in_review bigint,finished bigint,rated bigint,rating_points bigint,statuses jsonb)
language sql stable security invoker set search_path='' as $$
  select * from private.task_progress_statuses(wid,department,only_mine)
$$;
revoke all on function private.task_progress_statuses(uuid,text,boolean),public.task_progress_statuses(uuid,text,boolean)
  from public,anon,authenticated,service_role;
grant execute on function private.task_progress_statuses(uuid,text,boolean),public.task_progress_statuses(uuid,text,boolean) to authenticated;

-- Serialize keyword writers and keep privilege elevation outside the exposed schema.
alter function public.set_signal_keyword_rules(uuid,jsonb) set schema private;
create or replace function private.set_signal_keyword_rules(wid uuid,new_rules jsonb)
returns void language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null or private.oauth_client() is not null
      or private.can_manage_workspace_feature(wid,'listening') is not true or not private.can_open_listening(wid)
      or coalesce(private.workspace_role(wid),'') not in ('owner','admin','manager','analyst') then
    raise insufficient_privilege;
  end if;
  if new_rules is null or jsonb_typeof(new_rules)<>'object' or octet_length(new_rules::text)>60000 then
    raise check_violation;
  end if;
  if exists(select 1 from jsonb_each(new_rules) r where r.key not in ('safety','delivery','price','service','quality','availability','other')
      or case when jsonb_typeof(r.value)='array' then jsonb_array_length(r.value)>24 else true end) then
    raise check_violation;
  end if;
  if exists(select 1 from jsonb_each(new_rules) r cross join lateral jsonb_array_elements(r.value) v
    where jsonb_typeof(v)<>'string' or char_length(btrim(v #>> '{}')) not between 1 and 80) then
    raise check_violation;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,792));
  if not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429'; end if;
  insert into private.workspace_signal_keywords(workspace_id,rules) values(wid,new_rules)
    on conflict(workspace_id) do update set rules=excluded.rules;
end $$;

create function public.set_signal_keyword_rules(wid uuid,new_rules jsonb)
returns void language sql security invoker set search_path='' as $$
  select private.set_signal_keyword_rules(wid,new_rules)
$$;

alter function public.signal_keyword_rules(uuid) set schema private;
create function public.signal_keyword_rules(wid uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
  select private.signal_keyword_rules(wid)
$$;
revoke all on function public.set_signal_keyword_rules(uuid,jsonb),public.signal_keyword_rules(uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.set_signal_keyword_rules(uuid,jsonb),public.signal_keyword_rules(uuid) to authenticated;

create function public.save_signal_topic_keywords(wid uuid,topic text,expected_phrases jsonb,new_phrases jsonb)
returns void language plpgsql security invoker set search_path='' as $$
declare rules jsonb;
begin
  if auth.uid() is null or private.oauth_client() is not null
    or private.can_manage_workspace_feature(wid,'listening') is not true then raise insufficient_privilege; end if;
  if topic is null or topic not in ('safety','delivery','price','service','quality','availability','other')
    or jsonb_typeof(expected_phrases) is distinct from 'array' or jsonb_typeof(new_phrases) is distinct from 'array' then
    raise check_violation;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,792));
  rules:=public.signal_keyword_rules(wid);
  if rules is null then raise insufficient_privilege; end if;
  if coalesce(rules->topic,'[]'::jsonb) is distinct from expected_phrases then raise sqlstate 'PT409'; end if;
  perform public.set_signal_keyword_rules(wid,jsonb_set(rules,array[topic],new_phrases));
end $$;
revoke all on function public.save_signal_topic_keywords(uuid,text,jsonb,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.save_signal_topic_keywords(uuid,text,jsonb,jsonb) to authenticated;

notify pgrst,'reload schema';
