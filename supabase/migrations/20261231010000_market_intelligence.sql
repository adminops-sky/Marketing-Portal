-- Phase 11: market intelligence.
-- 1. A source belongs to the client of its project, or to a competitor of that client. Who can open the client and Market Intelligence sees its posts.
-- 2. TikTok can be searched by word. AI reads a post with the market description of its client.
-- 3. Every credit counts towards the daily limit. A business search counts too, before the provider is called. A paused or ended client collects nothing.
-- 4. A business found by an ad search becomes a lead when a person picks it. Nothing else of the search is stored.
-- 5. A complaint or possible emergency alerts the client's people once. Everything else is one daily summary. Complaints count towards client health.
set local lock_timeout='4s';

create or replace function pg_temp.patch(fn regprocedure,before_text text,after_text text) returns void language plpgsql as $$
declare body text:=pg_get_functiondef(fn);
begin
  if (length(body)-length(replace(body,before_text,'')))/length(before_text)<>1 then raise exception '% changed near: %',fn,left(before_text,80); end if;
  execute replace(body,before_text,after_text);
end $$;

-- 1. Whose a source is. The client of its project decides, so the tasks, the credits and the posts of a source always count for the same client.
create function private.set_source_client() returns trigger language plpgsql security definer set search_path='' as $$
begin
  new.time_account_id:=coalesce((select p.client_id from public.projects p where p.workspace_id=new.workspace_id and p.id=new.project_id),new.time_account_id);
  return new;
end $$;
create trigger set_source_client before insert or update of project_id,time_account_id on public.sources for each row execute function private.set_source_client();
create function private.move_project_sources() returns trigger language plpgsql security definer set search_path='' as $$
begin
  update public.sources set time_account_id=new.client_id where workspace_id=new.workspace_id and project_id=new.id;
  return null;
end $$;
create trigger move_project_sources after update of client_id on public.projects for each row
  when (new.client_id is distinct from old.client_id) execute function private.move_project_sources();
update public.sources s set time_account_id=p.client_id from public.projects p
  where p.workspace_id=s.workspace_id and p.id=s.project_id and p.client_id is distinct from s.time_account_id and p.client_id is not null;

create function private.sees_all_clients(wid uuid,person uuid) returns boolean language sql stable set search_path='' as $$
  select private.is_platform_admin_actor(person) or exists(select from public.workspace_members m
    where m.workspace_id=wid and m.user_id=person and m.role in ('owner','admin','md'))
$$;
-- The sources a person may read: they need Market Intelligence and the client. A source without a client is for who sees all clients.
create function private.sources_for(wid uuid,person uuid) returns setof uuid language sql stable set search_path='' as $$
  with may as materialized (select private.sees_all_clients(wid,person) every
    where private.workspace_feature_for(wid,person,'listening') and private.workspace_feature_for(wid,person,'accounts'))
  select s.id from may cross join public.sources s where s.workspace_id=wid and (may.every or (
    s.time_account_id in (select p.client_id from private.client_people(wid,person) p)
    and exists(select from public.workspace_members m where m.workspace_id=wid and m.user_id=person and m.role<>'viewer')))
$$;
-- The same for the signed-in person. A query asks this once.
create function private.my_sources() returns setof uuid language sql stable security definer set search_path='' as $$
  select s from private.my_workspaces('listening') w cross join lateral private.sources_for(w,(select auth.uid())) s
$$;
-- A saved report shows the names and counts of its sources, so it opens only for who may read all of them, and for its reviewer.
-- One without sources says nothing about whose it is, so only its maker and who sees all clients open it.
create function private.reports_for(wid uuid,person uuid) returns setof uuid language sql stable set search_path='' as $$
  with mine as materialized (select s id from private.sources_for(wid,person) s)
  select r.id from public.reports r where r.workspace_id=wid and (private.sees_all_clients(wid,person)
    or (jsonb_typeof(r.snapshot->'sources')='array' and (r.snapshot->'sources'<>'[]' or r.created_by=person)
      and not exists(select from jsonb_array_elements(r.snapshot->'sources') s where s->>'id' is null or (s->>'id')::uuid not in (select id from mine)))
    or exists(select from private.report_review_assignments a where a.report_id=r.id and a.reviewer=person))
$$;
create function private.my_reports() returns setof uuid language sql stable security definer set search_path='' as $$
  select r from private.my_workspaces('reports') w cross join lateral private.reports_for(w,(select auth.uid())) r
$$;

alter policy workspace_read on public.sources using (id in (select private.my_sources()));
alter policy workspace_read on public.signals using (dismissed_at is null and source_id in (select private.my_sources()));
alter policy workspace_read on public.sync_runs using (source_id in (select private.my_sources()));
alter policy workspace_read on public.reports using (id in (select private.my_reports()));
-- A new source needs a project with a client, one that this person can open.
alter policy source_create on public.sources with check (
  eligibility='review_required' and private.can_open_listening(workspace_id)
  and private.workspace_role(workspace_id)=any(array['owner','admin','manager','analyst'])
  and provider=any(array['scrapecreators','creatorcrawl'])
  and (workspace_id,time_account_id) in (select c.workspace_id,c.client_id from private.my_clients() c));

-- A new feeling decides about the complaint, so a wrong click can be put right. A new status alone does not.
create function private.alert_after_review(alert text,before_review text,after_review text) returns text language sql immutable set search_path='' as $$
  select case when before_review is not distinct from after_review then alert
    when after_review in ('negative','sarcasm') then coalesce(alert,'complaint')
    when after_review not in ('positive','neutral','inquiry','noise') then alert end
