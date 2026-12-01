alter table public.sync_runs
  add column approval_triggered boolean not null default false;
create index sync_runs_source_latest_idx on public.sync_runs(source_id,created_at desc,id desc);

create function private.apply_source_review(wid uuid,sid uuid,decision text,rights text)
returns text language plpgsql security invoker set search_path='' as $$
declare actor uuid:=(select auth.uid()); previous text;
begin
  if not private.current_account_is_approved()
    or not private.can_edit_workspace_feature(wid,'listening')
    or coalesce(private.workspace_role(wid),'') not in ('owner','admin') then raise insufficient_privilege; end if;

  if (decision is null and rights is null)
    or (decision is not null and decision not in ('review_required','approved','disabled'))
    or length(trim(rights))>500 then raise check_violation; end if;
  if not private.consume_budget(actor,wid,'mutation') then raise sqlstate 'PT429'; end if;

  perform pg_advisory_xact_lock(hashtextextended(wid::text,17));
  select s.eligibility into strict previous from public.sources s
    where s.workspace_id=wid and s.id=sid and s.provider in ('scrapecreators','creatorcrawl') for update;

  -- A null parameter leaves that field unchanged. An explicit blank note clears it.
  update public.sources s
    set eligibility=coalesce(decision,s.eligibility),
      rights_note=case when rights is null then s.rights_note else nullif(trim(rights),'') end
    where s.workspace_id=wid and s.id=sid and s.provider in ('scrapecreators','creatorcrawl');
  return previous;
end $$;

revoke all on function private.apply_source_review(uuid,uuid,text,text) from public,anon,authenticated,service_role;

create or replace function private.review_source(wid uuid,sid uuid,decision text,rights text)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform private.apply_source_review(wid,sid,decision,rights);
end $$;

create function private.save_source_review(wid uuid,sid uuid,decision text,rights text)
returns table(run_id uuid,outcome text)
language plpgsql security definer set search_path='' as $$
declare previous text; queued uuid;
begin
  previous:=private.apply_source_review(wid,sid,decision,rights);
  if previous='approved' and decision in ('review_required','disabled') then
    update public.sync_runs r set state='failed',finished_at=now()
      where r.workspace_id=wid and r.source_id=sid and r.approval_triggered and r.state='queued';
  end if;
  if decision is distinct from 'approved' or previous='approved' then
    return query select null::uuid,'saved'::text;
    return;
  end if;

  begin
    queued:=public.queue_web_collection(wid,sid,null,false);
  exception
    when object_not_in_prerequisite_state then return query select null::uuid,'missing_key'::text; return;
    when sqlstate 'P1001' then return query select null::uuid,'daily_limit'::text; return;
    when sqlstate 'P1004' then return query select null::uuid,'monthly_limit'::text; return;
    when sqlstate 'P1005' then return query select null::uuid,'cooldown'::text; return;
    when sqlstate 'P1003' then return query select null::uuid,'busy'::text; return;
  end;

  update public.sync_runs r set approval_triggered=true
    where r.workspace_id=wid and r.id=queued and r.state='queued';
  return query select queued,'queued'::text;
end $$;

create function public.save_source_review(wid uuid,sid uuid,decision text,rights text)
returns table(run_id uuid,outcome text)
language sql security invoker set search_path='' as $$
  select * from private.save_source_review(wid,sid,decision,rights)
$$;

create function private.can_run_source_collection(wid uuid,actor uuid)
returns boolean language sql stable set search_path='' as $$
  select private.account_is_approved(actor) and private.workspace_feature_write_for(wid,actor,'listening') and (
    private.is_platform_admin_actor(actor) or exists (
      select 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=actor and m.role in ('owner','admin')
    )
  )
$$;
revoke all on function private.can_run_source_collection(uuid,uuid) from public,anon,authenticated,service_role;

create function public.source_collection_status(wid uuid)
returns table(source_id uuid,state text,created_at timestamptz,rows_saved integer)
language sql stable security invoker set search_path='' as $$
  select s.id,r.state,r.created_at,r.rows_saved
  from (select s.id from public.sources s where s.workspace_id=wid order by s.name,s.id limit 100) s
  cross join lateral (
    select r.state,r.created_at,r.rows_saved
    from public.sync_runs r where r.workspace_id=wid and r.source_id=s.id
    order by r.created_at desc,r.id desc limit 1
  ) r
$$;

revoke all on function public.save_source_review(uuid,uuid,text,text),private.save_source_review(uuid,uuid,text,text),
  public.source_collection_status(uuid) from public,anon,authenticated,service_role;
grant execute on function public.save_source_review(uuid,uuid,text,text),private.save_source_review(uuid,uuid,text,text),
  public.source_collection_status(uuid) to authenticated;

