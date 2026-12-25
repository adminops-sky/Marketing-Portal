set local lock_timeout='4s';

-- Keep the existing staff, field and role projection identical for both desk sizes.
-- A null selection is the original full desk. Caller-provided IDs are never accepted.
create function private.crm_sales_projection(wid uuid, selected uuid[], include_totals boolean) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  v jsonb:=private.crm_context(wid); cfg jsonb:=private.crm_rules(wid);
  p jsonb:=v->'permissions'; leads jsonb; staff jsonb; roles jsonb; totals jsonb;
begin
  if v is null then raise insufficient_privilege; end if;
  if v->>'scope'<>'none' then
    select jsonb_agg(private.crm_project(wid,auth.uid(),l.id,'search') order by received_at desc,id)
      into leads from public.crm_leads l where workspace_id=wid and (selected is null or l.id=any(selected)) and private.crm_visible(v,auth.uid(),owner_id,team);
    select jsonb_agg(jsonb_build_object('id',s.id,'name',case when s.name like '%@%' and not p ? 'assign'
      then left(s.name,1)||'…' else s.name end,'teams',s.teams) order by s.name) into staff
    from private.crm_staff(wid) s where (s.id=auth.uid() or (p ? 'assign' and
      (v->>'scope'='workspace' or v->'teams' ?| s.teams)))
      and private.crm_for_member(wid,s.id)->>'scope' in ('team','workspace','assigned');
  end if;
  if p ?| array['settings','fields_manage'] then
    select jsonb_agg(jsonb_build_object('code',code,'name',name)) into roles from private.crm_catalog(wid);
  else
    cfg:=jsonb_set(cfg,'{fields}',coalesce((select jsonb_agg((f-'read'-'write')||
      jsonb_build_object('readonly',not private.crm_field_allowed(f,v,true)) order by n)
      from jsonb_array_elements(cfg->'fields') with ordinality as ff(f,n)
      where private.crm_field_allowed(f,v,false) and (f->'when' is null or exists(
        select from jsonb_array_elements(cfg->'fields') parent where parent->>'id'=f#>>'{when,field}'
          and private.crm_field_allowed(parent,v,false)))),'[]'));
  end if;
  if include_totals and p ? 'reports' then
    select jsonb_build_object('inquiries',count(*),'qualified',count(qualified_at),'handoffs',count(handoff_at),
      'won',count(*) filter(where closed='won')) into totals
    from private.crm_journeys j join public.crm_leads l on l.workspace_id=j.workspace_id and l.id=j.lead_id
    where j.workspace_id=wid and (v->>'scope'='none' or private.crm_visible(v,auth.uid(),l.owner_id,l.team));
    if p ? 'revenue' then
      select totals || jsonb_build_object('revenue',coalesce(jsonb_agg(t),'[]')) into totals from (
        select j.pipeline,j.deal->>'currency' as currency,sum((j.deal->>'value')::numeric) as amount
        from private.crm_journeys j join public.crm_leads l on l.workspace_id=j.workspace_id and l.id=j.lead_id
        where j.workspace_id=wid and j.closed='won'
          and (v->>'scope'='none' or private.crm_visible(v,auth.uid(),l.owner_id,l.team))
        group by 1,2 order by 1,2) t;
    end if;
  end if;
  return jsonb_build_object('config',cfg,'staff',coalesce(staff,'[]'),'roles',coalesce(roles,'[]'),
    'leads',coalesce(leads,'[]'),'totals',totals);
end $$;

revoke all on function private.crm_sales_projection(uuid,uuid[],boolean) from public,anon,authenticated,service_role;
create or replace function private.crm_sales_desk(wid uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select private.crm_sales_projection(wid,null,true)
$$;

create function private.crm_list_desk(wid uuid,section text,term text,group_name text,page_index int)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  v jsonb:=private.crm_context(wid);
  actor uuid:=auth.uid(); zone_name text:=coalesce(private.crm_routing_config(wid)->>'zone','Africa/Cairo');
  query text:=lower(trim(term)); cutoff timestamptz:=((now() at time zone zone_name)::date-29)::timestamp at time zone zone_name;
  selected uuid[]; matches int; groups text[]; graph jsonb;
begin
  if v is null or v->>'scope'='none' then raise insufficient_privilege; end if;
  if (section in ('crmLeads','crmTeamToday','crmToday') and length(term)<=120 and length(group_name)<=200
      and page_index between 0 and 1000000) is not true then raise check_violation; end if;
  if not exists(select from public.crm_leads where workspace_id=wid and private.crm_visible(v,actor,owner_id,team)
    offset 500 limit 1) then return private.crm_desk(wid); end if;

  -- Compute visibility before search. Only the current page needs expensive record projections.
  with visible as materialized (
    select l.id,l.received_at,l.team,l.interest,l.source
    from public.crm_leads l where l.workspace_id=wid and private.crm_visible(v,actor,l.owner_id,l.team)
      and (section<>'crmToday' or l.owner_id=actor)
  ), matching as materialized (
    select l.id,l.received_at,l.source from visible l
    where (group_name='' or l.team=group_name) and (query='' or
      strpos(lower(l.interest),query)>0 or strpos(lower(l.source),query)>0 or strpos(lower(l.team),query)>0 or
      (v->'permissions' ? 'contacts' and l.id in (
        select j.lead_id from private.crm_journeys j join private.crm_people p
          on p.workspace_id=j.workspace_id and p.id=j.person_id
        where j.workspace_id=wid and (strpos(lower(p.name),query)>0 or strpos(p.phone,query)>0)
      )))
  ), events as (
    select received_at stamp,'inquiries' measure,coalesce(nullif(trim(source),''),'Unspecified') origin from matching
      where received_at between cutoff and now()
    union all
    select e.stamp,e.measure,null from matching m join private.crm_journeys j on j.workspace_id=wid and j.lead_id=m.id
      cross join lateral (values(j.qualified_at,'qualifications'),(j.handoff_at,'handoffs')) e(stamp,measure)
      where (j.qualified_at>=cutoff or j.handoff_at>=cutoff) and e.stamp between cutoff and now()
  )
  select array(select id from matching order by received_at desc,id limit 50 offset page_index*50),
    (select count(*) from matching),array(select distinct team from visible order by team),
    case when section<>'crmLeads' then (select jsonb_agg(t) from (
      select (stamp at time zone zone_name)::date as day,measure,origin as source,count(*) as count
      from events group by 1,2,3
    ) t) end into selected,matches,groups,graph;

  return private.crm_sales_projection(wid,selected,section='crmTeamToday')||jsonb_build_object(
    'zone',zone_name,'whatsapp',coalesce((select jsonb_build_object('mode',mode,
      'sent',numbers @> '[{"sent":true}]','reply',numbers @> '[{"reply":true}]')
      from private.crm_wa_settings where workspace_id=wid),'{"mode":"manual","sent":false,"reply":false}'::jsonb),
    'listing',jsonb_build_object('total',matches,'page',page_index,'teams',groups,'group',group_name,
      'term',term,'activity',coalesce(graph,'[]'),'asOf',now()));
end $$;
create function public.crm_list_desk(wid uuid,section text,term text,group_name text,page_index int)
returns jsonb language sql stable security invoker set search_path='' as $$
  select private.crm_list_desk(wid,section,term,group_name,page_index)
$$;
revoke all on function private.crm_list_desk(uuid,text,text,text,int),public.crm_list_desk(uuid,text,text,text,int)
  from public,anon,authenticated,service_role;
grant execute on function private.crm_list_desk(uuid,text,text,text,int),public.crm_list_desk(uuid,text,text,text,int) to authenticated;
