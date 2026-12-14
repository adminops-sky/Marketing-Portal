set local lock_timeout='5s';

-- Both the task and each contributing entry remain under the caller's RLS.
create function public.tasks_with_logged_time(wid uuid,department text,person uuid,task uuid,period_code text,
  status_filter text,min_seconds bigint,max_seconds bigint,exclusive_max boolean)
returns table(id uuid,project_id uuid,client_account_id uuid,signal_id uuid,title text,description text,
  status text,priority text,due_on date,assignee uuid,review_rating integer,review_note text,reviewed_at timestamptz,logged_seconds bigint)
language sql stable security invoker set search_path='' as $$
  with bounds as (
    select * from private.time_duration_window(period_code)
    where private.valid_duration_bounds(min_seconds,max_seconds,exclusive_max)
      and status_filter in ('all','pending','approved','returned')
  ), allowed as materialized (
    select user_id from private.time_report_members(wid,'visible')
  )
  select t.id,t.project_id,t.client_account_id,t.signal_id,t.title,t.description,t.status,t.priority,t.due_on,t.assignee,
    t.review_rating,t.review_note,t.reviewed_at,duration.seconds
  from public.tasks t cross join bounds b
  left join lateral (
    select coalesce(sum(e.elapsed_seconds),case when exists(select 1 from allowed a where a.user_id=t.assignee) then 0 end) as seconds
    from public.time_entries e join allowed a on a.user_id=e.user_id
    where e.workspace_id=wid and e.task_id=t.id and e.state='stopped' and e.entry_kind='task'
      and (b.first_day is null or e.started_at>=b.first_day::timestamp at time zone 'Africa/Cairo')
      and e.started_at<(b.last_day+1)::timestamp at time zone 'Africa/Cairo'
      and (status_filter='all' or e.review_status=status_filter)
  ) duration on true
  where t.workspace_id=wid
    and (department is null or t.assignee in (select private.department_task_assignees(wid,department)))
    and (person is null or t.assignee=person)
    and (task is null or (t.id=task and t.status<>'cancelled'))
    and (min_seconds is null or duration.seconds>=min_seconds)
    and (max_seconds is null or case when exclusive_max then duration.seconds<max_seconds else duration.seconds<=max_seconds end)
$$;

revoke all on function public.tasks_with_logged_time(uuid,text,uuid,uuid,text,text,bigint,bigint,boolean)
  from public,anon,authenticated,service_role;
grant execute on function public.tasks_with_logged_time(uuid,text,uuid,uuid,text,text,bigint,bigint,boolean) to authenticated;
notify pgrst,'reload schema';