$$;
-- These functions do not ask the row rules, so each asks for the source itself.
do $$ declare fn regprocedure; begin
  -- The numbers of the overviews open the Signals list, which leaves out posts of competitors. The charts beside them count the same posts.
  foreach fn in array array['public.listening_breakdown(uuid)','public.listening_activity(uuid)','public.listening_activity_range(uuid,date,date)','public.dashboard_listening_activity(uuid,date,date)']::regprocedure[] loop
    perform pg_temp.patch(fn,'from public.signals s',$q$from public.signals s join public.sources src on src.id=s.source_id and src.listening_purpose<>'competitor'$q$); end loop;
  perform pg_temp.patch('public.personal_dashboard_totals(uuid,boolean,boolean)','from public.signals where workspace_id=wid',
    $q$from public.signals s join public.sources src on src.id=s.source_id and src.listening_purpose<>'competitor' where s.workspace_id=wid$q$);
  perform pg_temp.patch('public.review_signal(uuid,uuid,text,text)','set review_status=review,sentiment=polarity where workspace_id=wid and id=sid;',
    $q$set review_status=review,sentiment=polarity,
    alert_type=private.alert_after_review(alert_type,sentiment,polarity)
    where workspace_id=wid and id=sid and source_id in (select private.my_sources());$q$);
  perform pg_temp.patch('public.begin_ai_category_classification(uuid,text,uuid)',$q$and source.eligibility='approved'$q$,
    $q$and source.eligibility='approved' and source.id in (select private.my_sources())$q$);
  perform pg_temp.patch('public.finish_ai_category_classification(uuid,uuid,text,uuid,text,text,text)',$q$and source.eligibility='approved'$q$,
    $q$and source.eligibility='approved' and source.id in (select private.sources_for(wid,actor_id))$q$);
  perform pg_temp.patch('public.save_signal_classifications(uuid,uuid,text,jsonb)','where s.workspace_id=wid and s.id=c.id and',
    'where s.workspace_id=wid and s.id=c.id and s.source_id in (select private.sources_for(wid,p_actor)) and');
  perform pg_temp.patch('public.read_agent_signal_topics(text,uuid)','where s.workspace_id=wid and','where s.workspace_id=wid and s.source_id in (select private.sources_for(wid,actor)) and');
  perform pg_temp.patch('private.read_agent_workspace(text,uuid,text)','dismissed_at is null),','dismissed_at is null and source_id in (select private.sources_for(wid,actor))),');
  perform pg_temp.patch('private.read_agent_workspace(text,uuid,text)',$q$dismissed_at is null and review_status='pending')$q$,
    $q$dismissed_at is null and review_status='pending' and source_id in (select private.sources_for(wid,actor)))$q$);
  perform pg_temp.patch('private.command_center_analytics_window(uuid,text,date,date)',$q$s.workspace_id=wid and
        (actor_role in ('owner','admin','md') or s.time_account_id in (select account_id from assignments)
          or (s.time_account_id is null and s.project_id in (select project_id from project_scope)))$q$,
    's.workspace_id=wid and s.id in (select private.my_sources())');
  perform pg_temp.patch('private.command_center_analytics_window(uuid,text,date,date)','select s.id,s.last_success_at from public.sources s','select s.id,s.last_success_at,s.listening_purpose from public.sources s');
  perform pg_temp.patch('private.command_center_analytics_window(uuid,text,date,date)','join source_scope src on src.id=s.source_id',$q$join source_scope src on src.id=s.source_id and src.listening_purpose<>'competitor'$q$);
  perform pg_temp.patch('private.freeze_report(uuid,text,date,date,text,uuid)','where i.workspace_id=wid and','where i.workspace_id=wid and s.id in (select private.sources_for(wid,auth.uid())) and');
  perform pg_temp.patch('private.can_review_saved_report(uuid,uuid)','and private.can_open_listening(wid))','and private.can_open_listening(wid) and rid in (select private.my_reports()))');
  perform pg_temp.patch('private.saved_report_review(uuid,uuid)','where r.id=rid and r.workspace_id=wid)','where r.id=rid and r.workspace_id=wid and r.id in (select private.my_reports()))');
  perform pg_temp.patch('public.list_agent_reports(text,uuid)','where r.workspace_id=wid order by','where r.workspace_id=wid and r.id in (select private.reports_for(wid,auth.uid())) order by');
  perform pg_temp.patch('public.get_agent_report(text,uuid,uuid)','and r.workspace_id=wid;','and r.workspace_id=wid and r.id in (select private.reports_for(wid,auth.uid()));');
  perform pg_temp.patch('public.save_agent_report(text,uuid,uuid,uuid,text,text[])','where id=snapshot_id and workspace_id=wid for update','where id=snapshot_id and workspace_id=wid and id in (select private.reports_for(wid,auth.uid())) for update');

  -- The account manager of a client gets Market Intelligence without a setting, for the clients they can open. A setting can still close it.
  perform pg_temp.patch('private.ungrouped_workspace_feature(uuid,uuid,text)',$q$when feature_name='listening' then m.role in ('admin','md')$q$,
    $q$when feature_name='listening' then m.role in ('admin','md')
            or exists(select from public.time_accounts a where a.workspace_id=wid and a.manager_id=actor and a.archived_at is null)$q$);
  -- Who has the section works in it. Their level says what they may change, as in every other section.
  perform pg_temp.patch('private.is_listening_member(uuid,uuid)',$q$(m.role in ('owner','admin') or (m.department_code='DG' and m.role in ('head','manager','lead','analyst')))$q$,
    $q$m.role not in ('md','viewer')$q$);
end $$;

