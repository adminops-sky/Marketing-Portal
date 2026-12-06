set local lock_timeout='5s';

create function private.valid_signal_topic_type(value text)
returns boolean language sql immutable set search_path='' as $$
  select value=lower(btrim(value)) and char_length(value) between 1 and 60
    and value not in ('unclassified','constructor','prototype','__proto__')
    and value !~ '[[:cntrl:],،]' and value !~ '  '
$$;
revoke all on function private.valid_signal_topic_type(text) from public,anon,authenticated,service_role;

create or replace function private.set_signal_keyword_rules(wid uuid,new_rules jsonb)
returns void language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null or private.oauth_client() is not null
      or private.can_manage_workspace_feature(wid,'listening') is not true or not private.can_open_listening(wid)
      or coalesce(private.workspace_role(wid),'') not in ('owner','admin','manager','analyst') then
    raise insufficient_privilege;
  end if;
  if new_rules is null or jsonb_typeof(new_rules)<>'object' or octet_length(new_rules::text)>60000 then
    raise check_violation;
  end if;
  if exists(select 1 from jsonb_each(new_rules) r where not private.valid_signal_topic_type(r.key)
      or case when jsonb_typeof(r.value)='array' then jsonb_array_length(r.value)>24 else true end) then
    raise check_violation;
  end if;
  if exists(select 1 from jsonb_each(new_rules) r cross join lateral jsonb_array_elements(r.value) v
    where jsonb_typeof(v)<>'string' or char_length(btrim(v #>> '{}')) not between 1 and 80) then
    raise check_violation;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,792));
  if not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429'; end if;
  -- Keep registered custom types when older callers replace just the built-in keyword rules.
  select coalesce((select jsonb_object_agg(r.key,r.value)
    from private.workspace_signal_keywords k cross join lateral jsonb_each(k.rules) r
    where k.workspace_id=wid and r.key not in ('safety','delivery','price','service','quality','availability','other')), '{}'::jsonb)
    || new_rules into new_rules;
  if (select count(*) from jsonb_object_keys(new_rules) k(key)
      where k.key not in ('safety','delivery','price','service','quality','availability','other'))>40
    or octet_length(new_rules::text)>60000 then raise sqlstate 'PT422'; end if;
  insert into private.workspace_signal_keywords(workspace_id,rules) values(wid,new_rules)
    on conflict(workspace_id) do update set rules=excluded.rules;
end $$;


create function private.add_signal_topic(wid uuid,topic_name text)
returns text language plpgsql security definer set search_path='' as $$
declare rules jsonb; clean text:=lower(regexp_replace(btrim(topic_name),' +',' ','g'));
begin
  if auth.uid() is null or private.oauth_client() is not null
    or private.can_manage_workspace_feature(wid,'listening') is not true or not private.can_open_listening(wid)
    or coalesce(private.workspace_role(wid),'') not in ('owner','admin','manager','analyst') then raise insufficient_privilege; end if;
  if private.valid_signal_topic_type(clean) is not true then raise check_violation; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,792));
  rules:=coalesce((select k.rules from private.workspace_signal_keywords k where k.workspace_id=wid),'{}'::jsonb);
  if rules ? clean or clean in ('safety','delivery','price','service','quality','availability','other')
    then raise unique_violation; end if;
  perform private.set_signal_keyword_rules(wid,rules || jsonb_build_object(clean,'[]'::jsonb));
  return clean;
end $$;
create function public.add_signal_topic(wid uuid,topic_name text)
returns text language sql security invoker set search_path='' as $$
  select private.add_signal_topic(wid,topic_name)
$$;

create function private.workspace_signal_topic_types(wid uuid)
returns text[] language sql stable security definer set search_path='' as $$
  select coalesce(array_agg(t.key order by t.key),array[]::text[])
  from private.workspace_signal_keywords k cross join lateral jsonb_object_keys(k.rules) t(key)
  where k.workspace_id=wid and private.oauth_client() is null and private.can_open_listening(wid)
    and private.can_use_workspace_feature(wid,'listening')
    and t.key not in ('safety','delivery','price','service','quality','availability','other')
$$;
create function public.workspace_signal_topic_types(wid uuid)
returns text[] language sql stable security invoker set search_path='' as $$
  select private.workspace_signal_topic_types(wid)
$$;
revoke all on function private.add_signal_topic(uuid,text),public.add_signal_topic(uuid,text),
  private.workspace_signal_topic_types(uuid),public.workspace_signal_topic_types(uuid)
  from public,anon,authenticated,service_role;
