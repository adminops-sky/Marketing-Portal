create function public.pending_signal_classification(wid uuid)
returns table(id uuid,content text,revision text)
language plpgsql security definer set search_path='' as $$
begin
  if not private.can_open_listening(wid) or not private.can_edit_workspace_feature(wid,'listening')
    then raise insufficient_privilege; end if;
  if not private.consume_budget((select auth.uid()),wid,'credential') then raise sqlstate 'PT429'; end if;
  return query
    select s.id,s.content,md5(s.content) from public.signals s
    where s.workspace_id=wid and s.review_status='pending' and s.dismissed_at is null
      and s.sentiment='unclassified' and (s.classification_method is null or s.classification_method='keyword')
    order by s.observed_at desc,s.id limit 12;
end $$;

create function public.save_signal_classifications(wid uuid,p_actor uuid,model_provider text,classifications jsonb)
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
    and c.topic in ('safety','delivery','price','service','quality','availability','other')
    and c.segment in ('purchase intent','customer experience','product research','unassigned')
    and length(c.summary) between 1 and 280;
  get diagnostics saved=row_count;
  return saved;
end $$;

revoke all on function public.pending_signal_classification(uuid),public.save_signal_classifications(uuid,uuid,text,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function public.pending_signal_classification(uuid) to authenticated;
grant execute on function public.save_signal_classifications(uuid,uuid,text,jsonb) to service_role;

-- Refresh keyword-only cache entries when a later collection yields a full classification.
do $$
declare definition text; revised text;
begin
  definition:=pg_get_functiondef('public.finish_collection(uuid,text,integer,jsonb)'::regprocedure);
  revised:=replace(definition,$before$insert into private.signal_classifications(workspace_id,$before$,
    $after$insert into private.signal_classifications as cached(workspace_id,$after$);
  if revised=definition then raise exception 'Expected collection classification cache insert'; end if;
  definition:=revised;
  revised:=replace(definition,$before$    on conflict do nothing;

    insert into public.signals$before$,$after$    on conflict (workspace_id,platform,evidence_kind,external_id) do update set
      sentiment=excluded.sentiment,topic=excluded.topic,segment=excluded.segment,summary=excluded.summary,
      alert_type=excluded.alert_type,classification_method=excluded.classification_method
      where cached.classification_method='keyword' and excluded.classification_method<>'keyword';

    insert into public.signals$after$);
  if revised=definition then raise exception 'Expected collection classification cache conflict handling'; end if;
  definition:=revised;
  revised:=replace(definition,
    $before$      and s.summary is null and s.review_status='pending' and s.sentiment='unclassified'$before$,
    $after$      and s.dismissed_at is null and s.review_status='pending' and s.sentiment='unclassified'
      and (s.summary is null or (s.classification_method='keyword' and c.classification_method<>'keyword'))$after$);
  if revised=definition then raise exception 'Expected enrichment of existing evidence'; end if;
  execute revised;
end $$;
