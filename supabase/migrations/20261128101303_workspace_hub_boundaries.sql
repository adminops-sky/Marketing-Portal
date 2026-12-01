-- Billing counters are visible to administrators through collection_monthly_usage.
-- Keep the existing workspace and assigned-account columns readable under RLS.
revoke select on public.workspaces, public.time_accounts from public, anon, authenticated;
grant select (id, organization_id, name, created_at) on public.workspaces to authenticated;
grant select (id, workspace_id, name, account_group, archived_at, created_at) on public.time_accounts to authenticated;

alter policy task_create on public.tasks with check (
  private.can_assign_team_member(workspace_id, assignee)
  and created_by = (select auth.uid())
  and (signal_id is null or (
    private.can_open_listening(workspace_id)
    and exists (
      select 1 from public.signals s
      where s.id = tasks.signal_id and s.workspace_id = tasks.workspace_id
        and s.project_id = tasks.project_id
    )
  ))
);

create function public.listening_breakdown(wid uuid)
returns table(topic text, sentiment text, records bigint)
language sql stable security invoker set search_path = '' as $$
  select s.topic, s.sentiment, count(*)
  from public.signals s
  where s.workspace_id = wid and s.observed_at >= now() - interval '30 days'
  group by s.topic, s.sentiment
$$;
revoke all on function public.listening_breakdown(uuid) from public, anon;
grant execute on function public.listening_breakdown(uuid) to authenticated;

create or replace function public.listening_flags(wid uuid)
returns table(flag text, topic_name text, records bigint, latest_id uuid)
language sql stable security invoker set search_path = '' as $$
  select s.alert_type, s.topic, count(*), (array_agg(s.id order by s.observed_at desc, s.id))[1]
  from public.signals s
  where s.workspace_id = wid and s.alert_type is not null
    and s.observed_at >= now() - interval '7 days' and s.review_status not in ('resolved','ignored')
  group by s.alert_type, s.topic
  order by (s.alert_type = 'possible emergency') desc, count(*) desc, s.topic
$$;
create function public.take_password_budget(actor_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare counted integer;
begin
  if actor_id is null then return false; end if;
  insert into private.api_rate_buckets as b(actor, workspace_id, operation, window_start, requests)
  values (
    actor_id, '00000000-0000-0000-0000-000000000000', 'password',
    date_bin(interval '5 minutes', statement_timestamp(), timestamptz '2000-01-01 00:00:00+00'), 1
  )
  on conflict (actor, workspace_id, operation, window_start)
    do update set requests = b.requests + 1 where b.requests < 10
  returning requests into counted;
  return counted is not null;
end $$;
revoke all on function public.take_password_budget(uuid) from public, anon, authenticated;
grant execute on function public.take_password_budget(uuid) to service_role;

