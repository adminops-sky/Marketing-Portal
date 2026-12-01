alter table public.workspaces
  add column monthly_credit_quota integer not null default 500 check (monthly_credit_quota>=0),
  add column credits_used_current_period integer not null default 0 check (credits_used_current_period>=0),
  add column quota_period_start timestamptz not null default date_trunc('month', now(), 'UTC');

alter table public.time_accounts
  add column monthly_credit_quota integer not null default 500 check (monthly_credit_quota>=0),
  add column credits_used_current_period integer not null default 0 check (credits_used_current_period>=0),
  add column quota_period_start timestamptz not null default date_trunc('month', now(), 'UTC');

alter table public.sources add column time_account_id uuid,
  add foreign key (workspace_id,time_account_id) references public.time_accounts(workspace_id,id);
alter table public.sync_runs add column time_account_id uuid,
  add foreign key (workspace_id,time_account_id) references public.time_accounts(workspace_id,id);
create index sources_credit_account on public.sources(workspace_id,time_account_id) where time_account_id is not null;
create index sync_runs_credit_account on public.sync_runs(workspace_id,time_account_id) where time_account_id is not null;

update public.workspaces w set credits_used_current_period=usage.credits
from (
  select r.workspace_id,least(sum(r.credits),2147483647)::integer as credits
  from public.sync_runs r where r.credits is not null and r.finished_at>=date_trunc('month',now(),'UTC')
  group by r.workspace_id
) usage where w.id=usage.workspace_id;

alter table public.signals drop constraint signals_sentiment_check,
  add constraint signals_sentiment_check check (sentiment in ('unclassified','positive','negative','neutral','inquiry','sarcasm','noise','unclear')),
  add column summary text check (length(summary) between 1 and 280);

create table private.signal_classifications (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  platform text not null check (platform in ('facebook','instagram','tiktok')),
  evidence_kind text not null check (evidence_kind in ('post','comment')),
  external_id text not null check (length(external_id) between 1 and 200),
  sentiment text not null check (sentiment in ('positive','negative','neutral','inquiry','sarcasm')),
  topic text not null check (topic in ('safety','delivery','price','service','quality','availability','other')),
  segment text not null check (segment in ('purchase intent','customer experience','product research','unassigned')),
  summary text not null check (length(summary) between 1 and 280),
  alert_type text check (alert_type in ('complaint','possible emergency')),
  classification_method text not null check (classification_method in ('gemini-flash','safety-regex')),
  primary key (workspace_id,platform,evidence_kind,external_id)
);
alter table private.signal_classifications enable row level security;
revoke all on private.signal_classifications from public,anon,authenticated,service_role;

create function public.read_collection_classifications(rid uuid,external_ids text[])
returns table(external_id text,sentiment text,topic text,segment text,summary text,alert_type text,classification_method text)
language sql stable security definer set search_path='' as $$
  select c.external_id,c.sentiment,c.topic,c.segment,c.summary,c.alert_type,c.classification_method
  from public.sync_runs r join public.sources s on s.id=r.source_id
  join private.signal_classifications c on c.workspace_id=r.workspace_id
    and c.platform=case when s.platform in ('facebook_page','facebook_group') then 'facebook' else s.platform end
    and c.evidence_kind=case when r.parent_signal_id is null then 'post' else 'comment' end
  where r.id=rid and r.state='running' and cardinality(external_ids)<=100 and c.external_id=any(external_ids)
$$;
revoke all on function public.read_collection_classifications(uuid,text[]) from public,anon,authenticated;
grant execute on function public.read_collection_classifications(uuid,text[]) to service_role;

