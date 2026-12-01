alter table public.signals
  add column post_category text generated always as (
    case when evidence_kind='post' then case
      when search_text ~ '(\m(launch(es|ed|ing)?|unveil(s|ed)?|introduc(es|ing|ed)|debut(s|ed)?)\M|اطلاق|تطلق|نطلق|تكشف عن)' then 'Launch'
      when search_text ~ '(\m(announc(es|ed|ement|ing)|announcements|partners|partnership|collaboration|expansion|opens|introductions)\M|اعلان|تعلن|شراكة|افتتاح)' then 'Announcement'
      else 'Other post' end end
  ) stored;

create or replace function public.facebook_voice(wid uuid,pid uuid,days integer) returns jsonb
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
    select distinct on (s.evidence_kind,s.external_id) s.id,s.evidence_kind,s.sentiment,s.segment,' '||private.mention_phrase(s.search_text)||' ' as words
    from public.signals s join source_set t on s.source_id=t.id
    where s.workspace_id=wid and s.project_id=pid and days in (7,30,90)
      and s.observed_at >= now()-make_interval(days => days) and s.observed_at <= now()
    order by s.evidence_kind,s.external_id,s.observed_at desc,s.id
  ), mentions as (
    select c.id,b.brand,c.evidence_kind,c.sentiment,c.segment from corpus c join brands b on strpos(c.words,' '||b.phrase||' ')>0
  ), totals as (
    select b.brand,count(m.id) as mentions,
      coalesce((select jsonb_agg(to_jsonb(d) order by d.total desc,d.label) from (
        select sentiment as label,count(*) as total,min(id::text) as evidence_id from mentions
        where brand=b.brand and evidence_kind='comment' group by sentiment) d),'[]') as sentiment,
      coalesce((select jsonb_agg(to_jsonb(d) order by d.total desc,d.label) from (
        select coalesce(segment,'unassigned') as label,count(*) as total,min(id::text) as evidence_id from mentions
        where brand=b.brand and evidence_kind='comment' group by coalesce(segment,'unassigned')) d),'[]') as audience
    from brands b left join mentions m using(brand) group by b.brand
  )
  select jsonb_build_object('sources',coalesce((select jsonb_agg(name order by name) from source_set),'[]'),
    'evidence',(select count(*) from corpus),'denominator',(select count(*) from mentions),
    'brands',coalesce((select jsonb_agg(to_jsonb(t) order by t.mentions desc,t.brand) from totals t),'[]'))
$$;
revoke execute on function public.facebook_voice(uuid,uuid,integer) from public,anon;
grant execute on function public.facebook_voice(uuid,uuid,integer) to authenticated;

create function public.set_listening_purpose(wid uuid,sid uuid,purpose text,brand text) returns void
language plpgsql security definer set search_path='' as $$
begin
  if not private.can_open_listening(wid) or coalesce(private.workspace_role(wid),'') not in ('owner','admin') then raise insufficient_privilege; end if;
  update public.sources set listening_purpose=purpose,brand_name=trim(brand),eligibility='review_required',rights_note=null
    where workspace_id=wid and id=sid and provider in ('creatorcrawl','scrapecreators')
      and (listening_purpose,brand_name) is distinct from (purpose,trim(brand));
end $$;
revoke execute on function public.set_listening_purpose(uuid,uuid,text,text) from public,anon;
grant execute on function public.set_listening_purpose(uuid,uuid,text,text) to authenticated;

create function public.listening_flags(wid uuid)
returns table(flag text,topic_name text,records bigint,latest_id uuid)
language sql stable security invoker set search_path='' as $$
  select s.alert_type,s.topic,count(*),(array_agg(s.id order by s.observed_at desc,s.id))[1]
  from public.signals s
  where s.workspace_id=wid and s.evidence_kind='comment' and s.alert_type is not null
    and s.observed_at>=now()-interval '7 days' and s.review_status not in ('resolved','ignored')
  group by s.alert_type,s.topic order by (s.alert_type='possible emergency') desc,count(*) desc,s.topic
$$;
revoke execute on function public.listening_flags(uuid) from public,anon;
grant execute on function public.listening_flags(uuid) to authenticated;
