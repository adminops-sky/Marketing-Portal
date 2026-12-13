begin;
create function private.management_advisor_period(wid uuid,from_day date,to_day date)
returns jsonb language plpgsql stable security definer set search_path='' set timezone='UTC' as $$
declare
  actor_role text := private.management_advisor_role(wid);
  compares_departments boolean := actor_role in ('owner','admin','md');
  cutoff timestamptz := least(statement_timestamp(),(to_day+1)::timestamp at time zone 'Africa/Cairo');
  current_start timestamptz := from_day::timestamp at time zone 'Africa/Cairo';
  prior_start timestamptz := (from_day-(to_day-from_day+1))::timestamp at time zone 'Africa/Cairo';
  capture_start timestamptz;
begin
  perform private.check_dashboard_days(from_day,to_day);
  if not exists(select 1 from private.management_advisor_pilots p where p.workspace_id=wid) then return 'false'::jsonb; end if;
  select greatest(h.captured_at,w.created_at) into capture_start
  from private.management_history_start h cross join public.workspaces w where w.id=wid;

  return (
    with member_scopes as materialized (
      select m.user_id,m.department_code
      from public.workspace_members m
      where m.workspace_id=wid
        and (compares_departments or m.user_id in (select private.workspace_reporting_members(wid)))
    ), windows(label,starts_at,ends_at) as (
      values ('current',current_start,cutoff),('baseline',prior_start,current_start)
    ), latest_records as (
      select t.id,t.title,t.assignee,t.created_by as creator
      from public.tasks t where t.workspace_id=wid
      union all
      select h.task_id,null,h.assignee,h.creator
      from private.management_task_history h
      where h.workspace_id=wid and h.deleted and h.happened_at>=prior_start and h.happened_at<=cutoff
        and not exists(select 1 from public.tasks t where t.workspace_id=wid and t.id=h.task_id)
    ), allowed as materialized (
      select t.id,t.title
      from latest_records t
      where (compares_departments or t.assignee in (select m.user_id from member_scopes m))
        and (private.can_see_task(wid,t.assignee,t.creator) or private.can_read_report_assignment(wid,t.assignee))
    ), historical as materialized (
      select h.*,t.title
      from private.management_task_history h join allowed t on t.id=h.task_id
      where h.workspace_id=wid and h.happened_at>=prior_start and h.happened_at<=cutoff
        and (h.submitted or h.completed or h.reviewed)
    ), completion as (
      select distinct on (w.label,h.task_id) w.label,h.*
      from windows w join historical h on h.completed and h.happened_at>=w.starts_at and h.happened_at<w.ends_at
      order by w.label,h.task_id,h.happened_at desc,h.id desc
    ), submissions as (
      select distinct on (w.label,h.task_id) w.label,w.ends_at,h.*
      from windows w join historical h on h.submitted and h.happened_at>=w.starts_at and h.happened_at<w.ends_at
      order by w.label,h.task_id,h.happened_at,h.id
    ), facts as (
      select 'backlog' as kind,w.label,t.id,t.title,h.assignee,h.creator,h.status,h.due_on,w.ends_at as happened_at,
        null::timestamptz as related_at,
        case when h.due_on is not null then (h.due_on<(w.ends_at at time zone 'Africa/Cairo')::date)::int end::numeric as value
      from windows w cross join allowed t
      cross join lateral (
        select h.assignee,h.creator,h.status,h.due_on,h.deleted
        from private.management_task_history h
        where h.workspace_id=wid and h.task_id=t.id and (h.happened_at<w.ends_at
          or (w.label='current' and h.happened_at=w.ends_at))
        order by h.happened_at desc,h.id desc limit 1
      ) h
      where w.ends_at>=capture_start and not h.deleted and h.status not in ('approved','done','cancelled')
      union all
      select 'delivery',h.label,h.task_id,h.title,h.assignee,h.creator,h.status,h.due_on,h.happened_at,null,
        case when h.due_on is not null then ((h.happened_at at time zone 'Africa/Cairo')::date<=h.due_on)::int end
      from completion h
      union all
      select 'review',s.label,s.task_id,s.title,s.assignee,s.creator,s.status,s.due_on,
        s.happened_at,r.happened_at,extract(epoch from r.happened_at-s.happened_at)
      from submissions s
      left join lateral (
        select r.happened_at, r.reviewed, r.assignee
        from historical r
        where r.task_id=s.task_id and (r.reviewed or r.submitted)
          and (r.happened_at,r.id)>(s.happened_at,s.id) and r.happened_at<s.ends_at
        order by r.happened_at,r.id limit 1
      ) r on r.reviewed and r.assignee is not distinct from s.assignee
    ), scoped_facts as materialized (
      select f.*,
        case when not compares_departments then 'team'
          when m.department_code is null then 'department-none' else 'department-'||m.department_code end as scope
      from facts f left join member_scopes m on m.user_id=f.assignee
      where (compares_departments or m.user_id is not null)
        and (private.can_see_task(wid,f.assignee,f.creator) or private.can_read_report_assignment(wid,f.assignee))
      limit 8001
    ), scopes(id,label,kind) as (
      select 'department-'||d.code,d.name,'department'
      from public.workspace_departments d where d.workspace_id=wid and compares_departments
      union all select 'department-none','No department','department'
        where compares_departments and exists(select 1 from scoped_facts where scope='department-none')
      union all select 'team','Your reporting team','team' where not compares_departments
    )
    select case when (select count(*) from scoped_facts)>8000 then null else jsonb_build_object(
      'captureSince',capture_start,
      'current',jsonb_build_object('start',current_start,'end',cutoff),
      'baseline',jsonb_build_object('start',prior_start,'end',current_start),
      'scopes',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'label',label,'kind',kind) order by label,id),'[]') from scopes),
      'rows',(select coalesce(jsonb_agg(jsonb_build_object('id',f.id,'scope',f.scope,'kind',f.kind,'window',f.label,
        'title',f.title,'status',f.status,'due',f.due_on,'at',f.happened_at,'relatedAt',f.related_at,'value',f.value)
        order by f.title,f.id), '[]') from scoped_facts f)
    ) end
  );
end $$;

create function public.management_advisor_period(wid uuid,from_day date,to_day date)
returns jsonb language sql stable security invoker set search_path='' as $$
  select private.management_advisor_period(wid,from_day,to_day);
$$;

revoke all on function private.management_advisor_period(uuid,date,date),public.management_advisor_period(uuid,date,date)
  from public,anon,authenticated,service_role;
grant execute on function private.management_advisor_period(uuid,date,date),public.management_advisor_period(uuid,date,date) to authenticated;
commit;
