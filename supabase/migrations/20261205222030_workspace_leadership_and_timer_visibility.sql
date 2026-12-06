set local lock_timeout='5s';

-- Apply the hierarchy to the inline editor and the full staff details form.
create function private.check_managing_director_supervisor()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.reports_to is null or (tg_op='UPDATE' and old.reports_to is not distinct from new.reports_to) then return new; end if;
  if exists (
    select 1 from public.workspace_members m join public.workspace_members leader on leader.workspace_id=m.workspace_id
    where m.workspace_id=new.workspace_id and m.user_id=new.user_id and m.role='md'
      and leader.user_id=new.reports_to and leader.role not in ('owner','admin')
  ) then raise check_violation using message='The managing director may report to an owner or admin'; end if;
  return new;
end $$;
revoke all on function private.check_managing_director_supervisor() from public,anon,authenticated,service_role;
create trigger check_managing_director_supervisor before insert or update of reports_to on private.workspace_staff_settings
  for each row execute function private.check_managing_director_supervisor();

create or replace function private.staff_reporting_options(wid uuid, members uuid[])
returns table(member_id uuid, options jsonb)
language plpgsql stable security definer set search_path='' as $$
begin
  if private.personnel_role(wid) is distinct from 'owner'
    or private.can_manage_workspace_feature(wid,'staff') is not true then raise insufficient_privilege; end if;
  if members is null or cardinality(members)>50 then raise invalid_parameter_value; end if;
  return query
    with directory as materialized (select * from private.staff_directory(wid))
    select d.member_id,coalesce((
      select jsonb_agg(jsonb_build_object('value',s.member_id,'label',coalesce(nullif(s.display_name,''),s.email,'Workspace member'))
        order by coalesce(nullif(s.display_name,''),s.email),s.member_id)
      from directory s
      where (d.member_role<>'md' or s.member_role in ('owner','admin')) and not exists(select 1 from private.reporting_descendants(wid,d.member_id) r where r.id=s.member_id)
    ),'[]'::jsonb)
    from directory d where d.member_id=any(members);
end $$;

create or replace function private.change_live_timer(wid uuid,command text,expected uuid,tid uuid,entry_note text,kind text,account uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); entry public.time_entries; stamp timestamptz; task_title text; resumed boolean := false;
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
    select t.title into task_title from public.tasks t where t.workspace_id=wid and t.id=tid and t.status<>'cancelled'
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
        perform private.require_time_account(wid,account,null);
        insert into public.time_entries(workspace_id,user_id,task_id,note,entry_kind,account_id,state,started_at,resumed_at)
          values(wid,actor,tid,coalesce(entry_note,''),kind,account,'running',stamp,stamp) returning * into entry;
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

notify pgrst,'reload schema';
