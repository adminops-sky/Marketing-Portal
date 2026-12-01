-- Use the caller's listening RLS policies for run/source data and the tenant-checked limits RPC.
create function public.collection_daily_usage(wid uuid)
returns table (
  provider text, daily_credits integer, charged_credits bigint, reserved_credits bigint,
  pending_charges bigint, unknown_charges bigint, workspace_started bigint, workspace_reserved bigint,
  workspace_limit integer, can_reserve boolean, resets_at timestamptz
)
language sql stable security invoker set search_path='' as $$
  with period as (
    select date_trunc('day',now(),'UTC') as starts
  ), relevant as (
    select s.provider,r.state,r.credits
    from public.sync_runs r join public.sources s on s.workspace_id=r.workspace_id and s.id=r.source_id
    cross join period where r.workspace_id=wid and (r.state='queued' or r.started_at>=period.starts)
  ), workspace as (
    select count(*) filter (where state<>'queued') as started, count(*) filter (where state='queued') as reserved
    from relevant
  ), usage as (
    select l.provider,l.daily_credits,
      coalesce(sum(r.credits) filter (where r.state<>'queued'),0)::bigint as charged,
      count(*) filter (where r.state='queued') as reserved,
      count(*) filter (where r.state='running' and r.credits is null) as pending,
      count(*) filter (where r.state not in ('queued','running') and r.credits is null) as unknown
    from public.collection_credit_limits(wid) l left join relevant r on r.provider=l.provider
    group by l.provider,l.daily_credits
  )
  select u.provider,u.daily_credits,u.charged,u.reserved,u.pending,u.unknown,w.started,w.reserved,20,
    u.charged+u.reserved<u.daily_credits and u.pending+u.unknown=0 and w.started+w.reserved<20,
    p.starts+interval '24 hours'
  from usage u cross join workspace w cross join period p order by u.provider
$$;
revoke execute on function public.collection_daily_usage(uuid) from public,anon,authenticated;
grant execute on function public.collection_daily_usage(uuid) to authenticated;
