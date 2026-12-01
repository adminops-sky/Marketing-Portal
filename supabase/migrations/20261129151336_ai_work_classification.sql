set local lock_timeout = '5s';

alter table public.signals
  add column ai_post_category text check (ai_post_category in ('Launch','Announcement','Other post')),
  add column ai_category_provider text check (ai_category_provider in ('gemini','openai','anthropic')),
  add constraint signal_ai_category_pair check (
    (ai_post_category is null and ai_category_provider is null)
    or (evidence_kind='post' and ai_post_category is not null and ai_category_provider is not null)
  );

-- Preserve the existing keyword fallback and the public filter/sort column.
alter table public.signals drop column post_category,
  add column post_category text generated always as (
    case when evidence_kind='post' then coalesce(ai_post_category,case
      when search_text ~ '(\m(launch(es|ed|ing)?|unveil(s|ed)?|introduc(es|ing|ed)|debut(s|ed)?)\M|اطلاق|تطلق|نطلق|تكشف عن)' then 'Launch'
      when search_text ~ '(\m(announc(es|ed|ement|ing)|announcements|partners|partnership|collaboration|expansion|opens|introductions)\M|اعلان|تعلن|شراكة|افتتاح)' then 'Announcement'
      else 'Other post' end) end
  ) stored;

alter table public.campaigns
  add column ai_category text check (ai_category in ('Awareness','Traffic','Engagement','Leads','Sales','App promotion','Other')),
  add column ai_category_provider text check (ai_category_provider in ('gemini','openai','anthropic')),
  add constraint campaign_ai_category_pair check ((ai_category is null)=(ai_category_provider is null));

create function private.clear_stale_campaign_category() returns trigger
language plpgsql set search_path='' as $$
begin
  new.ai_category:=null;
  new.ai_category_provider:=null;
  return new;
end $$;
revoke all on function private.clear_stale_campaign_category() from public,anon,authenticated;
create trigger clear_stale_campaign_category before update of name,objective on public.campaigns
for each row when ((old.name,old.objective) is distinct from (new.name,new.objective))
execute function private.clear_stale_campaign_category();

create function private.ai_category_access(wid uuid,actor uuid,record_kind text) returns boolean
language sql stable set search_path='' as $$
  select case record_kind
    when 'competitor' then private.workspace_feature_write_for(wid,actor,'listening') and private.is_listening_member(wid,actor)
    when 'campaign' then private.workspace_feature_write_for(wid,actor,'campaigns') and exists (
      select 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=actor and m.role in ('owner','admin','manager')
    )
    else false end
$$;
revoke all on function private.ai_category_access(uuid,uuid,text) from public,anon,authenticated;

create function public.begin_ai_category_classification(wid uuid,record_kind text,target_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=(select auth.uid());
begin
  if not coalesce(private.ai_category_access(wid,actor,record_kind),false) or private.oauth_client() is not null then
    raise insufficient_privilege;
  end if;
  if not private.consume_budget(actor,wid,'credential') then raise sqlstate 'PT429'; end if;
  if record_kind='competitor' then
    return (select jsonb_build_object('text',s.content,'revision',md5(s.content))
      from public.signals s join public.sources source on source.id=s.source_id
      where s.workspace_id=wid and s.id=target_id and s.evidence_kind='post' and btrim(s.content)<>''
        and source.listening_purpose='competitor' and source.eligibility='approved');
  end if;
  return (select jsonb_build_object('text',c.name||E'\n'||c.objective,'revision',md5(jsonb_build_array(c.name,c.objective)::text))
    from public.campaigns c where c.workspace_id=wid and c.id=target_id);
end $$;

create function public.finish_ai_category_classification(wid uuid,actor_id uuid,record_kind text,target_id uuid,
  revision text,category_name text,provider_name text) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  if not coalesce(private.ai_category_access(wid,actor_id,record_kind),false) then raise insufficient_privilege; end if;
  if provider_name is null or provider_name not in ('gemini','openai','anthropic') or category_name is null then
    raise check_violation;
  end if;
  if provider_name is distinct from coalesce((select k.ai_provider from private.workspace_signal_keywords k where k.workspace_id=wid),'gemini')
    or (provider_name in ('openai','anthropic') and not exists (
      select 1 from private.workspace_provider_credentials k where k.workspace_id=wid and k.provider=provider_name
    )) then return false; end if;
  if record_kind='competitor' then
    update public.signals s set ai_post_category=category_name,ai_category_provider=provider_name
    from public.sources source where source.id=s.source_id and source.listening_purpose='competitor' and source.eligibility='approved'
      and s.workspace_id=wid and s.id=target_id and s.evidence_kind='post' and md5(s.content)=revision;
  else
    update public.campaigns c set ai_category=category_name,ai_category_provider=provider_name
    where c.workspace_id=wid and c.id=target_id and md5(jsonb_build_array(c.name,c.objective)::text)=revision;
  end if;
  return found;
end $$;

create function public.worker_competitor_posts(rid uuid,external_ids text[]) returns text[]
language sql stable security definer set search_path='' as $$
  select coalesce(array_agg(e.external_id),'{}')
  from public.sync_runs r join public.sources src on src.id=r.source_id cross join unnest(external_ids) e(external_id)
  where r.id=rid and r.state='running' and r.parent_signal_id is null and src.listening_purpose='competitor'
    and src.eligibility='approved' and cardinality(external_ids)<=100 and not exists (
      select 1 from public.signals s where s.source_id=src.id and s.evidence_kind='post'
        and s.external_id=e.external_id and s.ai_post_category is not null
    )
$$;

revoke all on function public.begin_ai_category_classification(uuid,text,uuid),
  public.finish_ai_category_classification(uuid,uuid,text,uuid,text,text,text),public.worker_competitor_posts(uuid,text[])
  from public,anon,authenticated,service_role;
grant execute on function public.begin_ai_category_classification(uuid,text,uuid) to authenticated;
grant execute on function public.finish_ai_category_classification(uuid,uuid,text,uuid,text,text,text),
  public.worker_competitor_posts(uuid,text[]) to service_role;

-- Store AI categories with the evidence and provider charge in the existing transaction.
do $migration$
declare definition text; updated text;
begin
  select pg_get_functiondef('public.finish_collection(uuid,text,integer,jsonb)'::regprocedure) into definition;
  updated:=replace(definition,'get diagnostics saved=row_count;', $block$
    get diagnostics saved=row_count;

    if kind='post' and src.listening_purpose='competitor' then
      update public.signals s set ai_post_category=e.ai_post_category,ai_category_provider=e.ai_category_provider
      from jsonb_to_recordset(evidence) e(external_id text,content text,ai_post_category text,ai_category_provider text)
      where s.source_id=run.source_id and s.evidence_kind='post' and s.external_id=e.external_id
        and s.content=e.content and s.ai_post_category is null and e.ai_post_category in ('Launch','Announcement','Other post')
        and e.ai_category_provider in ('gemini','openai','anthropic')
        and e.ai_category_provider=coalesce((select k.ai_provider from private.workspace_signal_keywords k where k.workspace_id=run.workspace_id),'gemini');
    end if;
  $block$);
  if definition=updated then raise exception 'Cannot extend collection with competitor categories'; end if;
  execute updated;
end $migration$;

notify pgrst, 'reload schema';
