set local lock_timeout = '5s';

create table private.management_task_history (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  task_id uuid not null,
  happened_at timestamptz not null default clock_timestamp(),
  assignee uuid,
  creator uuid not null,
  status text not null,
  due_on date,
  deleted boolean not null default false,
  submitted boolean not null default false,
  completed boolean not null default false,
  reviewed boolean not null default false
);
create index management_history_task_cutoff
  on private.management_task_history(workspace_id,task_id,happened_at desc,id desc);
create index management_history_workspace_event
  on private.management_task_history(workspace_id,happened_at) where deleted or submitted or completed or reviewed;

create table private.management_history_start (
  singleton boolean primary key default true check (singleton),
  captured_at timestamptz not null
);
create table private.management_advisor_pilots (
  workspace_id uuid primary key references public.workspaces(id) on delete cascade
);
alter table private.management_task_history enable row level security;
alter table private.management_history_start enable row level security;
alter table private.management_advisor_pilots enable row level security;
revoke all on private.management_task_history,private.management_history_start,private.management_advisor_pilots
  from public,anon,authenticated,service_role;

create function private.management_advisor_role(wid uuid)
returns text language plpgsql stable security invoker set search_path='' as $$
declare
  actor uuid := auth.uid();
  actor_role text := case when private.is_platform_admin() then 'owner' else (
    select m.role from public.workspace_members m where m.workspace_id=wid and m.user_id=actor) end;
begin
  if actor is null or private.oauth_client() is not null or private.current_account_is_approved() is not true
    or coalesce(actor_role,'') not in ('owner','admin','md','head','manager','lead')
    or private.can_use_workspace_feature(wid,'tasks') is not true
    or not exists(select 1 from public.workspaces w where w.id=wid) then raise insufficient_privilege; end if;
  return actor_role;
end $$;
revoke all on function private.management_advisor_role(uuid) from public,anon,authenticated,service_role;

create function private.management_advisor_pilot(wid uuid,next_enabled boolean)
returns boolean language plpgsql security definer set search_path='' as $$
declare actor_role text := private.management_advisor_role(wid);
begin
  if next_enabled is not null then
    if actor_role not in ('owner','admin') then raise insufficient_privilege; end if;
    if not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429'; end if;
    if next_enabled then
      insert into private.management_advisor_pilots(workspace_id) values(wid) on conflict do nothing;
    else
      delete from private.management_advisor_pilots p where p.workspace_id=wid;
    end if;
    return next_enabled;
  end if;
  return exists(select 1 from private.management_advisor_pilots p where p.workspace_id=wid);
end $$;

create function public.management_advisor_pilot(wid uuid,next_enabled boolean)
returns boolean language sql security invoker set search_path='' as $$
  select private.management_advisor_pilot(wid,next_enabled);
$$;

revoke all on function private.management_advisor_pilot(uuid,boolean),public.management_advisor_pilot(uuid,boolean)
  from public,anon,authenticated,service_role;
grant execute on function private.management_advisor_pilot(uuid,boolean),public.management_advisor_pilot(uuid,boolean) to authenticated;

create function private.record_management_task_history()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if tg_op='DELETE' then
    insert into private.management_task_history(workspace_id,task_id,assignee,creator,status,due_on,deleted)
    values(old.workspace_id,old.id,old.assignee,old.created_by,old.status,old.due_on,true);
  elsif tg_op='INSERT' then
    -- A task inserted in a terminal state supplies no completion or review timestamp.
    insert into private.management_task_history(workspace_id,task_id,assignee,creator,status,due_on)
    values(new.workspace_id,new.id,new.assignee,new.created_by,new.status,new.due_on);
  elsif (new.status,new.assignee,new.due_on,new.reviewed_at,new.created_by)
      is distinct from (old.status,old.assignee,old.due_on,old.reviewed_at,old.created_by) then
    insert into private.management_task_history(workspace_id,task_id,assignee,creator,status,due_on,submitted,completed,reviewed)
    values(new.workspace_id,new.id,new.assignee,new.created_by,new.status,new.due_on,
      new.status='review' and old.status<>'review',
      new.status in ('approved','done') and old.status not in ('approved','done'),
      new.reviewed_at is not null and new.reviewed_at is distinct from old.reviewed_at);
  end if;
  return null;
end $$;
revoke all on function private.record_management_task_history() from public,anon,authenticated,service_role;

-- Installing the trigger locks writes through the initial snapshot. Seeded rows establish state only.
create trigger record_management_task_history
  after insert or update of status,assignee,due_on,reviewed_at,created_by or delete on public.tasks
  for each row execute function private.record_management_task_history();
insert into private.management_history_start(captured_at) values(clock_timestamp());
insert into private.management_task_history(workspace_id,task_id,happened_at,assignee,creator,status,due_on)
select t.workspace_id,t.id,c.captured_at,t.assignee,t.created_by,t.status,t.due_on
from public.tasks t cross join private.management_history_start c;

create function private.management_advisor_kpis(wid uuid)
returns jsonb language plpgsql stable security definer set search_path='' set timezone='UTC' as $$
declare
  actor_role text := private.management_advisor_role(wid);
  compares_departments boolean := actor_role in ('owner','admin','md');
  cutoff timestamptz := statement_timestamp();
  current_start timestamptz := ((cutoff at time zone 'Africa/Cairo') - interval '28 days') at time zone 'Africa/Cairo';
  prior_start timestamptz := ((cutoff at time zone 'Africa/Cairo') - interval '56 days') at time zone 'Africa/Cairo';
  capture_start timestamptz;
begin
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

create function public.management_advisor_kpis(wid uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
  select private.management_advisor_kpis(wid);
$$;

revoke all on function private.management_advisor_kpis(uuid),public.management_advisor_kpis(uuid)
  from public,anon,authenticated,service_role;
grant execute on function private.management_advisor_kpis(uuid),public.management_advisor_kpis(uuid) to authenticated;
