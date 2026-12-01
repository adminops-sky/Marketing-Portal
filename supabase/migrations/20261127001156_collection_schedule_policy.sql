alter table public.sync_runs add foreign key (source_id,parent_signal_id) references public.signals(source_id,id);

create function public.collection_credit_limits(wid uuid)
returns table(provider text, daily_credits integer)
language sql stable security definer set search_path='' as $$
  select providers.name,coalesce(l.daily_credits,0)
  from (values ('creatorcrawl'),('scrapecreators')) providers(name)
  left join private.collection_credit_limits l on l.workspace_id=wid and l.provider=providers.name
  where private.can_open_listening(wid)
$$;

create function public.set_collection_credit_limit(wid uuid,provider_name text,credits integer)
returns void language plpgsql security definer set search_path='' as $$
begin
  if not private.can_open_listening(wid) or coalesce(private.workspace_role(wid),'') not in ('owner','admin') then
    raise insufficient_privilege;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,17));
  insert into private.collection_credit_limits values (wid,provider_name,credits)
    on conflict (workspace_id,provider) do update set daily_credits=excluded.daily_credits;
  if credits=0 then
    update public.sync_runs r set state='failed',finished_at=now() from public.sources s
    where r.workspace_id=wid and r.state='queued' and s.id=r.source_id and s.provider=provider_name;
  end if;
end $$;

-- Hold one credit per queued single-page call. A started request without a known charge
-- blocks more work on its provider until the next UTC day.
create function private.has_collection_budget(wid uuid,provider_name text,reserve_queue boolean)
returns boolean language sql stable set search_path='' as $$
  with usage as (
    select count(*) as attempts,
      coalesce(sum(case when r.state='queued' then 1 else coalesce(r.credits,21) end)
        filter (where s.provider=provider_name),0) as used
    from public.sync_runs r join public.sources s on s.id=r.source_id
    where r.workspace_id=wid and (r.started_at >= date_trunc('day',now(),'UTC') or (reserve_queue and r.state='queued'))
  )
  select exists(select 1 from private.collection_credit_limits l cross join usage
    where l.workspace_id=wid and l.provider=provider_name and usage.attempts<20 and usage.used<l.daily_credits)
$$;

create function public.set_source_schedule(wid uuid,sid uuid,enabled boolean)
returns void language plpgsql security definer set search_path='' as $$
declare src public.sources;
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
  update public.sources set scheduled_by=case when enabled then auth.uid() end,
    next_collection_at=case when enabled then coalesce(next_collection_at,now()) end where id=sid;
  if not enabled then
    update public.sync_runs set state='failed',finished_at=now() where source_id=sid and scheduled and state='queued';
  end if;
end $$;

-- Re-approval requires a fresh opt-in to scheduled spend.
create function private.reset_ineligible_schedule()
returns trigger language plpgsql set search_path='' as $$
begin
  if new.eligibility<>'approved' then new.scheduled_by:=null; new.next_collection_at:=null; end if;
  return new;
end $$;
create trigger reset_ineligible_schedule before update of eligibility on public.sources
  for each row execute function private.reset_ineligible_schedule();

create function private.queue_manual_page(wid uuid,sid uuid,parent_id uuid,use_checkpoint boolean)
returns uuid language plpgsql set search_path='' as $$
declare src public.sources; pending public.sync_runs; rid uuid;
begin
  if not private.can_open_listening(wid) or coalesce(private.workspace_role(wid),'') not in ('owner','admin') then
    raise insufficient_privilege;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,17));
  select * into src from public.sources where workspace_id=wid and id=sid
    and provider in ('scrapecreators','creatorcrawl') and eligibility='approved' for update;
  if not found then raise check_violation; end if;
  if parent_id is not null and (src.provider<>'creatorcrawl' or not exists (select 1 from public.signals p
    where p.workspace_id=wid and p.source_id=sid and p.id=parent_id and p.evidence_kind='post' and p.url is not null)) then
    raise check_violation;
  end if;
  select * into pending from public.sync_runs where source_id=sid and state in ('queued','running');
  if found then
    if pending.parent_signal_id is not distinct from parent_id and pending.resume_collection=use_checkpoint then return pending.id; end if;
    raise sqlstate 'P1003' using message='Another page is pending for this source';
  end if;
  if not private.has_collection_lease(wid,src.provider) then raise object_not_in_prerequisite_state; end if;
  if use_checkpoint and not exists(select 1 from private.collection_checkpoints where source_id=sid) then raise check_violation; end if;
  if not private.has_collection_budget(wid,src.provider,true) then raise sqlstate 'P1001' using message='Collection budget unavailable'; end if;
  if (select count(*) from public.sync_runs where workspace_id=wid and not scheduled and created_at>now()-interval '1 hour')>=3 then
    raise sqlstate 'P1002' using message='Manual collection limit reached';
  end if;
  insert into public.sync_runs(workspace_id,project_id,source_id,parent_signal_id,requested_by,resume_collection)
    values(wid,src.project_id,sid,parent_id,auth.uid(),use_checkpoint) returning id into rid;
  return rid;