create function private.has_monthly_collection_budget(wid uuid,aid uuid,reserve boolean)
returns boolean language sql stable set search_path='' as $$
  with pending as (
    select count(*) as total,count(*) filter(where r.time_account_id=aid) as for_account
    from public.sync_runs r where reserve and r.workspace_id=wid and r.state in ('queued','running')
  ), period as (
    select date_trunc('month',now(),'UTC') as starts_at
  )
  select exists (
    select 1 from public.workspaces w cross join pending p cross join period
    left join public.time_accounts a on a.workspace_id=w.id and a.id=aid
    where w.id=wid
      and case when w.quota_period_start=period.starts_at then w.credits_used_current_period else 0 end+p.total < w.monthly_credit_quota
      and (aid is null or (a.id is not null and
        case when a.quota_period_start=period.starts_at then a.credits_used_current_period else 0 end+p.for_account < a.monthly_credit_quota))
  )
$$;

create function private.snapshot_collection_budget()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(new.workspace_id::text,17));
  select s.time_account_id into new.time_account_id from public.sources s
    where s.workspace_id=new.workspace_id and s.id=new.source_id;
  if new.state='queued' and not private.has_monthly_collection_budget(new.workspace_id,new.time_account_id,true) then
    raise sqlstate 'P1004' using message='CREDIT_QUOTA_EXCEEDED';
  end if;
  return new;
end $$;
create trigger snapshot_collection_budget before insert on public.sync_runs
  for each row execute function private.snapshot_collection_budget();

create function public.collection_monthly_usage(wid uuid)
returns table(account_id uuid,account_name text,quota integer,used integer,period_start timestamptz)
language sql stable security definer set search_path='' as $$
  with period as (select date_trunc('month',now(),'UTC') as start_at),
    limits as (
      select null::uuid as account_id,w.name as account_name,w.monthly_credit_quota as quota,
        w.credits_used_current_period as used,w.quota_period_start,false as archived
      from public.workspaces w where w.id=wid
      union all
      select a.id,a.name,a.monthly_credit_quota,a.credits_used_current_period,a.quota_period_start,a.archived_at is not null
      from public.time_accounts a where a.workspace_id=wid
    )
  select l.account_id,l.account_name,l.quota,case when l.quota_period_start=p.start_at then l.used else 0 end,p.start_at
  from limits l cross join period p
  where private.workspace_role(wid) in ('owner','admin') and (not l.archived or l.used>0)
  order by l.account_id is not null,l.account_name,l.account_id
$$;

create function public.set_collection_monthly_quota(wid uuid,aid uuid,quota integer)
returns void language plpgsql security definer set search_path='' as $$
begin
  if coalesce(private.workspace_role(wid),'') not in ('owner','admin') then raise insufficient_privilege; end if;
  if quota is null or quota<0 then raise check_violation; end if;
  if not private.consume_budget(auth.uid(),wid,'credential') then raise sqlstate 'PT429'; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,17));
  if aid is null then
    update public.workspaces set monthly_credit_quota=quota where id=wid;
  else
    update public.time_accounts set monthly_credit_quota=quota where workspace_id=wid and id=aid;
  end if;
  if not found then raise no_data_found; end if;
end $$;

