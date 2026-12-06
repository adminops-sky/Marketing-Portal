set local lock_timeout = '5s';

-- Apply existing task RLS once for both the all-time totals and the dated trend.
-- Keep the invoker, privileges and JSON contract of the original RPC.
create or replace function public.mission_control_summary(wid uuid, only_mine boolean, show_tasks boolean, show_time boolean)
returns jsonb language sql stable security invoker set search_path='' as $$
  with clock as (
    select (statement_timestamp() at time zone 'Africa/Cairo')::date as today
  ), visible_tasks as materialized (
    select t.status,t.review_rating,t.created_at
    from public.tasks t
    where show_tasks and t.workspace_id=wid and t.status<>'cancelled'
      and (not only_mine or t.assignee=(select auth.uid()))
  ), review as (
    select count(*) filter(where status in ('backlog','todo','doing','changes')) as active,
      count(*) filter(where status='review') as in_review,
      count(*) filter(where status in ('approved','done')) as finished,
      count(review_rating) as rated,coalesce(sum(review_rating),0) as rating_points,
      array[
        count(*) filter(where review_rating=1),count(*) filter(where review_rating=2),
        count(*) filter(where review_rating=3),count(*) filter(where review_rating=4),
        count(*) filter(where review_rating=5)
      ] as ratings
    from visible_tasks
  ), activity as (
    select (t.created_at at time zone 'Africa/Cairo')::date as day,
      count(*) filter(where t.status in ('backlog','todo','doing','changes')) as active,
      count(*) filter(where t.status='review') as review,
      count(*) filter(where t.status in ('approved','done')) as finished
    from visible_tasks t cross join clock c
    where t.created_at>=((c.today-13)::timestamp at time zone 'Africa/Cairo')
      and t.created_at<=statement_timestamp()
    group by 1
  ), live as materialized (
    select e.id,e.state,e.note,e.elapsed_seconds,e.resumed_at,e.started_at,e.task_id
    from public.time_entries e where show_time and e.workspace_id=wid and e.user_id=(select auth.uid())
      and e.state in ('running','paused')
  ), recent as (
    select l.id,l.state,l.note,l.elapsed_seconds,l.resumed_at,l.started_at,t.title
    from (select * from live order by (state='running') desc,started_at desc,id limit 3) l
    left join public.tasks t on t.workspace_id=wid and t.id=l.task_id
  )
  select jsonb_build_object(
    'review',case when show_tasks then (select to_jsonb(r) from review r) end,
    'trend',case when show_tasks then (
      select jsonb_agg(jsonb_build_object('day',d.day::date,'active',coalesce(a.active,0),
        'review',coalesce(a.review,0),'finished',coalesce(a.finished,0)) order by d.day)
      from clock c cross join lateral generate_series((c.today-13)::timestamp,c.today::timestamp,interval '1 day') d(day)
      left join activity a on a.day=d.day::date
    ) else '[]'::jsonb end,
    'running',(select count(*) from live where state='running'),
    'paused',(select count(*) from live where state='paused'),
    'timers',coalesce((select jsonb_agg(to_jsonb(r)-'started_at' order by (r.state='running') desc,r.started_at desc,r.id) from recent r),'[]')
  )
$$;
notify pgrst,'reload schema';
