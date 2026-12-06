set local lock_timeout='5s';

create unique index time_one_active_per_task on public.time_entries(user_id,workspace_id,task_id)
  where state in ('running','paused');
drop index public.time_one_active_per_user;

create or replace function private.change_live_timer(wid uuid,command text,expected uuid,tid uuid,entry_note text,kind text,account uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); entry public.time_entries; stamp timestamptz;
begin
  if not private.current_account_is_approved() or not private.can_edit_workspace_feature(wid,'time')
    or coalesce(private.workspace_role(wid),'viewer')='viewer' then raise insufficient_privilege; end if;
  if command is null or command not in ('start','pause','resume','stop') then raise check_violation; end if;
  perform pg_advisory_xact_lock(hashtextextended(actor::text,5));
  if not private.current_account_is_approved() or not private.can_edit_workspace_feature(wid,'time')
    or coalesce(private.workspace_role(wid),'viewer')='viewer' then raise insufficient_privilege; end if;

  if command='start' then
    perform private.require_time_account(wid,account,null);
    if not private.can_use_workspace_feature(wid,'tasks') then raise insufficient_privilege; end if;
    if tid is null then raise sqlstate 'PT422' using message='Select a task before starting the timer'; end if;
    if kind is null or kind not in ('task','meeting') then raise check_violation; end if;
    perform 1 from public.tasks t where t.workspace_id=wid and t.id=tid and t.status<>'cancelled'
      and (private.is_platform_admin() or private.can_see_task(wid,t.assignee,t.created_by)) for share;
    if not found then raise foreign_key_violation using message='Select a visible task from this workspace'; end if;
    if not private.consume_budget(actor,wid,'mutation') then raise sqlstate 'PT429'; end if;
    stamp:=clock_timestamp();
    insert into public.time_entries(workspace_id,user_id,task_id,note,entry_kind,account_id,state,started_at,resumed_at)
      values(wid,actor,tid,coalesce(entry_note,''),kind,account,'running',stamp,stamp) returning * into entry;
  else
    select * into entry from public.time_entries where id=expected and workspace_id=wid and user_id=actor for update;
    if not found or entry.state='stopped' or
      (command='pause' and entry.state<>'running') or (command='resume' and entry.state<>'paused') then
      raise sqlstate 'PT409' using message='The active timer changed';
    end if;
    if not private.consume_budget(actor,wid,'mutation') then raise sqlstate 'PT429'; end if;
    stamp:=clock_timestamp();
    update public.time_entries set
      elapsed_seconds=entry.elapsed_seconds+greatest(0,floor(extract(epoch from stamp-entry.resumed_at)))::int,
      resumed_at=case when command='resume' then stamp end,
      ended_at=case when command='stop' then stamp end,
      state=case command when 'pause' then 'paused' when 'resume' then 'running' else 'stopped' end
      where id=expected returning * into entry;
    if command='stop' then return null; end if;
  end if;
  return jsonb_build_object('id',entry.id,'task_id',entry.task_id,'note',entry.note,'state',entry.state,
    'elapsed_seconds',entry.elapsed_seconds,'resumed_at',entry.resumed_at);
end $$;

create or replace function public.start_account_time_entry(wid uuid,tid uuid,entry_note text,kind text,account uuid)
returns void language plpgsql security invoker set search_path='' as $$
begin
  perform private.change_live_timer(wid,'start',null,tid,entry_note,kind,account);
end $$;

-- Older clients send the task or omit it when controlling a single active timer.
create or replace function private.timer_command(wid uuid,command text,tid uuid,entry_note text)
returns void language plpgsql security definer set search_path='' as $$
declare timer_id uuid;
begin
  if command<>'start' then
    perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text,5));
    begin
      select id into strict timer_id from public.time_entries where workspace_id=wid and user_id=auth.uid()
        and state in ('running','paused') and (tid is null or task_id=tid);
    exception when too_many_rows or no_data_found then
      raise sqlstate 'PT409' using message='Choose a specific active timer';
    end;
  end if;
  perform private.change_live_timer(wid,command,timer_id,tid,entry_note,'task',null);
end $$;

notify pgrst,'reload schema';