create function public.set_source_time_account(wid uuid,sid uuid,aid uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
  if coalesce(private.workspace_role(wid),'') not in ('owner','admin') then raise insufficient_privilege; end if;
  if not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429'; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,17));
  if aid is not null and not exists(select 1 from public.time_accounts a where a.workspace_id=wid and a.id=aid and a.archived_at is null) then
    raise foreign_key_violation;
  end if;
  update public.sources set time_account_id=aid where workspace_id=wid and id=sid and provider in ('creatorcrawl','scrapecreators');
  if not found then raise no_data_found; end if;
end $$;
revoke all on function private.has_monthly_collection_budget(uuid,uuid,boolean),private.snapshot_collection_budget()
  from public,anon,authenticated,service_role;
revoke all on function public.collection_monthly_usage(uuid),public.set_collection_monthly_quota(uuid,uuid,integer),
  public.set_source_time_account(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.collection_monthly_usage(uuid),public.set_collection_monthly_quota(uuid,uuid,integer),
  public.set_source_time_account(uuid,uuid,uuid) to authenticated;

create or replace function private.queue_manual_page(wid uuid,sid uuid,parent_id uuid,use_checkpoint boolean)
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
  if parent_id is not null and (not exists (select 1 from public.signals p
    where p.workspace_id=wid and p.source_id=sid and p.id=parent_id and p.evidence_kind='post' and p.url is not null)) then
    raise check_violation;
  end if;
  if not private.has_monthly_collection_budget(wid,src.time_account_id,false) then
    raise sqlstate 'P1004' using message='CREDIT_QUOTA_EXCEEDED';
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

create or replace function public.enqueue_due_collections(wid uuid)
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
    if not private.has_collection_budget(wid,src.provider,true) or
      not private.has_monthly_collection_budget(wid,src.time_account_id,true) then continue; end if;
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
        and private.has_monthly_collection_budget(wid,r.time_account_id,false)
        and (allow_comments or r.parent_signal_id is null) and (target_id is null or r.id=target_id)
      order by r.scheduled,r.created_at,r.id limit 1 for update of r skip locked for share of s,m skip locked
    )
    update public.sync_runs r set state='running',started_at=now()
    from next_job n where r.id=n.id returning r.id,n.platform,n.reference;
end $$;

-- Finishes, claims, schedules and budget overrides serialize per workspace. Lease
-- renewal uses a separate key and never waits for the workspace collection lock.
alter table private.collection_leases
  add column consecutive_failures integer not null default 0 check (consecutive_failures between 0 and 8);

create or replace function public.finish_collection(rid uuid,result text,charged integer,evidence jsonb)
returns integer language plpgsql security definer set search_path='' as $$
declare run public.sync_runs; src public.sources; kind text; network text; saved integer:=0;
  period_start timestamptz:=date_trunc('month',now(),'UTC');
begin
  select * into strict run from public.sync_runs where id=rid;
  perform pg_advisory_xact_lock(hashtextextended(run.workspace_id::text,17));
  select * into strict run from public.sync_runs where id=rid for update;
  if run.state not in ('queued','running') then return run.rows_saved; end if;
  if run.state<>'running' then raise object_not_in_prerequisite_state; end if;
  if result is null or result not in ('complete','partial','restricted','unavailable','credits_exhausted','failed')
      or charged<0 then raise check_violation; end if;

  select * into strict src from public.sources where id=run.source_id for no key update;
  perform 1 from public.workspace_members where workspace_id=run.workspace_id and user_id=run.requested_by
    and role in ('owner','admin') for share;
  if not found or src.eligibility<>'approved' or (run.scheduled and src.scheduled_by is distinct from run.requested_by) then
    result:='failed';
  end if;

  if result in ('complete','partial') then
    if evidence is null or jsonb_typeof(evidence)<>'array' or jsonb_array_length(evidence)>100 then raise check_violation; end if;
    kind:=case when run.parent_signal_id is null then 'post' else 'comment' end;
    network:=case when src.platform in ('facebook_page','facebook_group') then 'facebook' else src.platform end;

    insert into private.signal_classifications(workspace_id,platform,evidence_kind,external_id,sentiment,topic,segment,summary,alert_type,classification_method)
    select run.workspace_id,network,kind,r.external_id,r.sentiment,r.topic,r.segment,r.summary,r.alert_type,r.classification_method
    from jsonb_to_recordset(evidence) r(external_id text,sentiment text,topic text,segment text,summary text,alert_type text,classification_method text)
    where r.classification_method in ('gemini-flash','safety-regex') and r.summary is not null
    on conflict do nothing;

    insert into public.signals(workspace_id,project_id,source_id,external_id,content,search_text,url,published_at,reactions,comment_count,
      shares,views,evidence_kind,parent_signal_id,sentiment,segment,topic,alert_type,classification_method,summary)
    select run.workspace_id,run.project_id,run.source_id,r.external_id,r.content,r.search_text,r.url,r.published_at,r.reactions,r.comment_count,
      r.shares,r.views,kind,run.parent_signal_id,coalesce(c.sentiment,r.sentiment,'unclassified'),coalesce(c.segment,r.segment),
      coalesce(c.topic,r.topic),coalesce(c.alert_type,r.alert_type),coalesce(c.classification_method,r.classification_method),c.summary
    from jsonb_to_recordset(evidence) r(external_id text,content text,search_text text,url text,published_at timestamptz,
      reactions bigint,comment_count bigint,shares bigint,views bigint,sentiment text,segment text,topic text,alert_type text,classification_method text)
    left join private.signal_classifications c on c.workspace_id=run.workspace_id and c.platform=network
      and c.evidence_kind=kind and c.external_id=r.external_id
    on conflict(source_id,evidence_kind,external_id) do nothing;
    get diagnostics saved=row_count;

    -- Retrying a classification can enrich older, unreviewed evidence. User
    -- sentiment and previously stored classifications remain intact.
    update public.signals s set sentiment=c.sentiment,topic=c.topic,segment=c.segment,summary=c.summary,
      alert_type=c.alert_type,classification_method=c.classification_method
    from private.signal_classifications c,jsonb_to_recordset(evidence) r(external_id text)
    where s.source_id=run.source_id and s.evidence_kind=kind and s.external_id=r.external_id
      and s.summary is null and s.review_status='pending' and s.sentiment='unclassified'
      and c.workspace_id=run.workspace_id and c.platform=network and c.evidence_kind=kind and c.external_id=s.external_id;

    if kind='post' then
      update public.signals s set reactions=e.reactions,comment_count=e.comment_count,shares=e.shares,views=e.views,metrics_observed_at=now()
      from jsonb_to_recordset(evidence) e(external_id text,reactions bigint,comment_count bigint,shares bigint,views bigint)
      where s.source_id=run.source_id and s.evidence_kind='post' and s.external_id=e.external_id;
    end if;
    update public.sources set last_success_at=now() where id=run.source_id;
  end if;

  if charged is not null then
    update public.workspaces w set quota_period_start=period_start,
      credits_used_current_period=least(2147483647,charged::bigint+
        case when w.quota_period_start=period_start then w.credits_used_current_period else 0 end)::integer
      where w.id=run.workspace_id;
    update public.time_accounts a set quota_period_start=period_start,
      credits_used_current_period=least(2147483647,charged::bigint+
        case when a.quota_period_start=period_start then a.credits_used_current_period else 0 end)::integer
      where a.workspace_id=run.workspace_id and a.id=run.time_account_id;
  end if;
  if result<>'failed' then
    update private.collection_leases l set consecutive_failures=0,retry_after_at=null
      where l.workspace_id=run.workspace_id and l.provider=src.provider;
  end if;
  update public.sync_runs set state=result,credits=charged,rows_saved=saved,finished_at=now() where id=rid;
  return saved;
end $$;

create or replace function public.finish_collection_page(rid uuid,result text,charged integer,evidence jsonb,continuation text)
returns integer language plpgsql security definer set search_path='' as $$
declare job public.sync_runs;
begin
  select * into strict job from public.sync_runs where id=rid;
  perform pg_advisory_xact_lock(hashtextextended(job.workspace_id::text,17));
  select * into strict job from public.sync_runs where id=rid for update;
  if job.state not in ('queued','running') then return job.rows_saved; end if;
  if job.parent_signal_id is not null then
    return public.finish_collection(rid,result,charged,evidence);
  end if;
  return private.finish_collection_page(rid,result,charged,evidence,continuation);
end $$;

create or replace function public.finish_rate_limited_collection_page(rid uuid,charged integer,retry_seconds integer)
returns integer language plpgsql security definer set search_path='' as $$
declare job public.sync_runs; provider_name text;
begin
  if retry_seconds is null or retry_seconds not between 1 and 3600 then raise check_violation; end if;
  select * into strict job from public.sync_runs where id=rid;
  perform pg_advisory_xact_lock(hashtextextended(job.workspace_id::text,17));
  select * into strict job from public.sync_runs where id=rid for update;
  if job.state not in ('queued','running') then return job.rows_saved; end if;
  if job.state<>'running' then raise object_not_in_prerequisite_state; end if;
  select s.provider into strict provider_name from public.sources s where s.id=job.source_id;
  update private.collection_leases l
    set retry_after_at=greatest(l.retry_after_at,now()+make_interval(secs => greatest(retry_seconds,5*(1 << l.consecutive_failures)))),
      consecutive_failures=least(8,l.consecutive_failures+1)
    where l.workspace_id=job.workspace_id and l.provider=provider_name;
  return public.finish_collection_page(rid,'failed',charged,'[]'::jsonb,null);
end $$;

create or replace function private.stop_failed_schedule()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.state in ('credits_exhausted','restricted','unavailable') then
    update public.sources set scheduled_by=null,next_collection_at=null
      where id=new.source_id and scheduled_by=new.requested_by;
  end if;
  return new;
end $$;

-- Supabase Realtime applies the existing workspace-filtered SELECT policies.
do $$
begin
  if not exists(select 1 from pg_publication where pubname='supabase_realtime') then
    create publication supabase_realtime;
  end if;
  if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='signals') then
    alter publication supabase_realtime add table public.signals;
  end if;
  if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='sync_runs') then
    alter publication supabase_realtime add table public.sync_runs;
  end if;
