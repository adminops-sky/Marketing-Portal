-- Keep supplier charges for billing reconciliation. Only runs that add evidence
-- debit the portal's daily provider cap and monthly workspace/client quotas.
create function private.daily_collection_runs(wid uuid)
returns table(provider text,queued boolean,active boolean,started boolean,credits integer,quota_credits integer)
language sql stable set search_path='' as $$
  select s.provider,r.state='queued',
    r.state='running' and r.started_at>=now()-interval '3 minutes',
    coalesce(r.started_at>=date_trunc('day',now(),'UTC'),false),
    r.credits,case when r.rows_saved>0 then coalesce(r.credits,0) else 0 end
  from public.sync_runs r join public.sources s on s.workspace_id=r.workspace_id and s.id=r.source_id
  where r.workspace_id=wid and (
    r.started_at>=date_trunc('day',now(),'UTC')
    or (r.state='queued' and r.created_at>=now()-interval '1 hour')
    or (r.state='running' and r.started_at>=now()-interval '3 minutes')
  )
$$;
revoke all on function private.daily_collection_runs(uuid) from public,anon,authenticated,service_role;
grant execute on function private.daily_collection_runs(uuid) to authenticated;

create or replace function private.has_collection_budget(wid uuid,provider_name text,reserve_queue boolean)
returns boolean language sql stable set search_path='' as $$
  with usage as (
    select count(*) filter(where r.started or r.active or (reserve_queue and r.queued)) as attempts,
      coalesce(sum(r.quota_credits) filter(where r.provider=provider_name and r.started),0) as charged,
      count(*) filter(where r.provider=provider_name and (r.active or (reserve_queue and r.queued))) as reserved
    from private.daily_collection_runs(wid) r
  )
  select exists(select 1 from private.collection_credit_limits l cross join usage u
    where l.workspace_id=wid and l.provider=provider_name and u.attempts<20 and u.charged+u.reserved<l.daily_credits)
$$;

drop function public.collection_daily_usage(uuid);
create function public.collection_daily_usage(wid uuid)
returns table(
  provider text,daily_credits integer,charged_credits bigint,reserved_credits bigint,
  pending_charges bigint,unknown_charges bigint,workspace_started bigint,workspace_reserved bigint,
  workspace_limit integer,can_reserve boolean,resets_at timestamptz,quota_credits bigint
)
language sql stable security invoker set search_path='' as $$
  with relevant as (
    select * from private.daily_collection_runs(wid)
  ), workspace as (
    select count(*) filter(where started or active) as started,count(*) filter(where queued) as reserved
    from relevant
  ), usage as (
    select l.provider,l.daily_credits,
      coalesce(sum(r.credits) filter(where r.started),0)::bigint as supplier_charged,
      coalesce(sum(r.quota_credits) filter(where r.started),0)::bigint as quota_used,
      count(*) filter(where r.queued or r.active) as reserved,
      count(*) filter(where r.active and r.credits is null) as pending,
      count(*) filter(where r.started and not r.active and r.credits is null) as unknown
    from public.collection_credit_limits(wid) l left join relevant r on r.provider=l.provider
    group by l.provider,l.daily_credits
  )
  select u.provider,u.daily_credits,u.supplier_charged,u.reserved,u.pending,u.unknown,w.started,w.reserved,20,
    u.quota_used+u.reserved<u.daily_credits and w.started+w.reserved<20,
    date_trunc('day',now(),'UTC')+interval '24 hours',u.quota_used
  from usage u cross join workspace w order by u.provider
$$;
revoke all on function public.collection_daily_usage(uuid) from public,anon,authenticated,service_role;
grant execute on function public.collection_daily_usage(uuid) to authenticated;

do $$
declare definition text;
begin
  definition:=pg_get_functiondef('public.finish_collection(uuid,text,integer,jsonb)'::regprocedure);
  if position('if charged is not null then' in definition)=0 then
    raise exception 'Expected monthly collection ledger update';
  end if;
  execute replace(definition,'if charged is not null then','if charged is not null and saved>0 then');
end $$;

-- Reconcile known empty runs in the current monthly quota period. Keep the
-- original supplier charge and result in Collection history.
do $$
declare scope record; period_start timestamptz:=date_trunc('month',now(),'UTC');
begin
  for scope in
    select distinct r.workspace_id from public.sync_runs r
    where r.finished_at>=period_start and r.rows_saved=0 and r.credits>0
    order by r.workspace_id
  loop
    perform pg_advisory_xact_lock(hashtextextended(scope.workspace_id::text,17));
    update public.workspaces w set credits_used_current_period=greatest(0,w.credits_used_current_period-(
      select coalesce(sum(r.credits),0) from public.sync_runs r
      where r.workspace_id=w.id and r.finished_at>=period_start and r.rows_saved=0 and r.credits>0
    ))::integer where w.id=scope.workspace_id and w.quota_period_start=period_start;
    update public.time_accounts a set credits_used_current_period=greatest(0,a.credits_used_current_period-refund.total)::integer
    from (
      select r.time_account_id,sum(r.credits) as total from public.sync_runs r
      where r.workspace_id=scope.workspace_id and r.finished_at>=period_start and r.rows_saved=0 and r.credits>0
        and r.time_account_id is not null group by r.time_account_id
    ) refund where a.workspace_id=scope.workspace_id and a.id=refund.time_account_id and a.quota_period_start=period_start;
  end loop;
end $$;

notify pgrst, 'reload schema';
