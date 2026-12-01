create index time_entries_workspace_task_idx on public.time_entries(workspace_id,task_id) where task_id is not null;

create function private.delete_workspace_task(wid uuid,tid uuid,confirmation text)
returns void language plpgsql security definer set search_path='' as $$
declare item public.tasks; actor uuid:=(select auth.uid());
begin
  if not private.current_account_is_approved()
    or not private.can_manage_workspace_feature(wid,'tasks')
    or not private.can_assign_team_member(wid,null) then raise insufficient_privilege; end if;
  -- A task lock also serializes deletion with new timer entries and assignments.
  select * into item from public.tasks t where t.workspace_id=wid and t.id=tid for update;
  if not found then raise no_data_found; end if;
  perform 1 from public.workspace_members m where m.workspace_id=wid and m.user_id in (actor,item.assignee)
    order by m.user_id for share;
  if not private.can_manage_workspace_feature(wid,'tasks')
    or not private.can_assign_team_member(wid,item.assignee) then raise insufficient_privilege; end if;
  if confirmation is distinct from item.title then raise check_violation; end if;
  if exists(select 1 from public.time_entries e where e.workspace_id=wid and e.task_id=tid and e.state in ('running','paused'))
    then raise sqlstate 'PT409' using message='Stop the timer before deleting this task'; end if;
  if not private.consume_budget(actor,wid,'mutation') then raise sqlstate 'PT429'; end if;

  update public.time_entries e set task_id=null,note=case when trim(e.note)='' then item.title else e.note end
    where e.workspace_id=wid and e.task_id=tid;
  delete from public.tasks t where t.workspace_id=wid and t.id=tid;
end $$;

create function public.delete_workspace_task(wid uuid,tid uuid,confirmation text)
returns void language sql security invoker set search_path='' as $$
  select private.delete_workspace_task(wid,tid,confirmation)
$$;

revoke all on function private.delete_workspace_task(uuid,uuid,text),public.delete_workspace_task(uuid,uuid,text)
  from public,anon,authenticated,service_role;
grant execute on function private.delete_workspace_task(uuid,uuid,text),public.delete_workspace_task(uuid,uuid,text) to authenticated;
