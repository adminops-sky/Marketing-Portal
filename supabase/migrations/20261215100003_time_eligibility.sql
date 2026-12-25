set local lock_timeout='5s';

-- Review scope and personal logging have different authority. A platform role on
-- its own does not constitute employment, including for legacy timer RPCs.
create function private.workspace_time_capabilities(wid uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  with actor as (
    select m.role,private.can_edit_workspace_feature(wid,'time') as writable,
      not private.member_action_blocked(wid,auth.uid(),'time_entries.update') as edits,
      not private.member_action_blocked(wid,auth.uid(),'time_entries.insert') as adds,
      not private.member_action_blocked(wid,auth.uid(),'time_entries.delete') as removes,
      not private.member_action_blocked(wid,auth.uid(),'time_entry_notes.insert') as notes
    from (select auth.uid() as id) a left join public.workspace_members m on m.workspace_id=wid and m.user_id=a.id
    where private.current_account_is_approved() and private.can_use_workspace_feature(wid,'time')
  )
  select jsonb_build_object(
    'start',writable and edits and adds and coalesce(role not in ('viewer','md'),false),
    'update',writable and edits and coalesce(role not in ('viewer','md'),false),
    'remove',writable and removes and coalesce(role not in ('viewer','md'),false),
    'note',writable and notes and (private.is_platform_admin() or role<>'viewer'),
    'review',writable and edits and (private.is_platform_admin() or role in ('owner','md','head')))
  from actor
$$;
create function public.workspace_time_capabilities(wid uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
  select private.workspace_time_capabilities(wid)
$$;
revoke all on function private.workspace_time_capabilities(uuid),public.workspace_time_capabilities(uuid) from public,anon,authenticated,service_role;
grant execute on function private.workspace_time_capabilities(uuid),public.workspace_time_capabilities(uuid) to authenticated;

-- Retain existing task locks, per-task resume, Cairo calendar and account checks.
do $migration$
declare body text; step record;
begin
  for step in select * from (values
    ('private.change_live_timer(uuid,text,uuid,uuid,text,text,uuid)', '  if command=''start'' then',
       'case when command=''start'' then ''start'' else ''update'' end'),
    ('public.log_account_cairo_time(uuid,uuid,text,text,date,time,time,uuid,uuid)', '  if editing is not null then',
       'case when editing is null then ''start'' else ''update'' end'),
    ('private.delete_own_time_entry(uuid,uuid)', '  delete from public.time_entries', '''remove''')
  ) targets(routine,anchor,capability)
  loop
    body:=pg_get_functiondef(step.routine::regprocedure);
    if strpos(body,step.anchor)=0 then raise exception 'Unexpected time RPC %',step.routine; end if;
    execute replace(body,step.anchor,
      '  if (private.workspace_time_capabilities(wid)->>('||step.capability||'))::boolean is not true then raise insufficient_privilege; end if;'
      ||chr(10)||step.anchor);
  end loop;
end $migration$;
notify pgrst,'reload schema';
