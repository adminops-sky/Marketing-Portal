create table private.mission_task_steps (
  id bigint generated always as identity primary key,
  task_id uuid not null references public.tasks(id) on delete cascade,
  happened_at timestamptz not null default clock_timestamp(),
  status text not null,
  event_kind text not null check (event_kind in ('snapshot','created','moved'))
);
create index mission_task_steps_task_idx on private.mission_task_steps(task_id,id desc);
revoke all on private.mission_task_steps from public,anon,authenticated,service_role;

create function private.record_mission_task_step() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_op='INSERT' or new.status is distinct from old.status then
    insert into private.mission_task_steps(task_id,status,event_kind)
    values(new.id,new.status,case when tg_op='INSERT' then 'created' else 'moved' end);
  end if;
  return new;
end $$;
revoke all on function private.record_mission_task_step() from public,anon,authenticated,service_role;
create trigger record_mission_task_step after insert or update of status on public.tasks
  for each row execute function private.record_mission_task_step();

-- Earlier stage changes cannot be reconstructed from the current status.
insert into private.mission_task_steps(task_id,status,event_kind)
select id,status,'snapshot' from public.tasks;

create function private.mission_team_tasks(wid uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  with roster as materialized (
    select m.user_id,m.role,
      coalesce(nullif(m.display_name,''),nullif(left(u.raw_user_meta_data->>'display_name',80),''),
        case when contact.allowed then u.email end,'Team member') as name,
      case when contact.allowed then coalesce(nullif(m.job_title,''),nullif(left(u.raw_user_meta_data->>'job_title',100),'')) end as title
    from private.workspace_reporting_members(wid) r(id)
    join public.workspace_members m on m.workspace_id=wid and m.user_id=r.id
    join auth.users u on u.id=r.id
    cross join (select private.can_use_workspace_feature(wid,'team') or private.can_use_workspace_feature(wid,'staff') as allowed) contact
    where r.id<>auth.uid() and private.can_use_workspace_feature(wid,'tasks')
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',r.user_id,'name',r.name,'role',r.role,
    'title',r.title,'finished',tasks.finished,'tasks',tasks.current) order by r.name,r.user_id),'[]'::jsonb)
  from roster r cross join lateral (
    select count(*) filter(where t.status in ('approved','done')) as finished,
      coalesce(jsonb_agg(jsonb_build_object('id',t.id,'title',t.title,'status',t.status,'due',t.due_on,
        'steps',(select jsonb_agg(jsonb_build_object('kind',s.event_kind,'status',s.status,'at',s.happened_at)
          order by s.id desc) from private.mission_task_steps s where s.task_id=t.id))
        order by case t.status when 'doing' then 0 when 'changes' then 1 when 'review' then 2 else 3 end,
          t.due_on nulls last,t.title,t.id) filter(where t.status not in ('approved','done','cancelled')),'[]'::jsonb) as current
    from public.tasks t where t.workspace_id=wid and t.assignee=r.user_id
  ) tasks
$$;
create function public.mission_team_tasks(wid uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
  select private.mission_team_tasks(wid)
$$;
revoke all on function private.mission_team_tasks(uuid),public.mission_team_tasks(uuid) from public,anon,authenticated,service_role;
grant execute on function private.mission_team_tasks(uuid),public.mission_team_tasks(uuid) to authenticated;
