CREATE OR REPLACE FUNCTION private.change_live_timer(wid uuid, command text, expected uuid, tid uuid, entry_note text, kind text, account uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor uuid:=(select auth.uid()); entry public.time_entries;
begin
  if not private.current_account_is_approved() or not private.can_edit_workspace_feature(wid,'time')
    or coalesce(private.workspace_role(wid),'viewer')='viewer' then raise insufficient_privilege; end if;
  if command is null or command not in ('start','pause','resume','stop') then raise check_violation; end if;

  perform pg_advisory_xact_lock(hashtextextended(actor::text,5));
  if not private.current_account_is_approved() or not private.can_edit_workspace_feature(wid,'time')
    or coalesce(private.workspace_role(wid),'viewer')='viewer' then raise insufficient_privilege; end if;

  if command='start' then
    perform public.start_account_time_entry(wid,tid,entry_note,kind,account);
    select * into strict entry from public.time_entries where workspace_id=wid and user_id=actor and state='running';
  else
    select * into entry from public.time_entries where id=expected and workspace_id=wid and user_id=actor;
    if not found or entry.state='stopped' or
      (command='pause' and entry.state<>'running') or (command='resume' and entry.state<>'paused') then
      raise sqlstate 'PT409' using message='The active timer changed';
    end if;
    if not private.consume_budget(actor,wid,'mutation') then raise sqlstate 'PT429'; end if;
    perform public.timer_command(wid,command,null,'');
    if command='stop' then return null; end if;
    select * into strict entry from public.time_entries where id=expected and workspace_id=wid and user_id=actor;
  end if;
  return jsonb_build_object('id',entry.id,'task_id',entry.task_id,'note',entry.note,'state',entry.state,
    'elapsed_seconds',entry.elapsed_seconds,'resumed_at',entry.resumed_at);
end $function$
;
CREATE OR REPLACE FUNCTION public.start_account_time_entry(wid uuid, tid uuid, entry_note text, kind text, account uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.require_time_account(wid,account,null);
  if kind is null or kind not in ('task','meeting') then raise check_violation; end if;
  if not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429'; end if;
  perform private.timer_command(wid,'start',tid,entry_note);
  update public.time_entries set entry_kind=kind,account_id=account
    where workspace_id=wid and user_id=auth.uid() and state='running';
end $function$
;
CREATE OR REPLACE FUNCTION private.timer_command(wid uuid, command text, tid uuid, entry_note text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare entry public.time_entries; actor uuid := auth.uid(); stamp timestamptz := clock_timestamp();
begin
  if coalesce(private.workspace_role(wid),'viewer')='viewer' then raise insufficient_privilege; end if;
  perform pg_advisory_xact_lock(hashtextextended(actor::text,5));
  if not private.can_use_workspace_feature(wid,'time') then raise insufficient_privilege; end if;
  if command='start' then
    if not private.can_edit_workspace_feature(wid,'time') or not private.can_use_workspace_feature(wid,'tasks')
      then raise insufficient_privilege; end if;
    if tid is null then raise sqlstate 'PT422' using message='Select a task before starting the timer'; end if;
    perform 1 from public.tasks t where t.workspace_id=wid and t.id=tid and t.status<>'cancelled'
      and (private.is_platform_admin() or private.can_see_task(wid,t.assignee,t.created_by)) for share;
    if not found then raise foreign_key_violation using message='Select a visible task from this workspace'; end if;
    insert into public.time_entries(workspace_id,user_id,task_id,note,started_at,resumed_at,state)
    values (wid,actor,tid,coalesce(entry_note,''),stamp,stamp,'running');
    return;
  end if;
  select * into entry from public.time_entries where workspace_id=wid and user_id=actor and state in ('running','paused') for update;
  if not found then raise no_data_found; end if;
  if command='resume' and entry.state='paused' then
    update public.time_entries set state='running',resumed_at=stamp where id=entry.id;
  elsif command='stop' or (command='pause' and entry.state='running') then
    update public.time_entries set
      elapsed_seconds=entry.elapsed_seconds + coalesce(greatest(0,floor(extract(epoch from stamp-entry.resumed_at)))::int,0),
      resumed_at=null,
      ended_at=case when command='stop' then stamp end,
      state=case when command='stop' then 'stopped' else 'paused' end
    where id=entry.id;
  else raise check_violation using message='This timer command does not match the active timer'; end if;
end $function$
;

create unique index time_one_active_per_user on public.time_entries(user_id) where state in ('running','paused');
drop index public.time_one_active_per_task;
drop trigger record_mission_task_step on public.tasks;
drop function public.mission_team_tasks(uuid),private.mission_team_tasks(uuid),private.record_mission_task_step();
-- Preserve recorded task history and existing reporting assignments.
drop function public.staff_supervisor_options(uuid,uuid),public.set_staff_supervisor(uuid,uuid,uuid);
drop function private.staff_supervisor_options(uuid,uuid),private.set_staff_supervisor(uuid,uuid,uuid);
drop function private.reporting_descendants(uuid,uuid);
notify pgrst,'reload schema';
