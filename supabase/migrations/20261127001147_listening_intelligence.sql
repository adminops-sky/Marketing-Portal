alter table public.sources
  drop constraint sources_platform_check,
  add constraint sources_platform_check check (platform in ('facebook_page','facebook_group','instagram','tiktok')),
  add constraint sources_tiktok_provider check (platform <> 'tiktok' or provider in ('creatorcrawl','fixture')),
  add column listening_purpose text not null default 'community' check (listening_purpose in ('community','owned','competitor')),
  add column brand_name text not null default '' check (length(brand_name)<=100),
  add constraint sources_brand_required check (listening_purpose='community' or length(trim(brand_name))>0);
grant insert (listening_purpose,brand_name) on public.sources to authenticated;

alter table public.signals
  drop constraint signals_url_check,
  add constraint signals_url_check check (url ~ '^https://(www[.]|m[.])?(instagram[.]com|facebook[.]com|tiktok[.]com)/'),
  add column evidence_kind text not null default 'post' check (evidence_kind in ('post','comment')),
  add column parent_signal_id uuid,
  add column segment text,
  add column topic text,
  add column alert_type text check (alert_type in ('complaint','possible emergency')),
  add column classification_method text,
  add column metrics_observed_at timestamptz,
  add column shares bigint check (shares >= 0),
  add column views bigint check (views >= 0),
  add unique(source_id,id),
  add foreign key(source_id,parent_signal_id) references public.signals(source_id,id),
  add check ((evidence_kind='comment')=(parent_signal_id is not null));
create index signals_parent on public.signals(source_id,parent_signal_id) where parent_signal_id is not null;
create index signals_project_observed on public.signals(workspace_id,project_id,observed_at desc);
-- Provider post IDs and comment IDs have separate namespaces.
alter table public.signals drop constraint signals_source_id_external_id_key,
  add unique(source_id,evidence_kind,external_id);

create or replace function public.finish_collection(rid uuid, result text, charged integer, evidence jsonb)
returns integer language plpgsql security definer set search_path='' as $$
declare run record; saved integer := 0; kind text;
begin
  select * into run from public.sync_runs where id=rid and state='running' for update;
  if not found then raise no_data_found; end if;
  if result not in ('complete','partial','restricted','unavailable','credits_exhausted','failed') then raise check_violation; end if;
  if not exists (select 1 from public.sources where id=run.source_id and eligibility='approved') then result := 'failed'; end if;
  if not exists (select 1 from public.workspace_members
    where workspace_id=run.workspace_id and user_id=run.requested_by and role in ('owner','admin')) then result := 'failed'; end if;
  if result in ('complete','partial') then
    if jsonb_array_length(evidence)>100 then raise check_violation; end if;
    kind := case when run.parent_signal_id is null then 'post' else 'comment' end;
    insert into public.signals(workspace_id,project_id,source_id,external_id,content,search_text,url,published_at,reactions,comment_count,
      shares,views,evidence_kind,parent_signal_id,sentiment,segment,topic,alert_type,classification_method)
    select run.workspace_id,run.project_id,run.source_id,r.external_id,r.content,r.search_text,r.url,r.published_at,r.reactions,r.comment_count,
      r.shares,r.views,kind,run.parent_signal_id,coalesce(r.sentiment,'unclassified'),r.segment,r.topic,r.alert_type,r.classification_method
    from jsonb_to_recordset(evidence) as r(external_id text,content text,search_text text,url text,published_at timestamptz,
      reactions bigint,comment_count bigint,shares bigint,views bigint,sentiment text,segment text,topic text,alert_type text,classification_method text)
    on conflict(source_id,evidence_kind,external_id) do nothing;
    get diagnostics saved=row_count;
    if kind='post' then
      update public.signals s set reactions=e.reactions,comment_count=e.comment_count,shares=e.shares,views=e.views,metrics_observed_at=now()
      from jsonb_to_recordset(evidence) as e(external_id text,reactions bigint,comment_count bigint,shares bigint,views bigint)
      where s.source_id=run.source_id and s.evidence_kind='post' and s.external_id=e.external_id;
    end if;
    update public.sources set last_success_at=now() where id=run.source_id;
  end if;
  update public.sync_runs set state=result,credits=charged,rows_saved=saved,finished_at=now() where id=rid;
  return saved;
end $$;

-- A mention is one exact brand phrase per retained Facebook post/comment in the project.
-- Keep Arabic letters on C-locale test databases as well as ICU-enabled deployments.
create function private.mention_phrase(value text) returns text immutable language sql set search_path='' as $$
  select trim(regexp_replace(translate(lower(value),'أإآٱىًٌٍَُِّْـ','ااااي'),'[^a-z0-9ء-ي٠-٩]+',' ','g'))
$$;
revoke execute on function private.mention_phrase(text) from public,anon;
grant execute on function private.mention_phrase(text) to authenticated;

create function public.facebook_voice(wid uuid,pid uuid,days integer) returns jsonb
language sql stable security invoker set search_path='' as $$
  with source_set as (
    select id,name,brand_name,provider from public.sources where workspace_id=wid and project_id=pid
      and platform in ('facebook_page','facebook_group')
  ), labels as (
    select brand_name as brand from source_set
    union all select brand from public.projects where workspace_id=wid and id=pid and private.can_open_listening(wid)
  ), brands as (
    select min(brand) as brand,private.mention_phrase(brand) as phrase from labels
    where private.mention_phrase(brand)<>'' group by private.mention_phrase(brand)
  ), corpus as (
    select distinct on (s.evidence_kind,s.external_id) s.id,' '||private.mention_phrase(s.search_text)||' ' as words
    from public.signals s join source_set t on s.source_id=t.id
    where s.workspace_id=wid and s.project_id=pid and days in (7,30,90)
      and s.observed_at >= now()-make_interval(days => days) and s.observed_at <= now()
    order by s.evidence_kind,s.external_id,s.observed_at desc,s.id
  ), mentions as (
    select c.id,b.brand from corpus c join brands b on strpos(c.words,' '||b.phrase||' ')>0
  ), totals as (
    select b.brand,count(m.id) as mentions from brands b left join mentions m using(brand) group by b.brand
  )
  select jsonb_build_object('sources',coalesce((select jsonb_agg(name order by name) from source_set),'[]'),
    'evidence',(select count(*) from corpus),'denominator',(select count(*) from mentions),
    'brands',coalesce((select jsonb_agg(to_jsonb(t) order by t.mentions desc,t.brand) from totals t),'[]'))
$$;
revoke execute on function public.facebook_voice(uuid,uuid,integer) from public,anon;
grant execute on function public.facebook_voice(uuid,uuid,integer) to authenticated;
