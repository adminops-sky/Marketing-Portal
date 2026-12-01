set local lock_timeout='5s';

create table private.competitor_classifications (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name text not null check (length(name) between 1 and 60),
  name_key text generated always as (lower(name)) stored,
  description text not null check (length(description) between 1 and 500),
  primary key(workspace_id,name_key)
);
alter table private.competitor_classifications enable row level security;
revoke all on private.competitor_classifications from public,anon,authenticated,service_role;

create function private.builtin_competitor_classifications()
returns table(name text,description text,sort_order integer)
language sql immutable set search_path='' as $$
  values
    ('Launch','Introduces a new product or service, or announces its first availability.',1),
    ('Service','Showcases a product or service the company already offers, including what it does, includes, or helps customers do. Use Routine when a temporary promotion is the main point.',2),
    ('Announcement','Shares other significant company news, such as a partnership or expansion.',3),
    ('Routine','Covers recurring offers, temporary discounts, everyday promotions, tips, and regular social updates.',4),
    ('Events','Covers invitations, coverage, or recaps of events, webinars, exhibitions, and workshops.',5),
    ('Other','Use when the primary purpose is unclear or no other category applies.',6)
$$;

create function private.competitor_classification_catalog(wid uuid)
returns jsonb language sql stable set search_path='' as $$
  select jsonb_agg(jsonb_build_object('name',d.name,'description',d.description,'built_in',d.built_in) order by d.sort_order,d.name)
  from (
    select b.name,b.description,b.sort_order,true as built_in from private.builtin_competitor_classifications() b
    union all
    select c.name,c.description,7,false from private.competitor_classifications c where c.workspace_id=wid
  ) d
$$;

create function private.competitor_category_exists(wid uuid, category text)
returns boolean language sql stable set search_path='' as $$
  select exists(select 1 from private.builtin_competitor_classifications() b where b.name=category)
    or exists (select 1 from private.competitor_classifications c
      where c.workspace_id=wid and c.name_key=lower(category) and c.name=category)
$$;

