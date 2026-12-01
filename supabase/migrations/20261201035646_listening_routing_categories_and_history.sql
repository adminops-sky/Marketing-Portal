set local lock_timeout = '5s';

-- A purpose change re-routes the same evidence without replacing the source.
do $$
declare definition text; updated text;
begin
  definition:=pg_get_functiondef('private.update_listening_source(uuid,uuid,text,text,text,text)'::regprocedure);
  updated:=replace(definition,'(item.reference,item.listening_purpose) is distinct from (target_reference,purpose)',
    'item.reference is distinct from target_reference');
  if updated=definition then raise exception 'Expected source review predicate'; end if;
  execute updated;
end $$;

alter table public.signals drop constraint signals_ai_post_category_check,
  add constraint signals_ai_post_category_check check (
    ai_post_category in ('Launch','Announcement','Routine','Events','Other','Other post')
  );

-- Legacy “Other post” classifications can be refined from existing evidence.
alter table public.signals alter column post_category set expression as (
  case when evidence_kind='post' then coalesce(nullif(ai_post_category,'Other post'),case
    when search_text ~ '(\m(launch(es|ed|ing)?|unveil(s|ed)?|introduc(es|ing|ed)|debut(s|ed)?)\M|اطلاق|تطلق|نطلق|تكشف عن)' then 'Launch'
    when search_text ~ '(\m(events?|conferences?|webinars?|expos?|exhibitions?|workshops?|meetups?|festivals?)\M|فعاليات|فعاليه|معرض|مؤتمر|ندوه|ورشه)' then 'Events'
    when search_text ~ '(\m(announc(es|ed|ement|ing)|announcements|partners|partnership|collaboration|expansion|opens|introductions)\M|اعلان|تعلن|شراكة|افتتاح)' then 'Announcement'
    when search_text ~ '(\m(discounts?|deals?|offers?|savings|tips?|weekends?|customer reviews?|behind the scenes)\M|خصم|خصومات|عروض|نصائح)' then 'Routine'
    else 'Other' end) end
);

create or replace function public.worker_competitor_posts(rid uuid,external_ids text[]) returns text[]
language sql stable security definer set search_path='' as $$
  select coalesce(array_agg(distinct e.external_id),'{}')
  from public.sync_runs r join public.sources src on src.workspace_id=r.workspace_id and src.id=r.source_id
    cross join unnest(external_ids) e(external_id)
  where r.id=rid and r.state='running' and r.parent_signal_id is null and src.listening_purpose='competitor'
    and src.eligibility='approved' and cardinality(external_ids)<=100 and not exists (
      select 1 from public.signals s where s.source_id=src.id and s.evidence_kind='post'
        and s.external_id=e.external_id and s.ai_post_category not in ('Other post')
    )
$$;

do $$
declare definition text; updated text;
begin
  definition:=pg_get_functiondef('public.finish_collection(uuid,text,integer,jsonb)'::regprocedure);
  updated:=replace(definition,
    's.ai_post_category is null and e.ai_post_category in (''Launch'',''Announcement'',''Other post'')',
    $predicate$(s.ai_post_category is null or (s.ai_post_category='Other post' and e.ai_post_category<>'Other post'))
        and e.ai_post_category in ('Launch','Announcement','Routine','Events','Other','Other post')$predicate$);
  if updated=definition then raise exception 'Expected competitor category writer'; end if;
  execute updated;
end $$;

-- History removal leaves supplier charges, quotas, and idempotent results intact.
alter table public.sync_runs add column hidden_at timestamptz;
create index sync_runs_visible_history_idx on public.sync_runs(workspace_id,created_at desc,id desc) where hidden_at is null;

create function private.remove_collection_history(wid uuid,rid uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
  if not private.can_manage_workspace_feature(wid,'listening')
    or coalesce(private.workspace_role(wid),'') not in ('owner','admin')
  then raise insufficient_privilege; end if;
  if not private.consume_budget((select auth.uid()),wid,'mutation') then raise sqlstate 'PT429'; end if;
  update public.sync_runs r set hidden_at=now() where r.workspace_id=wid
    and (rid is null or r.id=rid) and r.hidden_at is null and r.state not in ('queued','running');
end $$;

create function public.remove_collection_history(wid uuid,rid uuid)
returns void language sql security invoker set search_path='' as $$
  select private.remove_collection_history(wid,rid)
$$;

revoke all on function private.remove_collection_history(uuid,uuid),public.remove_collection_history(uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function private.remove_collection_history(uuid,uuid),public.remove_collection_history(uuid,uuid) to authenticated;

notify pgrst,'reload schema';