end $$;

create or replace function public.overview(wid uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
  select jsonb_build_object(
    'signals',(select count(*) from public.signals where workspace_id=wid),
    'negative',(select count(*) from public.signals where workspace_id=wid and sentiment in ('negative','sarcasm')),
    'review_queue',(select count(*) from public.signals where workspace_id=wid and review_status='pending'),
    'open_tasks',(select count(*) from public.tasks where workspace_id=wid and status not in ('done','cancelled')),
    'projects',(select count(*) from public.projects where workspace_id=wid),
    'sources',(select count(*) from public.sources where workspace_id=wid),
    'last_sync',(select max(last_success_at) from public.sources where workspace_id=wid),
    'series',(select jsonb_agg(jsonb_build_object('day',d.day,'total',coalesce(s.total,0)) order by d.day)
      from (select (timezone('UTC', now())::date-i) as day from generate_series(0,6) as i) d
      left join (select timezone('UTC', observed_at)::date as day,count(*) as total from public.signals
        where workspace_id=wid and observed_at >= ((timezone('UTC', now())::date-6)::timestamp at time zone 'UTC') group by 1) s using (day))
  );
$$;
create or replace function private.freeze_report(wid uuid,label text,first_day date,last_day date,client text,request_key uuid)
returns uuid language plpgsql set search_path='' as $$
declare saved public.reports;
begin
  if first_day is null or last_day is null or last_day-first_day not between 0 and 92 or
    label is null or length(trim(label)) not between 1 and 100 then raise check_violation; end if;
  with source_counts as (
    select s.id,s.name,s.provider,count(*) as signals,count(*) filter(where i.sentiment in ('negative','sarcasm')) as negative,
      count(*) filter(where i.review_status<>'pending') as reviewed
    from public.signals i join public.sources s on s.id=i.source_id and s.workspace_id=i.workspace_id
    where i.workspace_id=wid and i.observed_at>=first_day::timestamp at time zone 'UTC'
      and i.observed_at<(last_day+1)::timestamp at time zone 'UTC'
    group by s.id
  )
  insert into public.reports(workspace_id,created_by,title,period_start,period_end,agent_client_id,agent_request_id,snapshot)
    select wid,auth.uid(),trim(label),first_day,last_day,client,request_key,
      jsonb_build_object('version',2,'basis','observed UTC','sources',coalesce(jsonb_agg(to_jsonb(sc) order by sc.name,sc.id),'[]'),
        'signals',coalesce(sum(signals),0),'negative',coalesce(sum(negative),0),'reviewed',coalesce(sum(reviewed),0))
      from source_counts sc
    on conflict on constraint report_agent_request do nothing returning * into saved;
  if not found then
    select * into strict saved from public.reports r where r.created_by=auth.uid() and r.agent_client_id=client and r.agent_request_id=request_key;
    if (saved.workspace_id,saved.title,saved.period_start,saved.period_end) is distinct from (wid,trim(label),first_day,last_day)
      then raise check_violation using message='Request already used for different snapshot'; end if;
  end if;
  return saved.id;
end $$;
