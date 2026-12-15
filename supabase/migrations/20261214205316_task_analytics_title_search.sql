set local lock_timeout='5s';

create index if not exists tasks_analytics_created_idx on public.tasks(workspace_id,created_at)
  where status<>'cancelled' and assignee is not null;

-- Narrow the authorized date cohort by title before computing durations and page totals.
create function private.command_center_search_tasks(wid uuid,person uuid,stage text,page_number integer,from_day date,to_day date,
  min_seconds bigint,max_seconds bigint,exclusive_max boolean,query_text text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  has_time boolean := private.can_use_workspace_feature(wid,'time') is true;
  needle text := lower(btrim(query_text));
  actor_role text := case when private.is_platform_admin() then 'owner' else (
    select m.role from public.workspace_members m where m.workspace_id=wid and m.user_id=auth.uid()) end;
begin
  if auth.uid() is null or private.oauth_client() is not null or not private.current_account_is_approved()
    or coalesce(actor_role,'') not in ('owner','admin','md','head','manager','lead')
    or not exists(select 1 from public.workspaces w where w.id=wid)
    or private.can_use_workspace_feature(wid,'tasks') is not true then raise insufficient_privilege; end if;
  if stage is null or stage not in ('open','all','backlog','todo','doing','changes','review','approved','done')
    or page_number is null or page_number not between 1 and 10000 then raise invalid_parameter_value; end if;
  if needle is null or length(needle) not between 1 and 80 then raise invalid_parameter_value; end if;
  perform private.check_dashboard_days(from_day,to_day);
  perform private.valid_duration_bounds(min_seconds,max_seconds,exclusive_max);
  if not has_time and (min_seconds is not null or max_seconds is not null) then raise insufficient_privilege; end if;
  return (
    with roster as materialized (select id from private.workspace_reporting_members(wid) r(id)),
    scope as materialized (
      select t.id,t.title,t.status,t.due_on,t.assignee,t.created_at from public.tasks t
      join roster r on r.id=t.assignee where t.workspace_id=wid and t.status<>'cancelled' and t.assignee is not null
        and t.created_at >= from_day::timestamp at time zone 'Africa/Cairo'
        and t.created_at < (to_day+1)::timestamp at time zone 'Africa/Cairo' and t.created_at<=statement_timestamp()
        and (person is null or t.assignee=person)
        and strpos(lower(t.title),needle)>0
    ), durations as materialized (
      select t.*,case when has_time then coalesce(sum(e.elapsed_seconds),0) end as seconds
      from scope t left join public.time_entries e
        on has_time and e.workspace_id=wid and e.task_id=t.id and e.user_id=t.assignee and e.state='stopped'
        and e.started_at >= from_day::timestamp at time zone 'Africa/Cairo'
        and e.started_at < (to_day+1)::timestamp at time zone 'Africa/Cairo' and e.started_at<=statement_timestamp()
      group by t.id,t.title,t.status,t.due_on,t.assignee,t.created_at
    ), eligible as materialized (
      select * from durations where (min_seconds is null or seconds>=min_seconds)
        and (max_seconds is null or (case when exclusive_max then seconds<max_seconds else seconds<=max_seconds end))
    ), filtered as materialized (
      select * from eligible where stage='all' or status=stage or (stage='open' and status not in ('approved','done'))
    ), page as (
      select t.id,t.title,t.status,t.due_on as due,t.assignee as person,t.seconds,t.created_at
      from filtered t order by t.due_on nulls last,t.created_at desc,t.id limit 12 offset (page_number-1)*12
    )
    select jsonb_build_object(
      'total',(select count(*) from filtered),
      'statuses',coalesce((select jsonb_object_agg(status,total) from (select status,count(*) as total from eligible group by status) sums),'{}'),
      'rows',coalesce((select jsonb_agg(to_jsonb(p) order by p.due nulls last,p.created_at desc,p.id) from page p),'[]'))
  );
end $$;
create function public.command_center_search_tasks(wid uuid,person uuid,stage text,page_number integer,from_day date,to_day date,
  min_seconds bigint,max_seconds bigint,exclusive_max boolean,query_text text)
returns jsonb language sql stable security invoker set search_path='' as $$
  select private.command_center_search_tasks(wid,person,stage,page_number,from_day,to_day,min_seconds,max_seconds,exclusive_max,query_text)
$$;
revoke all on function private.command_center_search_tasks(uuid,uuid,text,integer,date,date,bigint,bigint,boolean,text) from public,anon,authenticated,service_role;
grant execute on function private.command_center_search_tasks(uuid,uuid,text,integer,date,date,bigint,bigint,boolean,text) to authenticated;
revoke all on function public.command_center_search_tasks(uuid,uuid,text,integer,date,date,bigint,bigint,boolean,text) from public,anon,authenticated,service_role;
grant execute on function public.command_center_search_tasks(uuid,uuid,text,integer,date,date,bigint,bigint,boolean,text) to authenticated;

notify pgrst,'reload schema';
