set local lock_timeout = '5s';

create table private.workspace_signal_keywords (
  workspace_id uuid primary key references public.workspaces(id) on delete cascade,
  rules jsonb not null
);
alter table private.workspace_signal_keywords enable row level security;
revoke all on private.workspace_signal_keywords from public,anon,authenticated,service_role;

create function public.signal_keyword_rules(wid uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce((select k.rules from private.workspace_signal_keywords k where k.workspace_id=wid),'{}'::jsonb)
    where private.can_use_workspace_feature(wid,'listening') and private.can_open_listening(wid)
      and private.workspace_role(wid) in ('owner','admin','manager','analyst')
$$;

create function public.set_signal_keyword_rules(wid uuid,new_rules jsonb)
returns void language plpgsql security definer set search_path='' as $$
begin
  if not private.can_use_workspace_feature(wid,'listening') or not private.can_open_listening(wid)
      or coalesce(private.workspace_role(wid),'') not in ('owner','admin','manager','analyst') then
    raise insufficient_privilege;
  end if;
  if new_rules is null or jsonb_typeof(new_rules)<>'object' or octet_length(new_rules::text)>60000 then
    raise check_violation;
  end if;
  if exists(select 1 from jsonb_each(new_rules) r where r.key not in ('safety','delivery','price','service','quality','availability','other')
      or case when jsonb_typeof(r.value)='array' then jsonb_array_length(r.value)>24 else true end) then
    raise check_violation;
  end if;
  if exists(select 1 from jsonb_each(new_rules) r cross join lateral jsonb_array_elements(r.value) v
    where jsonb_typeof(v)<>'string' or char_length(btrim(v #>> '{}')) not between 1 and 80) then
    raise check_violation;
  end if;
  if not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429'; end if;
  insert into private.workspace_signal_keywords(workspace_id,rules) values(wid,new_rules)
    on conflict(workspace_id) do update set rules=excluded.rules;
end $$;

revoke all on function public.signal_keyword_rules(uuid),public.set_signal_keyword_rules(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.signal_keyword_rules(uuid),public.set_signal_keyword_rules(uuid,jsonb) to authenticated;

alter table private.workspace_provider_credentials
  drop constraint workspace_provider_credentials_provider_check,
  drop constraint workspace_provider_credentials_app_id_check,
  add constraint workspace_provider_credentials_provider_check check (provider in ('scrapecreators','creatorcrawl','meta','gemini')),
  add constraint workspace_provider_credentials_app_id_check check (
    (provider='meta' and app_id is not null and app_id ~ '^[0-9]{5,32}$')
    or (provider in ('scrapecreators','creatorcrawl','gemini') and app_id is null)
  );

create function public.worker_signal_classification(wid uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'keywords',coalesce((select k.rules from private.workspace_signal_keywords k where k.workspace_id=wid),'{}'::jsonb),
    'key',(select v.decrypted_secret from private.workspace_provider_credentials c
      join vault.decrypted_secrets v on v.id=c.secret_id where c.workspace_id=wid and c.provider='gemini')
  )
$$;
revoke all on function public.worker_signal_classification(uuid) from public,anon,authenticated;
grant execute on function public.worker_signal_classification(uuid) to service_role;

alter table private.signal_classifications
  drop constraint signal_classifications_classification_method_check,
  drop constraint signal_classifications_sentiment_check,
  add constraint signal_classifications_classification_method_check
    check (classification_method in ('gemini-flash','safety-regex','keyword')),
  add constraint signal_classifications_sentiment_check
    check ((classification_method='keyword' and sentiment='unclassified')
      or (classification_method<>'keyword' and sentiment in ('positive','negative','neutral','inquiry','sarcasm')));


create or replace function public.save_workspace_credential(wid uuid, provider_name text, app_identifier text, secret_value text)
returns void language plpgsql security definer set search_path='' as $$
declare existing uuid;
begin
  if not private.can_use_workspace_feature(wid,'integrations') then raise insufficient_privilege; end if;
  if coalesce(private.workspace_role(wid),'viewer') not in ('owner','admin') then raise insufficient_privilege; end if;
  if provider_name is null or provider_name not in ('scrapecreators','creatorcrawl','meta','gemini')
    or secret_value is null or length(trim(secret_value)) not between 8 and 2048
    or (provider_name='meta' and (app_identifier is null or app_identifier !~ '^[0-9]{5,32}$'))
  then raise check_violation using message='Invalid provider credential'; end if;
  if not private.consume_budget(auth.uid(),wid,'credential') then raise sqlstate 'PT429' using message='Credential request limit reached'; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text||provider_name,43));
  select c.secret_id into existing from private.workspace_provider_credentials c
  where c.workspace_id=wid and c.provider=provider_name;
  if existing is null then
    existing:=vault.create_secret(trim(secret_value),null,'Marketing Portal provider credential',null);
  else
    perform vault.update_secret(existing,trim(secret_value),null,null,null);
  end if;
  insert into private.workspace_provider_credentials(workspace_id,provider,app_id,secret_id)
    values(wid,provider_name,case when provider_name='meta' then app_identifier end,existing)
    on conflict(workspace_id,provider) do update set app_id=excluded.app_id,updated_at=now();
end $$;

create or replace function public.set_source_schedule(wid uuid,sid uuid,enabled boolean)
returns void language plpgsql security definer set search_path='' as $$
declare src public.sources; earliest timestamptz;
begin
  if not private.can_use_workspace_feature(wid,'listening') or not private.can_open_listening(wid) or coalesce(private.workspace_role(wid),'') not in ('owner','admin') then
    raise insufficient_privilege;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,17));
  select * into strict src from public.sources where workspace_id=wid and id=sid for update;
  if enabled and (src.eligibility<>'approved' or not (
      (src.listening_purpose='owned' and src.provider='creatorcrawl') or
      (src.listening_purpose in ('community','competitor') and src.provider in ('scrapecreators','creatorcrawl')))) then
    raise check_violation;
  end if;
  if enabled and src.next_collection_at is null then
    select max(r.created_at + case when src.listening_purpose in ('community','competitor') then interval '24 hours'
      when r.parent_signal_id is null then interval '5 minutes' else interval '4 hours' end)
      into earliest from public.sync_runs r where r.source_id=sid and r.scheduled;
  end if;
  update public.sources set scheduled_by=case when enabled then auth.uid() end,
    next_collection_at=case when enabled then coalesce(next_collection_at,greatest(now(),earliest)) end where id=sid;
  if not enabled then
    update public.sync_runs set state='failed',finished_at=now() where source_id=sid and scheduled and state='queued';
  end if;
end $$;

create or replace function public.enqueue_due_collections(wid uuid)
returns integer language plpgsql security definer set search_path='' as $$
declare src public.sources; parent_id uuid; discover boolean; enqueued integer:=0;
begin
  perform pg_advisory_xact_lock(hashtextextended(wid::text,17));
  for src in select s.* from public.sources s join public.workspace_members m
      on m.workspace_id=s.workspace_id and m.user_id=s.scheduled_by and m.role in ('owner','admin')
        and private.workspace_feature_for(m.workspace_id,m.user_id,'listening')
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
    elsif src.listening_purpose not in ('community','competitor') then continue;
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
    and role in ('owner','admin') and private.workspace_feature_for(run.workspace_id,run.requested_by,'listening') for share;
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
    where r.classification_method in ('gemini-flash','safety-regex','keyword') and r.summary is not null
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

create function public.read_agent_signal_topics(resource text,wid uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=(select auth.uid());
begin
  if not private.is_listening_member(wid,actor)
    or not private.workspace_feature_for(wid,actor,'listening')
    or not exists(select 1 from private.report_agent_grants(resource) g where g.wid=read_agent_signal_topics.wid) then
    raise insufficient_privilege;
  end if;
  if not private.consume_budget(actor,'00000000-0000-0000-0000-000000000000','mcp') then
    raise sqlstate 'PT429';
  end if;
  return (select coalesce(jsonb_agg(to_jsonb(summary) order by summary.signals desc,summary.topic),'[]'::jsonb) from (
    select coalesce(s.topic,'unclassified') as topic,count(*) as signals,
      count(*) filter(where s.sentiment in ('negative','sarcasm')) as negative,
      count(*) filter(where s.review_status='pending') as pending
    from public.signals s where s.workspace_id=wid and s.observed_at>=now()-interval '30 days'
    group by coalesce(s.topic,'unclassified') order by signals desc,topic limit 20
  ) summary);
end $$;
revoke all on function public.read_agent_signal_topics(text,uuid) from public,anon,authenticated;
grant execute on function public.read_agent_signal_topics(text,uuid) to authenticated;

-- The Time Tracker only needs its current page, totals, and Cairo capacity.
-- Keep the broader time_insights contract for reporting callers.
create function public.time_log(wid uuid,period_code text,scope_code text,kind_filter text,status_filter text,page_number integer)
returns jsonb language sql stable security invoker set search_path='' as $$
  with anchor as (
    select (statement_timestamp() at time zone 'Africa/Cairo')::date as today
  ), bounds as (
    select case period_code when 'today' then today when 'last' then today-extract(dow from today)::int-7
      when '2w' then today-extract(dow from today)::int-7 when '30' then today-29
      when 'all' then null else today-extract(dow from today)::int end as first_day,
      case period_code when 'last' then today-extract(dow from today)::int-3 else today end as last_day
    from anchor where period_code in ('today','week','last','2w','30','all')
  ), roster as (
    select user_id,display_name,can_review from private.time_report_members(wid,scope_code)
  ), visible as materialized (
    select e.id,e.user_id,e.started_at,e.elapsed_seconds,e.review_status,r.display_name,r.can_review
    from roster r join public.time_entries e on e.workspace_id=wid and e.user_id=r.user_id
    cross join bounds b where e.state='stopped'
      and (b.first_day is null or e.started_at >= (b.first_day::timestamp at time zone 'Africa/Cairo'))
      and e.started_at < ((b.last_day+1)::timestamp at time zone 'Africa/Cairo')
      and (kind_filter='all' or e.entry_kind=kind_filter)
      and (status_filter='all' or e.review_status=status_filter)
  ), sliced as (
    select * from visible order by started_at desc,id desc
    limit 25 offset ((least(greatest(page_number,1),100000)-1)*25)
  ), directory as materialized (
    select member_id,email from public.workspace_directory(wid)
  )
  select jsonb_build_object(
    'summary',(select jsonb_build_object('entries',count(*),'seconds',coalesce(sum(elapsed_seconds),0),
      'approvedSeconds',coalesce(sum(elapsed_seconds) filter(where review_status='approved'),0)) from visible),
    'capacityHours',(select case when first_day is not null then greatest(1,(
      select count(*) from generate_series(first_day::timestamp,last_day::timestamp,interval '1 day') d
      where extract(dow from d) between 0 and 4)) * 8 end from bounds),
    'rows',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'mine',s.user_id=(select auth.uid()),
      'person',coalesce(p.email,s.display_name),'title',coalesce(nullif(e.note,''),t.title,'Workspace time'),
      'taskId',e.task_id,'taskTitle',t.title,'accountId',e.account_id,'accountName',a.name,'note',e.note,
      'kind',e.entry_kind,'source',e.entry_source,'edited',e.edited,'status',s.review_status,'rating',e.review_rating,
      'startedAt',s.started_at,'endedAt',e.ended_at,'seconds',s.elapsed_seconds,'canReview',s.can_review,'notes',(
        select coalesce(jsonb_agg(jsonb_build_object('id',n.id,'person',n.email,'body',n.body,'at',n.created_at)
          order by n.created_at,n.id),'[]'::jsonb)
        from (select msg.id,msg.body,msg.created_at,author.email from public.time_entry_notes msg
          left join directory author on author.member_id=msg.author_id
          where msg.entry_id=s.id order by msg.created_at desc,msg.id desc limit 5) n))
      order by s.started_at desc,s.id desc)
      from sliced s join public.time_entries e on e.id=s.id
      left join directory p on p.member_id=s.user_id
      left join public.tasks t on t.id=e.task_id and t.workspace_id=wid
      left join public.time_accounts a on a.id=e.account_id and a.workspace_id=wid),'[]'::jsonb))
$$;
revoke all on function public.time_log(uuid,text,text,text,text,integer) from public,anon,authenticated;
grant execute on function public.time_log(uuid,text,text,text,text,integer) to authenticated;
