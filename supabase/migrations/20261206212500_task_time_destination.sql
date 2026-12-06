set local lock_timeout = '5s';

create or replace function private.change_live_timer(wid uuid,command text,expected uuid,tid uuid,entry_note text,kind text,account uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); entry public.time_entries; stamp timestamptz; task_title text; task_account uuid; work_account uuid; resumed boolean := false;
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
    select t.title,t.client_account_id into task_title,task_account
    from public.tasks t where t.workspace_id=wid and t.id=tid and t.status<>'cancelled'
      and (private.is_platform_admin() or private.can_see_task(wid,t.assignee,t.created_by)
        or private.can_read_report_assignment(wid,t.assignee)) for share;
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
        -- A client task always uses its own account. The optional account on
        -- older project timer clients remains subject to account permissions.
        work_account:=coalesce(task_account,account);
        if work_account is not null then perform private.require_time_account(wid,work_account,null); end if;
        insert into public.time_entries(workspace_id,user_id,task_id,note,entry_kind,account_id,state,started_at,resumed_at)
          values(wid,actor,tid,coalesce(entry_note,''),kind,work_account,'running',stamp,stamp) returning * into entry;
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

create or replace function public.log_account_cairo_time(wid uuid,tid uuid,entry_note text,kind text,work_date date,
  start_local time,end_local time,editing uuid,account uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=auth.uid();
  result jsonb;
  task_account uuid;
  work_account uuid:=account;
  previous public.time_entries;
begin
  if actor is null or private.oauth_client() is not null or private.current_account_is_approved() is not true
    or private.can_edit_workspace_feature(wid,'time') is not true
    or coalesce(private.workspace_role(wid),'viewer')='viewer' then raise insufficient_privilege; end if;
  perform pg_advisory_xact_lock(hashtextextended(actor::text,5));
  if editing is not null then
    select * into previous from public.time_entries e
    where e.id=editing and e.workspace_id=wid and e.user_id=actor
      and e.state='stopped' and e.review_status<>'approved' for update;
    if not found then raise insufficient_privilege; end if;
  end if;

  if tid is not null then
    if private.can_use_workspace_feature(wid,'tasks') is not true then raise insufficient_privilege; end if;
    select t.client_account_id into task_account from public.tasks t
    where t.id=tid and t.workspace_id=wid
      and (previous.task_id=t.id or (t.status<>'cancelled' and (
        private.is_platform_admin() or private.can_see_task(wid,t.assignee,t.created_by)
        or private.can_read_report_assignment(wid,t.assignee)
      ))) for share;
    if not found then raise foreign_key_violation using message='Select a visible task from this workspace'; end if;

    work_account:=case when previous.task_id=tid and account is null then previous.account_id
      else coalesce(task_account,account) end;
  end if;
  if tid is null or work_account is not null then
    perform private.require_time_account(wid,work_account,editing);
  end if;

  result:=private.log_cairo_time(wid,tid,entry_note,kind,work_date,start_local,end_local,editing);
  update public.time_entries set account_id=work_account where id=(result->>'id')::uuid and workspace_id=wid and user_id=actor;
  return result;
end $$;

notify pgrst,'reload schema';