create or replace function public.hosted_collection_workspaces()
returns table(workspace_id uuid,provider text,target_id uuid)
language sql stable security definer set search_path='' as $$
  select ready.workspace_id,ready.provider,ready.target_id from (
  select distinct on (w.workspace_id) w.workspace_id,w.provider,w.target_id,w.due from (
    select s.workspace_id,s.provider,s.next_collection_at as due,null::uuid as target_id,s.id as tie
    from public.sources s
    where s.next_collection_at<=now() and s.eligibility='approved' and s.scheduled_by is not null
      and exists(select 1 from public.workspace_members m where m.workspace_id=s.workspace_id
        and m.user_id=s.scheduled_by and m.role in ('owner','admin'))
      and private.workspace_feature_write_for(s.workspace_id,s.scheduled_by,'listening')
      and private.has_collection_budget(s.workspace_id,s.provider,true)
      and private.has_monthly_collection_budget(s.workspace_id,s.time_account_id,true)
      and not exists(select 1 from public.sync_runs r where r.source_id=s.id and
        (r.state='running' and r.started_at>now()-interval '3 minutes' or r.state='queued' and r.created_at>now()-interval '1 hour'))
    union all
    select r.workspace_id,s.provider,r.created_at,r.id,r.id
    from public.sync_runs r join public.sources s on s.id=r.source_id
    where (r.scheduled or r.approval_triggered) and r.state='queued' and r.created_at>now()-interval '1 hour'
      and s.eligibility='approved' and (not r.scheduled or s.scheduled_by=r.requested_by)
      and private.can_run_source_collection(r.workspace_id,r.requested_by)
      and private.has_collection_budget(r.workspace_id,s.provider,false)
      and private.has_monthly_collection_budget(r.workspace_id,r.time_account_id,false)
  ) w join private.workspace_provider_credentials c on c.workspace_id=w.workspace_id and c.provider=w.provider
  left join private.collection_leases l on l.workspace_id=w.workspace_id and l.provider=w.provider
  where l.retry_after_at is null or l.retry_after_at<=now()
  order by w.workspace_id,(w.target_id is null),w.due,w.tie
  ) ready order by ready.due,ready.workspace_id
$$;

-- Retry queued approval jobs alongside scheduled work.
create or replace function public.claim_hosted_collection_page(wid uuid,provider_name text,target_id uuid)
returns table(run_id uuid,platform text,reference text,resuming boolean,cursor_value text,parent_signal_id uuid,parent_url text)
language plpgsql security definer set search_path='' as $$
declare pending uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended(wid::text,17));
  select r.id into pending from public.sync_runs r join public.sources s on s.id=r.source_id
  where r.workspace_id=wid and (r.scheduled or r.approval_triggered) and r.state='queued' and r.created_at>now()-interval '1 hour'
    and (target_id is null or r.id=target_id) and s.provider=provider_name and s.eligibility='approved'
    and (not r.scheduled or s.scheduled_by=r.requested_by) and private.can_run_source_collection(wid,r.requested_by)
    and private.has_monthly_collection_budget(wid,r.time_account_id,false)
  order by r.created_at,r.id limit 1;
  if pending is not null then
    return query select * from public.claim_listening_page(wid,provider_name,pending);
  end if;
end $$;

create or replace function public.authorize_collection_scheduler(candidate text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if candidate is null or length(candidate)<>64 then return false; end if;
  update private.collection_dispatch d set last_check_at=now()
    from vault.decrypted_secrets s
    where d.secret_id=s.id and s.decrypted_secret=candidate;
  if not found then return false; end if;
  -- Release reservations left behind by a terminated Edge execution or an expired queue entry.
  with expired as (
    select id from public.sync_runs
    where (scheduled or approval_triggered) and (state='running' and started_at<now()-interval '3 minutes'
      or state='queued' and created_at<now()-interval '1 hour')
    limit 50 for update skip locked
  )
  update public.sync_runs r set state='failed',finished_at=now()
  from expired where r.id=expired.id;
  return true;
end $$;


create or replace function private.claim_budgeted_collection(wid uuid,provider_name text,needs_lease boolean,allow_comments boolean,target_id uuid default null)
returns table(run_id uuid,platform text,reference text)
language plpgsql set search_path='' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(wid::text,17));
  if needs_lease and not private.has_collection_lease(wid,provider_name) then return; end if;
  update public.sync_runs set state='failed',finished_at=now()
    where workspace_id=wid and state='running' and started_at<now()-interval '3 minutes';
  update public.sync_runs r set state='failed',finished_at=now()
    where r.workspace_id=wid and r.state='queued' and (r.created_at<now()-interval '1 hour' or not exists (
      select 1 from public.sources s
      where s.id=r.source_id and s.eligibility='approved' and (not r.scheduled or s.scheduled_by=r.requested_by)
        and private.can_run_source_collection(wid,r.requested_by)));
  if not private.has_collection_budget(wid,provider_name,false) or
      exists(select 1 from public.sync_runs where workspace_id=wid and state='running') then return; end if;
  return query
    with next_job as (
      select r.id,s.platform,s.reference from public.sync_runs r join public.sources s on s.id=r.source_id
      where r.workspace_id=wid and r.state='queued' and s.provider=provider_name and s.eligibility='approved'
        and (not r.scheduled or s.scheduled_by=r.requested_by)
        and private.can_run_source_collection(wid,r.requested_by)
        and private.has_monthly_collection_budget(wid,r.time_account_id,false)
        and (allow_comments or r.parent_signal_id is null) and (target_id is null or r.id=target_id)
      order by r.scheduled,r.created_at,r.id limit 1 for update of r skip locked for share of s skip locked
    )
    update public.sync_runs r set state='running',started_at=now()
    from next_job n where r.id=n.id returning r.id,n.platform,n.reference;
end $$;

do $$
declare definition text;
begin
  definition:=pg_get_functiondef('public.finish_collection(uuid,text,integer,jsonb)'::regprocedure);
  if position('if not found or src.eligibility' in definition)=0 then
    raise exception 'Expected collection authorization check';
  end if;
  execute replace(definition,'if not found or src.eligibility',
    'if not private.can_run_source_collection(run.workspace_id,run.requested_by) or src.eligibility');
end $$;

notify pgrst, 'reload schema';