-- Crisis watch, client by client. A complaint about a competitor is not one of ours.
drop function public.listening_flags(uuid);
create function public.listening_flags(wid uuid) returns table(flag text,topic_name text,records bigint,latest_id uuid,client_id uuid,client_name text)
language sql stable set search_path='' as $$
  select s.alert_type,s.topic,count(*),(array_agg(s.id order by s.observed_at desc,s.id))[1],src.time_account_id,a.name
  from public.signals s join public.sources src on src.id=s.source_id and src.listening_purpose<>'competitor'
    left join public.time_accounts a on a.workspace_id=wid and a.id=src.time_account_id
  where s.workspace_id=wid and s.alert_type is not null and s.crisis_dismissed_at is null
    and s.observed_at>=now()-interval '7 days' and s.review_status not in ('resolved','ignored')
  group by s.alert_type,s.topic,src.time_account_id,a.name
  order by (s.alert_type='possible emergency') desc,count(*) desc,s.topic,a.name
$$;
do $$ begin
  perform pg_temp.patch('private.dismiss_crisis_alert(uuid,uuid)','and s.dismissed_at is null and s.crisis_dismissed_at is null',
    $q$and s.source_id in (select x.id from public.sources x join public.sources mine on mine.id=anchor.source_id
      and mine.time_account_id is not distinct from x.time_account_id where x.workspace_id=wid and x.listening_purpose<>'competitor')
    and s.dismissed_at is null and s.crisis_dismissed_at is null$q$);
end $$;

-- 2. A search word is a source of its own kind. It may have spaces and Arabic letters, but no @. A name without it passes, so whoever approves the word refuses names of people.
alter table public.sources drop constraint sources_platform_check,drop constraint sources_check,drop constraint sources_tiktok_provider,
  add constraint sources_tiktok_provider check(platform not in ('tiktok','tiktok_search') or provider in ('creatorcrawl','fixture')),
  add constraint sources_platform_check check(platform in ('facebook_page','facebook_group','instagram','tiktok','tiktok_search')),
  add constraint sources_check check(case platform when 'facebook_group' then reference ~ '^[0-9]{3,40}$'
    when 'tiktok_search' then reference=btrim(reference) and reference ~ '^[^@[:cntrl:]]{2,80}$' else reference ~ '^[a-zA-Z0-9._]{1,80}$' end);

alter table public.time_accounts add column market text not null default '' check(length(market)<=1000);
-- Two clients can read the same post in two ways, so each client keeps its own answer of the AI.
alter table private.signal_classifications add column client_id uuid,
  add foreign key(workspace_id,client_id) references public.time_accounts(workspace_id,id) on delete cascade,
  drop constraint signal_classifications_pkey,
  add constraint signal_classifications_once unique nulls not distinct(workspace_id,platform,evidence_kind,external_id,client_id);
create index signal_classifications_client on private.signal_classifications(workspace_id,client_id) where client_id is not null;

-- One place adds the credits of a request to the month, however it ends. A price the provider did not tell counts as 1.
create function private.count_credits() returns trigger language plpgsql security definer set search_path='' as $$
declare month timestamptz:=date_trunc('month',now(),'UTC'); claims text:=current_setting('request.jwt.claims',true); person text:=current_setting('request.jwt.claim.sub',true);
begin
  -- The next request of a person can end one that was lost. The portal counts then, not that person, so what they may change does not matter.
  perform set_config('request.jwt.claims','',true),set_config('request.jwt.claim.sub','',true);
  update public.workspaces w set quota_period_start=month,credits_used_current_period=least(2147483647,
    coalesce(new.credits,1)::bigint+case when w.quota_period_start=month then w.credits_used_current_period else 0 end) where w.id=new.workspace_id;
  update public.time_accounts a set quota_period_start=month,credits_used_current_period=least(2147483647,
    coalesce(new.credits,1)::bigint+case when a.quota_period_start=month then a.credits_used_current_period else 0 end) where a.workspace_id=new.workspace_id and a.id=new.time_account_id;
  perform set_config('request.jwt.claims',coalesce(claims,''),true),set_config('request.jwt.claim.sub',coalesce(person,''),true);
  return null;
end $$;
-- Its name comes before "queue_priority_comments", which looks at the month.
create trigger count_credits after update of state on public.sync_runs for each row
  when (old.state='running' and new.state<>'running') execute function private.count_credits();

-- Once for each post and client. Only the client's own pages, and searches for its name: what strangers write elsewhere is often about someone else.
-- A post that is older than a week, or that another source of the same client brought before, alerts nobody. Nor does a client that ended.
alter table public.signals add column alerted_at timestamptz;
create index signals_open_alerts on public.signals(source_id) where alert_type is not null and review_status='pending';
create function private.alert_complaints(wid uuid) returns void language plpgsql set search_path='' as $$
begin
  with fresh as (
    update public.signals s set alerted_at=now() from public.sources src join public.time_accounts a on a.workspace_id=wid and a.id=src.time_account_id and a.archived_at is null
    where src.workspace_id=wid and src.listening_purpose='owned' and s.source_id=src.id
      and s.alert_type is not null and s.review_status='pending' and s.alerted_at is null and s.dismissed_at is null and s.crisis_dismissed_at is null
      and coalesce(s.published_at,s.observed_at)>now()-interval '7 days'
      and not exists(select from public.sources o join public.signals p on p.source_id=o.id and p.evidence_kind=s.evidence_kind and p.external_id=s.external_id
        where o.workspace_id=wid and o.time_account_id=src.time_account_id and p.alerted_at is not null)
    returning src.time_account_id client_id,s.alert_type
  )
  insert into private.portal_notification_events(workspace_id,area,action,resource_id,detail_code)
    select distinct wid,'client','updated',client_id,case alert_type when 'complaint' then 'complaint' else 'emergency' end from fresh;
