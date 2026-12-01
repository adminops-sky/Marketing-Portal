alter table public.sources
  add column schedule_mode text,
  add column schedule_minutes integer,
  add column schedule_local_time time without time zone,
  add column schedule_saved_at timestamptz,
  drop constraint source_schedule_complete,
  add constraint source_schedule_complete check (
    (scheduled_by is null) = (next_collection_at is null)
    or (schedule_mode is not distinct from 'once' and scheduled_by is not null and next_collection_at is null)
  ),
  add constraint source_schedule_settings check (
    (schedule_mode is null and schedule_minutes is null and schedule_local_time is null)
    or (schedule_mode='interval' and schedule_minutes is not null and schedule_minutes between 5 and 1440 and schedule_local_time is null)
    or (schedule_mode='daily' and schedule_minutes is null and schedule_local_time is not null and schedule_local_time < time '24:00')
    or (schedule_mode='once' and schedule_minutes is null and schedule_local_time is null)
  );

create index sources_hosted_due_idx on public.sources(next_collection_at,workspace_id)
  where next_collection_at is not null and eligibility='approved';

create function private.next_daily_collection(local_time time without time zone, after_time timestamptz)
returns timestamptz language sql stable set search_path='' as $$
  select (today + case when occurrence <= after_time then 1 else 0 end + local_time) at time zone 'Africa/Cairo'
  from (
    select day as today, (day + local_time) at time zone 'Africa/Cairo' as occurrence
    from (select (after_time at time zone 'Africa/Cairo')::date as day) d
  ) local_slot
$$;

create function public.save_source_collection_schedule(wid uuid,sid uuid,cadence text,every_minutes integer,local_time text,local_date text)
returns void language plpgsql security definer set search_path='' as $$
declare src public.sources; upcoming timestamptz; requested_time time without time zone;
begin
  if not private.can_edit_workspace_feature(wid,'listening') or not private.can_open_listening(wid)
    or coalesce(private.workspace_role(wid),'') not in ('owner','admin')
    or not exists(select 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=auth.uid()
      and m.role in ('owner','admin')) then raise insufficient_privilege; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,17));
  select * into strict src from public.sources where workspace_id=wid and id=sid for update;
  if cadence='off' then
    perform public.set_source_schedule(wid,sid,false);
    return;
  end if;
  if src.eligibility<>'approved' or src.provider not in ('creatorcrawl','scrapecreators')
    or not exists(select 1 from private.workspace_provider_credentials c where c.workspace_id=wid and c.provider=src.provider)
    then raise object_not_in_prerequisite_state; end if;
  if cadence in ('daily','once') then
    if local_time is null or local_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise check_violation; end if;
    requested_time:=local_time::time;
  end if;
  case cadence
    when 'interval' then
      if every_minutes is null or every_minutes not between 5 and 1440 then raise check_violation; end if;
      upcoming:=now()+make_interval(mins=>every_minutes);
    when 'daily' then upcoming:=private.next_daily_collection(requested_time,now());
    when 'once' then
      if local_date is null or local_date !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then raise check_violation; end if;
      upcoming:=(local_date::date+requested_time) at time zone 'Africa/Cairo';
      if upcoming<=now() or upcoming>now()+interval '1 year' then raise check_violation; end if;
    else raise check_violation;
  end case;
  -- Save new preferences without allowing an old queued run to spend against the new schedule.
  update public.sync_runs set state='failed',finished_at=now()
    where source_id=sid and scheduled and state='queued';
  update public.sources set scheduled_by=auth.uid(),next_collection_at=upcoming,schedule_mode=cadence,schedule_saved_at=now(),
    schedule_minutes=case when cadence='interval' then every_minutes end,
    schedule_local_time=case when cadence='daily' then requested_time end where id=sid;
end $$;

create or replace function public.enqueue_due_collections(wid uuid)
returns integer language plpgsql security definer set search_path='' as $$
declare src public.sources; parent_id uuid; discover boolean; enqueued integer:=0;
begin
  perform pg_advisory_xact_lock(hashtextextended(wid::text,17));
  for src in select s.* from public.sources s join public.workspace_members m
      on m.workspace_id=s.workspace_id and m.user_id=s.scheduled_by and m.role in ('owner','admin')
        and private.workspace_feature_write_for(m.workspace_id,m.user_id,'listening')
    where s.workspace_id=wid and s.eligibility='approved' and s.next_collection_at<=now()
      and private.has_collection_lease(wid,s.provider)
      and not exists(select 1 from public.sync_runs r where r.source_id=s.id and r.state in ('queued','running'))
    order by s.next_collection_at,s.id for update of s skip locked
  loop
    if not private.has_collection_budget(wid,src.provider,true) or
      not private.has_monthly_collection_budget(wid,src.time_account_id,true) then continue; end if;
    parent_id:=null;
    discover:=false;
    if src.schedule_mode is not null then
      update public.sources set next_collection_at=case src.schedule_mode
        when 'interval' then now()+make_interval(mins=>src.schedule_minutes)
        when 'daily' then private.next_daily_collection(src.schedule_local_time,now())
        when 'once' then null end where id=src.id;
    else
      -- Existing schedules keep their original cadence until edited.
      if src.listening_purpose='owned' and src.provider='creatorcrawl' then
        discover:=not exists(select 1 from public.sync_runs r where r.source_id=src.id and r.parent_signal_id is null
          and r.started_at>now()-interval '24 hours');
        if not discover then
          select p.id into parent_id from public.signals p
          where p.source_id=src.id and p.evidence_kind='post' and p.url is not null and p.dismissed_at is null
            and coalesce(p.published_at,p.observed_at)>now()-interval '7 days'
          order by (select max(r.started_at) from public.sync_runs r where r.parent_signal_id=p.id) asc nulls first,
            coalesce(p.published_at,p.observed_at) desc,p.id limit 1;
        end if;
      elsif src.listening_purpose not in ('community','competitor') then continue;
      end if;
      update public.sources set next_collection_at=now()+case
        when discover then interval '5 minutes'
        when src.listening_purpose='owned' then interval '4 hours' else interval '24 hours' end where id=src.id;
      if src.listening_purpose='owned' and not discover and parent_id is null then continue; end if;
    end if;
    insert into public.sync_runs(workspace_id,project_id,source_id,parent_signal_id,requested_by,scheduled)
      values(wid,src.project_id,src.id,parent_id,src.scheduled_by,true);
    enqueued:=enqueued+1;
  end loop;
  return enqueued;
