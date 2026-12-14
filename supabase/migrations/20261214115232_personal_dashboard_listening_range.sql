set local lock_timeout='5s';

-- The personal dashboard uses the same signal RLS as the existing overview.
-- The management analytics RPC requires a reporting role.
create function public.dashboard_listening_activity(wid uuid,from_day date,to_day date)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
begin
  perform private.check_dashboard_days(from_day,to_day);
  if (select private.can_use_workspace_feature(wid,'listening')) is not true then raise insufficient_privilege; end if;
  return (
    with scoped as materialized (
      select (s.observed_at at time zone 'Africa/Cairo')::date as local_day,
        coalesce(s.sentiment,'unclassified') as sentiment
      from public.signals s where s.workspace_id=wid
        and s.observed_at>=from_day::timestamp at time zone 'Africa/Cairo'
        and s.observed_at<(to_day+1)::timestamp at time zone 'Africa/Cairo'
    ), days as (
      select from_day+i as day from generate_series(0,to_day-from_day) i
    ), totals as (
      select local_day,count(*) as total from scoped group by local_day
    ), breakdown as (
      select sentiment as label,count(*) as total from scoped group by sentiment
    )
    select jsonb_build_object(
      'series',(select jsonb_agg(jsonb_build_object('day',d.day,'total',coalesce(t.total,0)) order by d.day)
        from days d left join totals t on t.local_day=d.day),
      'breakdown',coalesce((select jsonb_agg(to_jsonb(b) order by b.total desc,b.label) from breakdown b),'[]'::jsonb),
      'lastSync',(select max(s.last_success_at) from public.sources s where s.workspace_id=wid)
    )
  );
end $$;

revoke all on function public.dashboard_listening_activity(uuid,date,date) from public,anon,authenticated,service_role;
grant execute on function public.dashboard_listening_activity(uuid,date,date) to authenticated;

notify pgrst,'reload schema';