exception when others then
  -- The posts are paid for. An alert that fails must not lose them, and the next collection tries it again.
  raise warning 'Complaint alert failed: %',sqlerrm;
end $$;

do $$ declare fn regprocedure:='public.finish_collection(uuid,text,integer,jsonb)'; begin
  perform pg_temp.patch(fn,$q$when src.platform in ('facebook_page','facebook_group') then 'facebook' else$q$,
    $q$when src.platform in ('facebook_page','facebook_group') then 'facebook' when src.platform='tiktok_search' then 'tiktok' else$q$);
  perform pg_temp.patch(fn,'as cached(workspace_id,platform,','as cached(client_id,workspace_id,platform,');
  perform pg_temp.patch(fn,'select run.workspace_id,network,kind,','select run.time_account_id,run.workspace_id,network,kind,');
  perform pg_temp.patch(fn,'on conflict (workspace_id,platform,evidence_kind,external_id)','on conflict (workspace_id,platform,evidence_kind,external_id,client_id)');
  perform pg_temp.patch(fn,'and c.evidence_kind=kind and c.external_id=r.external_id','and c.evidence_kind=kind and c.external_id=r.external_id and c.client_id is not distinct from run.time_account_id');
  perform pg_temp.patch(fn,'and c.evidence_kind=kind and c.external_id=s.external_id','and c.evidence_kind=kind and c.external_id=s.external_id and c.client_id is not distinct from run.time_account_id');
  -- A link can name the writer. So a comment takes the link of its post, and a video found by a word gets a link from its number.
  -- So does a post of a group, unless its link shows nothing but the group and the post. Without a number it has no link.
  perform pg_temp.patch(fn,'r.search_text,r.url,',$q$r.search_text,case when run.parent_signal_id is not null then (select p.url from public.signals p where p.id=run.parent_signal_id)
        when src.platform='tiktok_search' then 'https://www.tiktok.com/@_/video/'||r.external_id
        when src.platform='facebook_group' and r.url !~ '^https://www\.facebook\.com/groups/[^/]+/(posts|permalink)/[0-9]+/?$'
          then 'https://www.facebook.com/groups/'||src.reference||'/posts/'||substring(r.external_id from '^[0-9]+$')
        else r.url end,$q$);
  perform pg_temp.patch(fn,$q$  if charged is not null and saved>0 then
    update public.workspaces w set quota_period_start=period_start,
      credits_used_current_period=least(2147483647,charged::bigint+
        case when w.quota_period_start=period_start then w.credits_used_current_period else 0 end)::integer
      where w.id=run.workspace_id;
    update public.time_accounts a set quota_period_start=period_start,
      credits_used_current_period=least(2147483647,charged::bigint+
        case when a.quota_period_start=period_start then a.credits_used_current_period else 0 end)::integer
      where a.workspace_id=run.workspace_id and a.id=run.time_account_id;
  end if;$q$,'');
  perform pg_temp.patch(fn,'  return saved;','  if result in (''complete'',''partial'') then perform private.alert_complaints(run.workspace_id); end if;
  return saved;');
  perform pg_temp.patch('public.save_signal_classifications(uuid,uuid,text,jsonb)','  return saved;','  if saved>0 then perform private.alert_complaints(wid); end if;
  return saved;');
  fn:='public.read_collection_classifications(uuid,text[])';
  perform pg_temp.patch(fn,$q$when s.platform in ('facebook_page','facebook_group') then 'facebook' else$q$,
    $q$when s.platform in ('facebook_page','facebook_group') then 'facebook' when s.platform='tiktok_search' then 'tiktok' else$q$);
  perform pg_temp.patch(fn,'c.external_id=any(external_ids)','c.external_id=any(external_ids) and c.client_id is not distinct from r.time_account_id');
  perform pg_temp.patch('private.agent_workspace_operation(text,uuid,text,jsonb)',$q$'facebook_group','tiktok')$q$,$q$'facebook_group','tiktok','tiktok_search')
      or not exists(select from public.projects p where p.workspace_id=wid and p.id=pid and p.client_id is not null)$q$);
  -- An assistant that names no provider gets the one of the website, and its reviews decide about a complaint like those of a person.
  perform pg_temp.patch('private.agent_workspace_operation(text,uuid,text,jsonb)',$q$      coalesce(payload->>'provider','scrapecreators'),$q$,$q$      coalesce(payload->>'provider','creatorcrawl'),$q$);
  perform pg_temp.patch('private.agent_workspace_operation(text,uuid,text,jsonb)',$q$      sentiment=coalesce(payload->>'sentiment',s.sentiment)$q$,$q$      sentiment=coalesce(payload->>'sentiment',s.sentiment),
      alert_type=private.alert_after_review(s.alert_type,s.sentiment,coalesce(payload->>'sentiment',s.sentiment))$q$);
end $$;

-- The market description that goes along when AI reads the posts of a run.
create function public.worker_market(rid uuid) returns text language sql stable security definer set search_path='' as $$
  select a.market from public.sync_runs r join public.time_accounts a on a.workspace_id=r.workspace_id and a.id=r.time_account_id where r.id=rid
