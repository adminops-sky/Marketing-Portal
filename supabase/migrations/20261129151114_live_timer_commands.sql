create function public.change_live_timer(wid uuid, command text, expected uuid, tid uuid, entry_note text, kind text, account uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=(select auth.uid()); entry public.time_entries;
begin
  if not private.can_edit_workspace_feature(wid,'time') then raise insufficient_privilege; end if;
  if command not in ('start','pause','resume','stop') or command is null then raise check_violation; end if;

  perform pg_advisory_xact_lock(hashtextextended(actor::text,5));
  if command='start' then
    perform public.start_account_time_entry(wid,tid,entry_note,kind,account);
    select * into strict entry from public.time_entries
      where workspace_id=wid and user_id=actor and state='running';
  else
    select * into entry from public.time_entries where id=expected and workspace_id=wid and user_id=actor;
    if not found or entry.state='stopped' or
      (command='pause' and entry.state<>'running') or (command='resume' and entry.state<>'paused') then
      raise sqlstate 'PT409' using message='The active timer changed';
    end if;
    if not private.consume_budget(actor,wid,'mutation') then raise sqlstate 'PT429'; end if;
    perform public.timer_command(wid,command,null,'');
    select * into strict entry from public.time_entries where id=expected and workspace_id=wid and user_id=actor;
  end if;

  if command='stop' then return null; end if;
  return jsonb_build_object('id',entry.id,'task_id',entry.task_id,'note',entry.note,'state',entry.state,
    'elapsed_seconds',entry.elapsed_seconds,'resumed_at',entry.resumed_at);
end $$;

revoke all on function public.change_live_timer(uuid,text,uuid,uuid,text,text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.change_live_timer(uuid,text,uuid,uuid,text,text,uuid) to authenticated;