grant execute on function private.add_signal_topic(uuid,text),public.add_signal_topic(uuid,text),
  private.workspace_signal_topic_types(uuid),public.workspace_signal_topic_types(uuid) to authenticated;

alter table private.signal_classifications drop constraint signal_classifications_topic_check,
  add constraint signal_classifications_topic_check check (private.valid_signal_topic_type(topic));

create or replace function public.save_signal_topic_keywords(wid uuid,topic text,expected_phrases jsonb,new_phrases jsonb)
returns void language plpgsql security invoker set search_path='' as $$
declare rules jsonb;
begin
  if auth.uid() is null or private.oauth_client() is not null
    or private.can_manage_workspace_feature(wid,'listening') is not true then raise insufficient_privilege; end if;
  if topic is null or char_length(topic) not between 1 and 60
    or jsonb_typeof(expected_phrases) is distinct from 'array' or jsonb_typeof(new_phrases) is distinct from 'array' then
    raise check_violation;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,792));
  rules:=public.signal_keyword_rules(wid);
  if rules is null then raise insufficient_privilege; end if;
  if topic not in ('safety','delivery','price','service','quality','availability','other') and not rules ? topic
    then raise check_violation; end if;
  if coalesce(rules->topic,'[]'::jsonb) is distinct from expected_phrases then raise sqlstate 'PT409'; end if;
  perform public.set_signal_keyword_rules(wid,jsonb_set(rules,array[topic],new_phrases));
end $$;
create or replace function public.save_signal_classifications(wid uuid,p_actor uuid,model_provider text,classifications jsonb)
returns integer language plpgsql security definer set search_path='' as $$
declare saved integer; method text;
begin
  if p_actor is null or not private.workspace_feature_write_for(wid,p_actor,'listening')
    or not private.is_listening_member(wid,p_actor) then raise insufficient_privilege; end if;
  method:=case model_provider when 'gemini' then 'gemini-flash' when 'openai' then 'openai-gpt' when 'anthropic' then 'claude' end;
  if method is null or jsonb_typeof(classifications) is distinct from 'array' or jsonb_array_length(classifications)>12
    then raise check_violation; end if;
  if model_provider is distinct from coalesce(
    (select k.ai_provider from private.workspace_signal_keywords k where k.workspace_id=wid),'gemini') then return 0; end if;

  update public.signals s set
    sentiment=c.sentiment,topic=c.topic,segment=c.segment,summary=c.summary,
    classification_method=case when c.safety then 'safety-regex' else method end,
    alert_type=case when c.safety or (c.topic='safety' and c.sentiment in ('negative','sarcasm')) then 'possible emergency'
      when c.sentiment in ('negative','sarcasm') then 'complaint' end
  from jsonb_to_recordset(classifications) c(id uuid,revision text,sentiment text,topic text,segment text,summary text,safety boolean)
  where s.workspace_id=wid and s.id=c.id and s.review_status='pending' and s.dismissed_at is null
    and s.sentiment='unclassified' and (s.classification_method is null or s.classification_method='keyword')
    and c.revision=md5(s.content) and c.sentiment in ('positive','negative','neutral','inquiry','sarcasm')
    and (c.topic in ('safety','delivery','price','service','quality','availability','other') or exists(
      select 1 from private.workspace_signal_keywords k where k.workspace_id=wid and k.rules ? c.topic
    ))
    and c.segment in ('purchase intent','customer experience','product research','unassigned')
    and length(c.summary) between 1 and 280;
  get diagnostics saved=row_count;
  return saved;
end $$;

-- Keep existing deployed collection workers compatible until the new worker is released.
alter function public.worker_signal_classification(uuid) set schema private;
create function public.worker_signal_classification_with_topics(wid uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select private.worker_signal_classification(wid)
$$;
create function public.worker_signal_classification(wid uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_set(settings,'{keywords}',coalesce((
    select jsonb_object_agg(k.key,k.value) from jsonb_each(settings->'keywords') k
    where k.key in ('safety','delivery','price','service','quality','availability','other')
  ),'{}'::jsonb))
  from (select private.worker_signal_classification(wid) as settings) config
$$;
revoke all on function private.worker_signal_classification(uuid),public.worker_signal_classification(uuid),
  public.worker_signal_classification_with_topics(uuid) from public,anon,authenticated,service_role;
grant execute on function public.worker_signal_classification(uuid),public.worker_signal_classification_with_topics(uuid) to service_role;
notify pgrst,'reload schema';