end $$;

create or replace function public.queue_source_page(wid uuid,sid uuid,use_checkpoint boolean)
returns uuid language sql security definer set search_path='' as $$
  select private.queue_manual_page(wid,sid,null,use_checkpoint)
$$;

create function public.queue_post_comments(wid uuid,post_id uuid)
returns uuid language sql security definer set search_path='' as $$
  select private.queue_manual_page(wid,(select source_id from public.signals where workspace_id=wid and id=post_id),post_id,false)
$$;

create function public.enqueue_due_collections(wid uuid)
returns integer language plpgsql security definer set search_path='' as $$
declare src public.sources; parent_id uuid; discover boolean; enqueued integer:=0;
begin
  perform pg_advisory_xact_lock(hashtextextended(wid::text,17));
  for src in select s.* from public.sources s join public.workspace_members m
      on m.workspace_id=s.workspace_id and m.user_id=s.scheduled_by and m.role in ('owner','admin')
    where s.workspace_id=wid and s.eligibility='approved' and s.next_collection_at<=now()
      and private.has_collection_lease(wid,s.provider)
      and not exists(select 1 from public.sync_runs r where r.source_id=s.id and r.state in ('queued','running'))
    order by s.next_collection_at,s.id for update of s skip locked
  loop
    if not private.has_collection_budget(wid,src.provider,true) then continue; end if;
    parent_id:=null;
    discover:=false;
    if src.listening_purpose='owned' and src.provider='creatorcrawl' then
      -- Refresh the recent feed once per day. The next tick can then collect comments.
      discover:=not exists(select 1 from public.sync_runs r where r.source_id=src.id and r.parent_signal_id is null
        and r.started_at>now()-interval '24 hours');
      if not discover then
        select p.id into parent_id from public.signals p
        where p.source_id=src.id and p.evidence_kind='post' and p.url is not null
          and coalesce(p.published_at,p.observed_at)>now()-interval '7 days'
        order by (select max(r.started_at) from public.sync_runs r where r.parent_signal_id=p.id) asc nulls first,
          coalesce(p.published_at,p.observed_at) desc,p.id limit 1;
      end if;
    elsif src.listening_purpose<>'competitor' then continue;
    end if;
    update public.sources set next_collection_at=now() + case
      when discover then interval '5 minutes'
      when src.listening_purpose='owned' then interval '4 hours' else interval '24 hours' end where id=src.id;
    if src.listening_purpose='owned' and not discover and parent_id is null then continue; end if;
    insert into public.sync_runs(workspace_id,project_id,source_id,parent_signal_id,requested_by,scheduled)
      values(wid,src.project_id,src.id,parent_id,src.scheduled_by,true);
    enqueued:=enqueued+1;
  end loop;
  return enqueued;
end $$;

create function private.stop_failed_schedule()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  update public.sources set scheduled_by=null,next_collection_at=null
    where id=new.source_id and scheduled_by=new.requested_by;
  return new;
end $$;
create trigger stop_failed_schedule after update of state on public.sync_runs for each row
  when (new.scheduled and old.state='running' and new.state in ('failed','credits_exhausted','restricted','unavailable'))
  execute function private.stop_failed_schedule();

