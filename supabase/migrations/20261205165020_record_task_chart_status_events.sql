set local lock_timeout = '5s';

-- Capture actual transitions for the chart. Existing snapshots remain snapshots.
create function private.record_mission_task_step()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if tg_op='INSERT' or new.status is distinct from old.status then
    insert into private.mission_task_steps(task_id,happened_at,status,event_kind)
    values(new.id,statement_timestamp(),new.status,case when tg_op='INSERT' then 'created' else 'moved' end);
  end if;
  return null;
end $$;

revoke all on function private.record_mission_task_step() from public,anon,authenticated,service_role;

create trigger record_mission_task_step after insert or update of status on public.tasks
  for each row execute function private.record_mission_task_step();