$$;
-- Posts that AI missed, for one client at a time: the client of the newest one. Not of a client that ended.
drop function public.pending_signal_classification(uuid);
create function public.pending_signal_classification(wid uuid) returns table(id uuid,content text,revision text,market text)
language plpgsql security definer set search_path='' as $$
begin
  if not private.can_open_listening(wid) or not private.can_edit_workspace_feature(wid,'listening') then raise insufficient_privilege; end if;
  if not private.consume_budget((select auth.uid()),wid,'credential') then raise sqlstate 'PT429'; end if;
  return query with waiting as (
    select s.id,s.content,s.observed_at,src.time_account_id client,coalesce(a.market,'') market from public.signals s join public.sources src on src.id=s.source_id
      left join public.time_accounts a on a.workspace_id=wid and a.id=src.time_account_id
    where s.workspace_id=wid and s.review_status='pending' and s.dismissed_at is null and a.archived_at is null and src.id in (select private.my_sources())
      and s.sentiment='unclassified' and (s.classification_method is null or s.classification_method='keyword')
  ) select w.id,w.content,md5(w.content),w.market from waiting w
    where w.client is not distinct from (select n.client from waiting n order by n.observed_at desc,n.id limit 1)
    order by w.observed_at desc,w.id limit 12;
end $$;

-- 3. Credits. The daily credits are the one limit now, so the fixed 20 requests a day are gone.
alter table private.collection_credit_limits drop constraint collection_credit_limits_daily_credits_check,
  add constraint collection_credit_limits_daily_credits_check check(daily_credits between 0 and 1000);
do $$ declare fn regprocedure:='private.daily_collection_runs(uuid)'; begin
  perform pg_temp.patch(fn,'case when r.rows_saved>0 then coalesce(r.credits,0) else 0 end',
    $q$case when r.finished_at is null and r.started_at>=now()-interval '3 minutes' then 0 else coalesce(r.credits,1) end$q$);
  perform pg_temp.patch('private.has_collection_budget(uuid,text,boolean)','u.attempts<20 and ','');
  fn:='public.collection_daily_usage(uuid)';
  perform pg_temp.patch(fn,'w.reserved,20,','w.reserved,(sum(u.daily_credits) over())::int,');
  perform pg_temp.patch(fn,'<u.daily_credits and w.started+w.reserved<20,','<u.daily_credits,');
  -- A client that is paused or ended has no budget. Its schedules stay and go on when it is active again.
  perform pg_temp.patch('private.has_monthly_collection_budget(uuid,uuid,boolean)','(a.id is not null and','(a.id is not null and a.archived_at is null and not a.paused and');
end $$;

-- 4. Businesses. A request without a source is a business search at ScrapeCreators: only who asked, when, and what it cost.
alter table public.sync_runs alter column source_id drop not null,alter column project_id drop not null,
  add constraint sync_runs_search check(case when source_id is null then project_id is null and parent_signal_id is null and not scheduled else project_id is not null end);
alter policy workspace_read on public.sync_runs using (source_id in (select private.my_sources())
  or (source_id is null and workspace_id in (select w from private.my_workspaces('listening') w where private.can_manage_time_accounts(w))));
do $$ declare fn regprocedure:='private.daily_collection_runs(uuid)'; begin
  perform pg_temp.patch(fn,'select s.provider,',$q$select coalesce(s.provider,'scrapecreators'),$q$);
  perform pg_temp.patch(fn,'join public.sources s','left join public.sources s');
  -- A search that runs must not hold up the sources.
  perform pg_temp.patch('private.claim_budgeted_collection(uuid,text,boolean,boolean,uuid)',$q$where workspace_id=wid and state='running') then return$q$,
    $q$where workspace_id=wid and state='running' and source_id is not null) then return$q$);
end $$;
-- Who may look for them: someone who changes Market Intelligence and may add leads.
create function private.finds_businesses(wid uuid) returns boolean language sql stable set search_path='' as $$
  select coalesce(private.can_edit_workspace_feature(wid,'listening') and v->'permissions' ?& array['create','contacts'] and v->>'scope'<>'none',false)
  from (select private.crm_context(wid) v) x
$$;
-- Holds one credit before the provider is called. Two people who search at once wait for each other here, so the second one sees the credit of the first.
create function private.begin_business_search(wid uuid) returns uuid language plpgsql security definer set search_path='' as $$
declare rid uuid;
begin
  if not private.finds_businesses(wid) then raise insufficient_privilege; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,17));
  if not exists(select from private.workspace_provider_credentials join private.collection_credit_limits using(workspace_id,provider)
    where workspace_id=wid and provider='scrapecreators' and daily_credits>0) then raise object_not_in_prerequisite_state using message='Save a key and a daily limit first'; end if;
  if exists(select from private.collection_leases where workspace_id=wid and provider='scrapecreators' and retry_after_at>now()) then raise sqlstate 'P1005'; end if;
  update public.sync_runs set state='failed',finished_at=now() where workspace_id=wid and source_id is null and state='running' and started_at<now()-interval '3 minutes';
  if not private.has_monthly_collection_budget(wid,null,true) then raise sqlstate 'P1004'; end if;
  if not private.has_collection_budget(wid,'scrapecreators',true) then raise sqlstate 'P1001'; end if;
  insert into public.sync_runs(workspace_id,requested_by,state,started_at) values(wid,auth.uid(),'running',now()) returning id into rid;
  return rid;
end $$;
create function public.begin_business_search(wid uuid) returns uuid language sql set search_path='' as $$ select private.begin_business_search(wid) $$;
create function public.finish_business_search(rid uuid,result text,charged integer) returns void language sql security definer set search_path='' as $$
  update public.sync_runs set state=result,credits=charged,finished_at=now() where id=rid and source_id is null and state='running'
$$;

-- The lead of a page, only for who may open it. Everyone else hears that there is one.
create function private.found_lead(wid uuid,lead uuid) returns uuid language sql stable set search_path='' as $$
  select l.id from public.crm_lead_records l where l.workspace_id=wid and l.id=lead and private.crm_project(wid,auth.uid(),l.id,'search') is not null