create function private.read_competitor_classifications(wid uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not private.current_account_is_approved() or not private.can_use_workspace_feature(wid,'listening')
    then raise insufficient_privilege; end if;
  return private.competitor_classification_catalog(wid);
end $$;

create function private.agent_competitor_classifications(resource text,wid uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  perform private.require_agent_management(resource,wid,'listening');
  return private.competitor_classification_catalog(wid);
end $$;

create function private.save_agent_competitor_classification(resource text,wid uuid,category_name text,description text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=private.require_agent_management(resource,wid,'listening');
  label text:=btrim(category_name);
  definition text:=btrim(description);
  saved private.competitor_classifications;
begin
  if label is null or length(label) not between 1 and 60 or label ~ '[[:cntrl:]]'
    or definition is null or length(definition) not between 1 and 500
    or lower(label)='other post' or exists (
      select 1 from private.builtin_competitor_classifications() b where lower(b.name)=lower(label)
    ) then raise check_violation; end if;
  if not private.consume_budget(actor,wid,'mutation') then raise sqlstate 'PT429'; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,791));
  update private.competitor_classifications c set description=definition
    where c.workspace_id=wid and c.name_key=lower(label) returning c.* into saved;
  if not found then
    if (select count(*) from private.competitor_classifications c where c.workspace_id=wid)>=50
      then raise sqlstate 'PT409' using message='Workspace has reached its classification limit'; end if;
    insert into private.competitor_classifications(workspace_id,name,description)
      values(wid,label,definition) returning * into saved;
  end if;
  return jsonb_build_object('name',saved.name,'description',saved.description,'built_in',false);
end $$;

create function public.read_competitor_classifications(wid uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
  select private.read_competitor_classifications(wid)
$$;
create function public.agent_competitor_classifications(resource text,wid uuid)
returns jsonb language sql security invoker set search_path='' as $$
  select private.agent_competitor_classifications(resource,wid)
$$;
create function public.save_agent_competitor_classification(resource text,wid uuid,category_name text,description text)
returns jsonb language sql security invoker set search_path='' as $$
  select private.save_agent_competitor_classification(resource,wid,category_name,description)
$$;

revoke all on function private.builtin_competitor_classifications(),private.competitor_classification_catalog(uuid),
  private.competitor_category_exists(uuid,text),private.read_competitor_classifications(uuid),
  private.agent_competitor_classifications(text,uuid),private.save_agent_competitor_classification(text,uuid,text,text),
  public.read_competitor_classifications(uuid),public.agent_competitor_classifications(text,uuid),
  public.save_agent_competitor_classification(text,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function private.read_competitor_classifications(uuid),private.agent_competitor_classifications(text,uuid),
  private.save_agent_competitor_classification(text,uuid,text,text),public.read_competitor_classifications(uuid),
  public.agent_competitor_classifications(text,uuid),public.save_agent_competitor_classification(text,uuid,text,text) to authenticated;

alter table public.signals drop constraint signals_ai_post_category_check,
  add constraint signals_ai_post_category_check check (length(btrim(ai_post_category)) between 1 and 60);

alter table public.signals alter column post_category set expression as (
  case when evidence_kind='post' then coalesce(nullif(ai_post_category,'Other post'),case
    when search_text ~ '(\m(launch(es|ed|ing)?|unveil(s|ed)?|introduc(es|ing|ed)|debut(s|ed)?)\M|اطلاق|تطلق|نطلق|تكشف عن)' then 'Launch'
    when search_text ~ '(\m(events?|conferences?|webinars?|expos?|exhibitions?|workshops?|meetups?|festivals?)\M|فعاليات|فعاليه|معرض|مؤتمر|ندوه|ورشه)' then 'Events'
    when search_text ~ '(\m(announc(es|ed|ement|ing)|announcements|partners|partnership|collaboration|expansion|opens|introductions)\M|اعلان|تعلن|شراكة|افتتاح)' then 'Announcement'
    when search_text ~ '(\m(discounts?|deals?|savings|tips?|weekends?|customer reviews?|behind the scenes|limited.time offers?)\M|خصم|خصومات|عروض|نصائح)' then 'Routine'
    when search_text ~ '(\m(our services|services include|we provide|roadside assistance|maintenance services?|after.sales services?|customer support|vehicle servicing)\M|خدماتنا|نقدم خدمات|نقدم خدمة|خدمة الصيانة|خدمات الصيانة|خدمة ما بعد البيع|المساعدة على الطريق|خدمة العملاء)' then 'Service'
    when search_text ~ '\moffers?\M' then 'Routine'
    else 'Other' end) end
);

-- Keep the existing revision, collection state and provider checks around writes.
do $$
declare definition text; updated text;
begin
  definition:=pg_get_functiondef('public.finish_ai_category_classification(uuid,uuid,text,uuid,text,text,text)'::regprocedure);
  updated:=replace(definition,$body$  if record_kind='competitor' then$body$,
  $body$  if record_kind='competitor' then
    if not private.competitor_category_exists(wid,category_name) then raise check_violation; end if;$body$);
  if updated=definition then raise exception 'Expected manual competitor classifier'; end if;
  execute updated;

  definition:=pg_get_functiondef('public.finish_collection(uuid,text,integer,jsonb)'::regprocedure);
  updated:=replace(definition,$body$e.ai_post_category in ('Launch','Announcement','Routine','Events','Other','Other post')$body$,
    $body$private.competitor_category_exists(run.workspace_id,e.ai_post_category)$body$);
  if updated=definition then raise exception 'Expected collection competitor classifier'; end if;
  execute updated;

  definition:=pg_get_functiondef('public.worker_signal_classification(uuid)'::regprocedure);
  updated:=replace(definition,$body$'keywords',s.keywords,'key'$body$,
    $body$'keywords',s.keywords,'competitor_categories',private.competitor_classification_catalog(wid),'key'$body$);
  if updated=definition then raise exception 'Expected classifier worker settings'; end if;
  execute updated;
end $$;

notify pgrst,'reload schema';