end $$;

-- Save one relevant comment page per successful scheduled feed when the budget allows.
create function private.queue_priority_comments()
returns trigger language plpgsql security definer set search_path='' as $$
declare src public.sources; post_id uuid;
begin
  if not new.scheduled or old.state<>'running' or new.state not in ('complete','partial')
    or new.parent_signal_id is not null then return new; end if;
  select * into src from public.sources where id=new.source_id and eligibility='approved'
    and schedule_mode is not null and scheduled_by=new.requested_by and schedule_saved_at<=new.started_at;
  if not found or not private.workspace_feature_write_for(src.workspace_id,new.requested_by,'listening')
    or not private.has_collection_budget(src.workspace_id,src.provider,true)
    or not private.has_monthly_collection_budget(src.workspace_id,src.time_account_id,true) then return new; end if;
  select p.id into post_id from public.signals p
    where p.source_id=src.id and p.evidence_kind='post' and p.url is not null and p.dismissed_at is null
      and p.comment_count is distinct from 0
      and p.metrics_observed_at >= new.started_at
      and not exists(select 1 from public.sync_runs r where r.parent_signal_id=p.id and
        (r.state in ('queued','running') or r.started_at>now()-interval '24 hours'))
    order by p.priority_score desc,coalesce(p.published_at,p.observed_at) desc,p.id limit 1;
  if post_id is not null then
    insert into public.sync_runs(workspace_id,project_id,source_id,parent_signal_id,requested_by,scheduled)
      values(new.workspace_id,new.project_id,new.source_id,post_id,new.requested_by,true);
  end if;
  return new;
end $$;

create trigger queue_priority_comments after update of state on public.sync_runs
for each row when (new.state in ('complete','partial') and new.scheduled and new.parent_signal_id is null)
execute function private.queue_priority_comments();

-- Exclude backoff, insufficient budgets, and stale authorizations from the dispatch scan.
create function public.hosted_collection_workspaces()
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
    where r.scheduled and r.state='queued' and r.created_at>now()-interval '1 hour'
      and s.eligibility='approved' and s.scheduled_by=r.requested_by
      and exists(select 1 from public.workspace_members m where m.workspace_id=r.workspace_id
        and m.user_id=r.requested_by and m.role in ('owner','admin'))
      and private.workspace_feature_write_for(r.workspace_id,r.requested_by,'listening')
      and private.has_collection_budget(r.workspace_id,s.provider,false)
      and private.has_monthly_collection_budget(r.workspace_id,r.time_account_id,false)
  ) w join private.workspace_provider_credentials c on c.workspace_id=w.workspace_id and c.provider=w.provider
  left join private.collection_leases l on l.workspace_id=w.workspace_id and l.provider=w.provider
  where l.retry_after_at is null or l.retry_after_at<=now()
  order by w.workspace_id,(w.target_id is null),w.due,w.tie
  ) ready order by ready.due,ready.workspace_id
$$;

-- Claim only scheduled jobs. Manual collection remains owned by its portal request.
create function public.claim_hosted_collection_page(wid uuid,provider_name text,target_id uuid)
returns table(run_id uuid,platform text,reference text,resuming boolean,cursor_value text,parent_signal_id uuid,parent_url text)
language plpgsql security definer set search_path='' as $$
declare pending uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended(wid::text,17));
  select r.id into pending from public.sync_runs r join public.sources s on s.id=r.source_id
  where r.workspace_id=wid and r.scheduled and r.state='queued' and r.created_at>now()-interval '1 hour'
    and (target_id is null or r.id=target_id) and s.provider=provider_name and s.eligibility='approved'
    and s.scheduled_by=r.requested_by and private.workspace_feature_write_for(wid,r.requested_by,'listening')
    and private.has_monthly_collection_budget(wid,r.time_account_id,false)
  order by r.created_at,r.id limit 1;
  if pending is not null then
    return query select * from public.claim_listening_page(wid,provider_name,pending);
  end if;
end $$;

revoke all on function private.next_daily_collection(time without time zone,timestamptz),private.queue_priority_comments(),
  public.save_source_collection_schedule(uuid,uuid,text,integer,text,text),
  public.hosted_collection_workspaces(),public.claim_hosted_collection_page(uuid,text,uuid) from public,anon,authenticated;
grant execute on function public.save_source_collection_schedule(uuid,uuid,text,integer,text,text) to authenticated;
grant execute on function public.hosted_collection_workspaces(),public.claim_hosted_collection_page(uuid,text,uuid) to service_role;