$$;
-- Which of the pages found are leads already: page number to lead, or to nothing.
create function private.known_businesses(wid uuid,pages text[]) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not private.finds_businesses(wid) then raise insufficient_privilege; end if;
  return (select coalesce(jsonb_object_agg(r.ref,private.found_lead(wid,r.lead_id)),'{}') from private.crm_receipts r
    where r.workspace_id=wid and r.source='ad library' and r.account='facebook' and r.record_type='lead' and r.ref=any(pages[1:200]));
end $$;
create function public.known_businesses(wid uuid,pages text[]) returns jsonb language sql stable set search_path='' as $$ select private.known_businesses(wid,pages) $$;
-- The page number is what makes a business the same one. Names and addresses of pages change.
create function private.add_found_business(wid uuid,page text,business text,word text) returns jsonb language plpgsql security definer set search_path='' as $$
declare made uuid; rules jsonb:=private.crm_rules(wid);
begin
  if not private.finds_businesses(wid) then raise insufficient_privilege; end if;
  if (page ~ '^[0-9]{5,32}$' and length(btrim(business)) between 1 and 150 and length(btrim(word)) between 1 and 200) is not true
    then raise check_violation using message='Check the business'; end if;
  if not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429'; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,42));
  select lead_id into made from private.crm_receipts where workspace_id=wid and source='ad library' and account='facebook' and ref=page and record_type='lead';
  if found then return jsonb_build_object('already',true,'lead',private.found_lead(wid,made)); end if;
  -- It has no client and no campaign, so it stays the agency's own lead. Assignment works as for a lead that a person adds.
  -- Where a manager selects the pipeline, the first one is taken, because the page of the results has no field for it.
  made:=(private.crm_routed_command(wid,gen_random_uuid(),jsonb_build_object('kind','create','name',btrim(business),'interest',btrim(word),'source','Ad Library',
    'pipeline',case rules->>'selection' when 'manual' then rules#>>'{pipelines,0,id}' end))->>'id')::uuid;
  update private.crm_lead_sources set page='https://www.facebook.com/'||add_found_business.page where workspace_id=wid and lead_id=made;
  insert into private.crm_receipts(workspace_id,source,account,ref,record_type,lead_id) values(wid,'ad library','facebook',page,'lead',made);
  return jsonb_build_object('already',false,'lead',private.found_lead(wid,made));
end $$;
create function public.add_found_business(wid uuid,page text,business text,word text) returns jsonb
language sql set search_path='' as $$ select private.add_found_business(wid,page,business,word) $$;

-- 5. Who hears about a complaint: everyone who works for the client. For an internal client only its account manager, because everybody is assigned to it.
-- A client without people falls back to the Owners and Admins, and a workspace without those to the Super Admins.
create function private.complaint_people(wid uuid,client uuid) returns setof uuid language sql stable set search_path='' as $$
  with team as materialized (
    select m.user_id from private.client_people(wid) p join public.time_accounts a on a.workspace_id=wid and a.id=p.client_id
      join public.workspace_members m on m.workspace_id=wid and m.user_id=p.user_id and m.role<>'viewer'
    where p.client_id=client and (a.account_group<>'int' or a.manager_id=m.user_id)
      and private.account_is_approved(m.user_id) and private.workspace_feature_for(wid,m.user_id,'accounts')
  ), boss as materialized (
    select m.user_id from public.workspace_members m where m.workspace_id=wid and m.role in ('owner','admin') and private.account_is_approved(m.user_id)
  )
  select user_id from team union select user_id from boss where not exists(select from team)
  union select a.user_id from private.platform_administrators a where not exists(select from team) and not exists(select from boss)
$$;
-- What a day brought for each client this person can read. A post that two sources found counts once.
create function private.market_summary(wid uuid,person uuid,day date) returns jsonb language sql stable set search_path='' as $$
  select jsonb_agg(to_jsonb(c) order by c.posts desc,c.client) from (
    select coalesce(a.name,'No client') client,count(distinct s.external_id) filter(where src.listening_purpose<>'competitor') posts,
      count(distinct s.external_id) filter(where src.listening_purpose<>'competitor' and s.alert_type is not null) complaints,
      count(distinct s.external_id) filter(where src.listening_purpose<>'competitor' and s.sentiment='inquiry') questions,
      count(distinct s.external_id) filter(where src.listening_purpose<>'competitor' and s.segment='purchase intent') buyers,
      count(distinct s.external_id) filter(where src.listening_purpose='competitor') competitors
    from public.sources src join public.signals s on s.workspace_id=wid and s.source_id=src.id
      left join public.time_accounts a on a.workspace_id=wid and a.id=src.time_account_id
    where src.id in (select private.sources_for(wid,person)) and s.dismissed_at is null
      and s.observed_at>=day::timestamp at time zone 'Africa/Cairo' and s.observed_at<(day+1)::timestamp at time zone 'Africa/Cairo'
    group by a.id,a.name) c
$$;
drop index private.inbox_scheduled_reminder;
create unique index inbox_scheduled_reminder on private.portal_notification_events(workspace_id,resource_id,subject_id,detail_code,event_day)
  where detail_code in ('due','overdue','shortfall','summary');
do $$ declare fn regprocedure:='private.portal_notification_visible(private.portal_notification_events,uuid,text,boolean,boolean)'; words text[]; begin
  -- Two days, as for the tasks above it. So a morning without the job loses nothing.
  perform pg_temp.patch('private.inbox_reminders()',$q$  perform private.notify_integration(c.workspace_id,'social_expiring'$q$,$q$  insert into private.portal_notification_events(workspace_id,area,action,subject_id,resource_id,detail_code,event_day)
    select m.workspace_id,'signal','updated',m.user_id,m.user_id,'summary',today-n from public.workspace_members m cross join generate_series(1,2) n
    where private.market_summary(m.workspace_id,m.user_id,today-n) is not null
    on conflict do nothing;

  perform private.notify_integration(c.workspace_id,'social_expiring'$q$);
  perform pg_temp.patch('private.capture_notification_recipients()',$q$  if new.area='crm' then$q$,$q$  if new.area='client' and new.detail_code in ('complaint','emergency') then
    insert into private.portal_notification_recipients(event_id,user_id)
      select new.id,p from private.complaint_people(new.workspace_id,new.resource_id) p on conflict do nothing;
    return null;
  end if;
  if new.area='crm' or new.detail_code='summary' then$q$);
  -- The name of a source or a report says for whom the agency listens. Sources and stopped collections are the work of Owners and Admins, a report is for who can open it.
  -- Asked when a notice is read and again when it is sent, so who lost the client or became a viewer reads it no more.
  perform pg_temp.patch(fn,$q$if event.area='collection' then
    return (event.subject_id=viewer or role_name in ('owner','admin','md','head','manager','analyst')) is true;$q$,$q$if event.area='report' and event.action<>'removed' then return event.resource_id in (select private.reports_for(event.workspace_id,viewer)); end if;
  if event.area in ('collection','source') then
    return (event.subject_id=viewer or role_name in ('owner','admin')) is true;$q$);
  perform pg_temp.patch(fn,'p where p.client_id=event.resource_id',$q$p where p.client_id=event.resource_id and role_name<>'viewer'$q$);
  fn:='private.notification_delivery_allowed(bigint,uuid)';
  perform pg_temp.patch(fn,$q$if event.area='collection' then return event.subject_id=actor or role_name in ('owner','admin','md','head','manager','analyst');$q$,
    $q$if event.area='report' and event.action<>'removed' then return event.resource_id in (select private.reports_for(event.workspace_id,actor)); end if;
  if event.area in ('collection','source') then return (event.subject_id=actor or role_name in ('owner','admin')) is true;$q$);
  perform pg_temp.patch(fn,'p where p.client_id=event.resource_id',$q$p where p.client_id=event.resource_id and role_name<>'viewer'$q$);
  perform pg_temp.patch('private.portal_notification_feed(text,bigint,text,text,timestamptz,timestamptz)',$q$      'topics',e.topic_labels,$q$,$q$      'topics',e.topic_labels,
      'clientId',case when e.area='client' and e.action<>'removed' then e.resource_id end,
      'summary',case when e.detail_code='summary' then private.market_summary(e.workspace_id,viewer,e.event_day) end,$q$);
  foreach words slice 1 in array array[['Signal review','Market summary'],['Collection run','Collecting stopped'],['Client','Clients and complaints']] loop
    perform pg_temp.patch('private.portal_notification_topic_catalog()',quote_literal(words[1]),quote_literal(words[2])); end loop;
end $$;
-- The daily summary takes the place of a notice for each changed review and each finished collection. Only a collection that stopped for good still tells the Owners and Admins.
-- One post whose comments cannot be read says nothing about its page. If the key or the credits are the reason, the next run of the page itself stops.
do $$ begin
  perform pg_temp.patch('private.stop_failed_schedule()','if new.state in (','if new.parent_signal_id is null and new.state in (');
end $$;
drop trigger notify_workspace_signal_review on public.signals;
drop trigger notify_workspace_collection on public.sync_runs;
create trigger notify_workspace_collection after insert or update of finished_at on public.sync_runs for each row
  when (new.source_id is not null and new.parent_signal_id is null and new.state in ('credits_exhausted','restricted','unavailable')) execute function private.capture_portal_notification('collection');

-- Client health and the client page. Only complaints that were announced count, so old posts of a new source make no client look bad.
do $$ declare fn regprocedure:='private.client_health(uuid,uuid)'; begin
  perform pg_temp.patch('private.client_limits(uuid)','"quietDays":14}','"quietDays":14,"complaintDays":2}');
  perform pg_temp.patch(fn,$q$received_at>now()-interval '60 days') leads$q$,$q$received_at>now()-interval '60 days') leads
    cross join lateral (
      select min(s.alerted_at) filter(where s.alert_type='possible emergency') emergency,min(s.alerted_at) filter(where s.alert_type='complaint') complaint
      from public.sources src join public.signals s on s.source_id=src.id and s.alert_type is not null and s.review_status='pending'
        and s.alerted_at is not null and s.dismissed_at is null and s.crisis_dismissed_at is null
      where src.workspace_id=wid and src.time_account_id=a.id and src.listening_purpose<>'competitor') posts$q$);
  perform pg_temp.patch(fn,'to_jsonb(array_remove(array[',$q$to_jsonb(array_remove(array[
    case when posts.emergency is not null then jsonb_build_object('rule','emergency','at',posts.emergency) end,$q$);
  perform pg_temp.patch(fn,'    case when work.due<day and',$q$    case when posts.complaint<now()-(lim->>'complaintDays')::int*interval '1 day' then jsonb_build_object('rule','waiting','at',posts.complaint) end,
    case when posts.complaint>=now()-(lim->>'complaintDays')::int*interval '1 day' then jsonb_build_object('rule','complaint','at',posts.complaint) end,
    case when work.due<day and$q$);
  fn:='private.save_client_limits(uuid,jsonb)';
  perform pg_temp.patch(fn,$q$'leadsMin','quietDays']$q$,$q$'leadsMin','quietDays','complaintDays']$q$);
  perform pg_temp.patch(fn,$q$and (limits->>'quietDays')::int between 1 and 365$q$,$q$and (limits->>'quietDays')::int between 1 and 365
    and coalesce((limits->>'complaintDays')::int,2) between 0 and 90$q$);
  fn:='private.save_client(uuid,uuid,integer,jsonb)';
  perform pg_temp.patch(fn,$q$'contractEnd','notes','contacts'$q$,$q$'contractEnd','notes','market','contacts'$q$);
  perform pg_temp.patch(fn,$q$then coalesce(btrim(change->>'notes'),'') else a.notes end$q$,$q$then coalesce(btrim(change->>'notes'),'') else a.notes end,
    market=case when change ? 'market' then coalesce(btrim(change->>'market'),'') else a.market end$q$);
  -- The market description belongs to Market Intelligence, so nobody reads or changes it without the section.
  perform pg_temp.patch(fn,$q$or (not every and change ?| array['name','group','manager','teams','fee'])$q$,$q$or (not every and change ?| array['name','group','manager','teams','fee'])
    or (change ? 'market' and not private.can_use_workspace_feature(wid,'listening'))$q$);
  perform pg_temp.patch('private.client_record(uuid,uuid)',$q$'notes',a.notes,$q$,
    $q$'notes',a.notes,'market',case when private.can_use_workspace_feature(wid,'listening') then a.market end,$q$);
  -- Nothing instead of zeros for someone without Market Intelligence.
  perform pg_temp.patch('public.client_page(uuid,uuid)',$q$    'google',exists($q$,$q$    'feedback',case when private.can_use_workspace_feature(wid,'listening') then (
      select jsonb_build_object('posts',count(*) filter(where s.observed_at>=now()-interval '30 days'),
        'questions',count(*) filter(where s.observed_at>=now()-interval '30 days' and s.sentiment='inquiry'),
        'buyers',count(*) filter(where s.observed_at>=now()-interval '30 days' and s.segment='purchase intent'),
        'waiting',count(*) filter(where s.alert_type is not null and s.review_status='pending' and s.alerted_at is not null and s.crisis_dismissed_at is null))
      from public.sources src join public.signals s on s.source_id=src.id
      where src.workspace_id=wid and src.time_account_id=client and src.listening_purpose<>'competitor') end,
    'google',exists($q$);
end $$;
-- A post says that it has a task already.
create index tasks_signal on public.tasks(workspace_id,signal_id) where signal_id is not null;
-- The link of the post behind each task. More people read a task than may read its post, so only its assignee, who has to answer, and who may read the post get it.
-- A Viewer answers nobody, also not on a task they still have from before.
create function private.task_links(wid uuid,ids uuid[]) returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_object_agg(t.id,s.url),'{}') from public.tasks t join public.signals s on s.workspace_id=wid and s.id=t.signal_id
  where t.workspace_id=wid and t.id=any(ids[1:200]) and s.url is not null and private.can_use_workspace_feature(wid,'tasks')
    and (t.assignee=(select auth.uid()) and private.workspace_role(wid)<>'viewer' or s.source_id in (select private.my_sources()))
$$;
create function public.task_links(wid uuid,ids uuid[]) returns jsonb language sql stable set search_path='' as $$ select private.task_links(wid,ids) $$;

-- No writer name is stored anywhere, also not of the comments on the agency's own pages in Company Portfolio.
update public.meta_portfolios set
  facebook_comments=(select coalesce(jsonb_agg(c||'{"author":null}' order by n),'[]') from jsonb_array_elements(facebook_comments) with ordinality x(c,n)),
  instagram_comments=(select coalesce(jsonb_agg(c||'{"author":null}' order by n),'[]') from jsonb_array_elements(instagram_comments) with ordinality x(c,n));
do $$ declare fn regprocedure:='public.finish_meta_portfolio_refresh(uuid,uuid,text,bigint,bigint,bigint,jsonb,jsonb)'; side text; begin
  foreach side in array array['fb','ig'] loop
    perform pg_temp.patch(fn,'coalesce('||side||'_comments,',format($q$coalesce(case when %1$s_comments is not null then
      (select coalesce(jsonb_agg(c||'{"author":null}' order by n),'[]') from jsonb_array_elements(%1$s_comments) with ordinality x(c,n)) end,$q$,side));
  end loop;
end $$;

-- Functions start open to everybody in Postgres, so each new one is closed first.
do $$ declare fn regprocedure; begin
  for fn in select oid from pg_proc where (pronamespace='private'::regnamespace and proname in ('alert_after_review','set_source_client','move_project_sources','sees_all_clients','sources_for','my_sources','reports_for','my_reports',
      'count_credits','alert_complaints','finds_businesses','begin_business_search','found_lead','known_businesses','add_found_business','complaint_people','market_summary','task_links'))
    or (pronamespace='public'::regnamespace and proname in ('listening_flags','worker_market','pending_signal_classification','begin_business_search','finish_business_search','known_businesses','add_found_business','task_links')) loop
    execute format('revoke all on function %s from public,anon,authenticated,service_role',fn);
  end loop;
end $$;
grant execute on function private.my_sources(),private.my_reports(),private.begin_business_search(uuid),private.known_businesses(uuid,text[]),private.add_found_business(uuid,text,text,text),private.task_links(uuid,uuid[]),
  public.listening_flags(uuid),public.pending_signal_classification(uuid),public.begin_business_search(uuid),public.known_businesses(uuid,text[]),public.add_found_business(uuid,text,text,text),public.task_links(uuid,uuid[]) to authenticated;
grant execute on function public.worker_market(uuid),public.finish_business_search(uuid,text,integer) to service_role;
drop function pg_temp.patch(regprocedure,text,text);
notify pgrst,'reload schema';