create function private.claim_budgeted_collection(wid uuid,provider_name text,needs_lease boolean,allow_comments boolean,target_id uuid default null)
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
      where r.workspace_id=wid and r.state='queued' and s.provider=provider_name
        and (allow_comments or r.parent_signal_id is null) and (target_id is null or r.id=target_id)
      order by r.scheduled,r.created_at,r.id limit 1 for update of r skip locked
    )
    update public.sync_runs r set state='running',started_at=now()
    from next_job n where r.id=n.id returning r.id,n.platform,n.reference;
end $$;

-- Old workers can still claim post jobs, with the same spend checks.
create or replace function private.claim_collection_job(wid uuid,provider_name text,needs_lease boolean)
returns table(run_id uuid,platform text,reference text)
language sql set search_path='' as $$
  select * from private.claim_budgeted_collection(wid,provider_name,needs_lease,false)
$$;
create function public.claim_listening_page(wid uuid,provider_name text,target_id uuid default null)
returns table(run_id uuid,platform text,reference text,resuming boolean,cursor_value text,parent_signal_id uuid,parent_url text)
language sql security definer set search_path='' as $$
  select n.run_id,n.platform,n.reference,r.resume_collection,case when r.resume_collection then c.cursor_value end,
    r.parent_signal_id,p.url
  from private.claim_budgeted_collection(wid,provider_name,true,true,target_id) n
  join public.sync_runs r on r.id=n.run_id
  left join public.signals p on p.id=r.parent_signal_id and p.source_id=r.source_id
  left join private.collection_checkpoints c on c.source_id=r.source_id
$$;

-- A cron collector advertises availability through the next five-minute tick, including some jitter.
create function public.renew_cron_collection_lease(wid uuid,provider_name text)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform public.renew_collection_provider_lease(wid,provider_name);
  update private.collection_leases l set expires_at=now()+interval '10 minutes'
    where l.workspace_id=wid and l.provider=provider_name and exists (select 1 from private.workspace_provider_credentials c
      where c.workspace_id=wid and c.provider=provider_name);
end $$;

alter function public.finish_collection_page(uuid,text,integer,jsonb,text) set schema private;
create function public.finish_collection_page(rid uuid,result text,charged integer,evidence jsonb,continuation text)
returns integer language plpgsql security definer set search_path='' as $$
declare job public.sync_runs;
begin
  select * into strict job from public.sync_runs where id=rid and state='running' for update;
  if job.parent_signal_id is not null then
    perform 1 from public.sources where id=job.source_id for no key update;
    perform 1 from public.workspace_members where workspace_id=job.workspace_id and user_id=job.requested_by for share;
    return public.finish_collection(rid,result,charged,evidence);
  end if;
  return private.finish_collection_page(rid,result,charged,evidence,continuation);
end $$;

revoke execute on function private.has_collection_budget(uuid,text,boolean),private.queue_manual_page(uuid,uuid,uuid,boolean),
  private.reset_ineligible_schedule(),private.stop_failed_schedule(),private.claim_budgeted_collection(uuid,text,boolean,boolean,uuid),
  private.finish_collection_page(uuid,text,integer,jsonb,text) from public,anon,authenticated,service_role;
revoke execute on function public.collection_credit_limits(uuid),public.set_collection_credit_limit(uuid,text,integer),
  public.set_source_schedule(uuid,uuid,boolean),public.queue_post_comments(uuid,uuid),public.enqueue_due_collections(uuid),
  public.claim_listening_page(uuid,text,uuid),public.finish_collection_page(uuid,text,integer,jsonb,text),
  public.renew_cron_collection_lease(uuid,text) from public,anon,authenticated;
grant execute on function public.collection_credit_limits(uuid),public.set_collection_credit_limit(uuid,text,integer),
  public.set_source_schedule(uuid,uuid,boolean),public.queue_post_comments(uuid,uuid) to authenticated;
grant execute on function public.enqueue_due_collections(uuid),public.claim_listening_page(uuid,text,uuid),
  public.finish_collection_page(uuid,text,integer,jsonb,text),public.renew_cron_collection_lease(uuid,text) to service_role;
