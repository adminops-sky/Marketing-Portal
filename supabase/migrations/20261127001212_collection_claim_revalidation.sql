create or replace function public.set_source_schedule(wid uuid,sid uuid,enabled boolean)
returns void language plpgsql security definer set search_path='' as $$
declare src public.sources; earliest timestamptz;
begin
  if not private.can_open_listening(wid) or coalesce(private.workspace_role(wid),'') not in ('owner','admin') then
    raise insufficient_privilege;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,17));
  select * into strict src from public.sources where workspace_id=wid and id=sid for update;
  if enabled and (src.eligibility<>'approved' or not (
      (src.listening_purpose='owned' and src.provider='creatorcrawl') or
      (src.listening_purpose='competitor' and src.provider in ('scrapecreators','creatorcrawl')))) then
    raise check_violation;
  end if;
  if enabled and src.next_collection_at is null then
    select max(r.created_at + case when src.listening_purpose='competitor' then interval '24 hours'
      when r.parent_signal_id is null then interval '5 minutes' else interval '4 hours' end)
      into earliest from public.sync_runs r where r.source_id=sid and r.scheduled;
  end if;
  update public.sources set scheduled_by=case when enabled then auth.uid() end,
    next_collection_at=case when enabled then coalesce(next_collection_at,greatest(now(),earliest)) end where id=sid;
  if not enabled then
    update public.sync_runs set state='failed',finished_at=now() where source_id=sid and scheduled and state='queued';
  end if;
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
      select 1 from public.sources s join public.workspace_members m
        on m.workspace_id=s.workspace_id and m.user_id=r.requested_by and m.role in ('owner','admin')
      where s.id=r.source_id and s.eligibility='approved' and (not r.scheduled or s.scheduled_by=r.requested_by)));
  if not private.has_collection_budget(wid,provider_name,false) or
      exists(select 1 from public.sync_runs where workspace_id=wid and state='running') then return; end if;
  return query
    with next_job as (
      select r.id,s.platform,s.reference from public.sync_runs r join public.sources s on s.id=r.source_id
      join public.workspace_members m on m.workspace_id=s.workspace_id and m.user_id=r.requested_by
      where r.workspace_id=wid and r.state='queued' and s.provider=provider_name and s.eligibility='approved'
        and m.role in ('owner','admin') and (not r.scheduled or s.scheduled_by=r.requested_by)
        and (allow_comments or r.parent_signal_id is null) and (target_id is null or r.id=target_id)
      order by r.scheduled,r.created_at,r.id limit 1 for update of r skip locked for share of s,m skip locked
    )
    update public.sync_runs r set state='running',started_at=now()
    from next_job n where r.id=n.id returning r.id,n.platform,n.reference;
end $$;
