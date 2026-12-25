-- Use the same local business hours and holidays as the assignment deadlines.
create function private.crm_response_minutes(start_at timestamptz,stop_at timestamptz,cfg jsonb)
returns numeric language sql stable strict set search_path='' as $$
  select case when stop_at>=start_at then coalesce(sum(greatest(0,extract(epoch from (
    least(stop_at,(d::date+(cfg->>'closes')::time) at time zone (cfg->>'zone')) -
    greatest(start_at,(d::date+(cfg->>'opens')::time) at time zone (cfg->>'zone'))
  )))),0)/60 end
  from generate_series(date_trunc('day',start_at at time zone (cfg->>'zone')),
    stop_at at time zone (cfg->>'zone'),interval '1 day') d
  where cfg->'days' @> to_jsonb(extract(isodow from d)::int)
    and not cfg->'holidays' ? to_char(d,'YYYY-MM-DD')
$$;
revoke all on function private.crm_response_minutes(timestamptz,timestamptz,jsonb) from public,anon,authenticated,service_role;

create function private.crm_reports(wid uuid,month text,download boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=auth.uid(); viewer jsonb:=private.crm_context(wid); perms jsonb:=viewer->'permissions';
  cfg jsonb; zone_name text; period tstzrange; result jsonb; first_day date;
begin
  if (perms ? 'reports') is not true or (download and not perms ? 'export') then raise insufficient_privilege; end if;
  cfg:=private.crm_routing_config(wid);
  zone_name:=cfg->>'zone';
  if month<>'' then
    if month !~ '^[1-9][0-9]{3}-(0[1-9]|1[012])$' then raise check_violation; end if;
    first_day:=(month||'-01')::date;
  end if;
  period:=tstzrange(first_day::timestamp at time zone zone_name,
    (first_day+interval '1 month') at time zone zone_name,'[)');
  if download then
    insert into private.crm_history(workspace_id,actor,kind,subject)
      values(wid,actor,'Report export',coalesce(nullif(month,''),'All months'));
  end if;
  with leads as materialized (
    -- Exactly one fact per inquiry, including imports without an active route.
    select j.lead_id,l.owner_id,j.closed,j.assigned_at,j.attempt,j.connected,j.pipeline,p.opt_out,
      coalesce(nullif(trim(r.attribution->>'campaign'),''),
        (select nullif(trim(a.event->>'campaign'),'') from private.crm_activity a
          where a.workspace_id=wid and a.lead_id=j.lead_id and a.kind in ('create','intake','import')
          order by a.occurred_at,a.id limit 1),'No campaign') campaign,
      period @> l.received_at inquiry,j.qualified_at is not null and period @> j.qualified_at qualified,
      j.handoff_at is not null and period @> j.handoff_at handoff,
      j.closed='won' and (first_day is null or period @> (j.deal->>'actual')::timestamptz) won,
      j.deal->>'currency' currency,(j.deal->>'value')::numeric amount
    from private.crm_journeys j join public.crm_leads l on l.workspace_id=wid and l.id=j.lead_id
    join private.crm_people p on p.workspace_id=j.workspace_id and p.id=j.person_id
    left join private.crm_routes r on r.workspace_id=wid and r.lead_id=j.lead_id
    where j.workspace_id=wid and (viewer->>'scope'='none' or private.crm_visible(viewer,actor,l.owner_id,l.team))
  ), dimensions as (
    select d.*,l.* from leads l cross join lateral (values ('pipeline',l.pipeline),('campaign',l.campaign)) d(section,bucket)
    where inquiry or qualified or handoff or won
  ), amounts as (
    select section,bucket,currency,sum(amount)::text amount from dimensions
    where won and perms ? 'revenue' group by section,bucket,currency
  ), revenue as (
    select section,bucket,jsonb_agg(jsonb_build_object('currency',currency,'amount',amount) order by currency) entries
    from amounts group by section,bucket
  ), breakdown as (
    select section,bucket,count(*) filter(where inquiry) inquiries,count(*) filter(where qualified) qualified,
      count(*) filter(where handoff) handoffs,count(*) filter(where won) won
    from dimensions group by section,bucket
  ), rows_out as (
    select b.section,b.bucket, (to_jsonb(b)-'section'-'bucket')||jsonb_build_object('label',
      coalesce(p.label,b.bucket))|| case when perms ? 'revenue' then jsonb_build_object('revenue',coalesce(
        r.entries,'[]')) else '{}'::jsonb end entry
    from breakdown b left join revenue r using(section,bucket) left join (
      select x->>'id' id,x->>'name' label from jsonb_array_elements(private.crm_rules(wid)->'pipelines') x
    ) p on b.section='pipeline' and b.bucket=p.id
  ), appointments as (
    select t.* from private.crm_tasks t join leads l on l.lead_id=t.lead_id
    where t.workspace_id=wid and t.kind='meeting' and period @> t.due
  ), workload as (
    select owner_id agent,count(*) filter(where closed is null) as open,
      sum((select count(*) from private.crm_tasks t where t.workspace_id=wid and t.lead_id=l.lead_id
        and l.closed is null and not l.opt_out and t.kind='followup' and t.state='scheduled' and t.due<now())) overdue
    from leads l group by owner_id
  ), events as (
    -- Personal historical credit is the sole exception to current lead visibility.
    -- No customer, attribution, deal or record identifiers cross this boundary.
    select a.credited_to agent,a.kind,a.lead_id,coalesce(a.event->>'task',a.id::text) appointment
    from private.crm_activity a left join leads l on l.lead_id=a.lead_id
    where a.workspace_id=wid and period @> a.occurred_at and (l.lead_id is not null or a.credited_to=actor)
      and a.kind in ('qualified','meeting held','accept','handoff','won')
  ), credit as (
    select agent,count(distinct lead_id) filter(where kind='qualified') qualified,
      count(distinct appointment) filter(where kind='meeting held') held,
      count(distinct lead_id) filter(where kind in ('accept','handoff')) handoffs,
      count(distinct lead_id) filter(where kind='won') won from events group by agent
  ), response as (
    select a.credited_to agent,
      round(avg(private.crm_response_minutes(l.assigned_at,e.stamp,cfg)) filter(where e.is_attempt),1) attempt,
      round(avg(private.crm_response_minutes(l.assigned_at,e.stamp,cfg)) filter(where not e.is_attempt),1) contact
    from leads l cross join lateral (values (true,l.attempt),(false,l.connected)) e(is_attempt,stamp)
    join lateral (
      select x.credited_to from private.crm_activity x where x.workspace_id=wid and x.lead_id=l.lead_id
        and case when x.kind='call' then e.is_attempt or x.event->>'outcome'<>'No answer'
          when x.kind='whatsapp' then x.event->>'outcome'=case when e.is_attempt then 'Sent' else 'Reply' end
          else false end
      order by x.occurred_at,x.id limit 1
    ) a on true
    where l.assigned_at is not null and e.stamp is not null and period @> e.stamp group by a.credited_to
  ), agents as (
    select case when u.agent is null then 'Unassigned' when s.name is null or s.name like '%@%' or s.name=u.agent::text
        then 'Agent '||left(u.agent::text,6) else s.name end label,
      coalesce(c.qualified,0) qualified,coalesce(c.held,0) held,coalesce(c.handoffs,0) handoffs,
      coalesce(c.won,0) won,coalesce(w.open,0) as open,coalesce(w.overdue,0) overdue,r.attempt,r.contact
    from (select agent from workload union select agent from credit union select agent from response) u
    left join workload w on w.agent is not distinct from u.agent
    left join credit c on c.agent is not distinct from u.agent
    left join response r on r.agent is not distinct from u.agent
    left join private.crm_staff(wid) s on s.id=u.agent
  )
  select jsonb_build_object('zone',zone_name,'month',coalesce(month,''),'canExport',perms ? 'export',
    'totals',(select jsonb_build_object('inquiries',count(*) filter(where inquiry),'qualified',count(*) filter(where qualified),
      'handoffs',count(*) filter(where handoff),'won',count(*) filter(where won)) from leads),
    'campaigns',coalesce((select jsonb_agg(entry order by bucket) from rows_out where section='campaign'),'[]'),
    'pipelines',coalesce((select jsonb_agg(entry order by bucket) from rows_out where section='pipeline'),'[]'),
    'agents',coalesce((select jsonb_agg(a order by label) from agents a),'[]'),
    'meetings',(select jsonb_build_object(
      'scheduled',count(*) filter(where state='scheduled' and coalesce(ends,due)>now()),
      'unconfirmed',count(*) filter(where state='scheduled' and coalesce(ends,due)<=now()),
      'held',count(*) filter(where state in ('held','done')),
      'missing',count(*) filter(where state='held'),
      'submitted',count(*) filter(where state='done' and feedback is not null),
      'noShow',count(*) filter(where state='no-show'),'cancelled',count(*) filter(where state='cancelled'))
      from appointments)) into result;
  return result;
end $$;

create function public.crm_reports(wid uuid,month text default '',download boolean default false)
returns jsonb language sql security invoker set search_path='' as $$
  select private.crm_reports(wid,month,download)
$$;
revoke all on function public.crm_reports(uuid,text,boolean),private.crm_reports(uuid,text,boolean) from public,anon,authenticated,service_role;
grant execute on function public.crm_reports(uuid,text,boolean),private.crm_reports(uuid,text,boolean) to authenticated;

-- Resolve selected inquiries again at download time. Never serialize whole profiles.
create function private.crm_export_leads(wid uuid,ids uuid[]) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=auth.uid(); viewer jsonb:=private.crm_context(wid); result jsonb;
begin
  if (viewer->'permissions' ? 'export') is not true or viewer->>'scope'='none'
    then raise insufficient_privilege; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'name',entry#>>'{contact,name}','phone',entry#>>'{contact,phone}',
    'interest',entry->>'interest','source',entry->>'source','team',entry->>'team',
    'stage',coalesce(entry->>'closed',entry->>'stage'),'received',entry->>'received_at'
  ) order by pos),'[]') into result
  from (
    select min(n) pos,private.crm_project(wid,actor,l.id,'search') entry
    from unnest(ids) with ordinality choice(id,n)
    join public.crm_leads l on l.workspace_id=wid and l.id=choice.id
    where private.crm_visible(viewer,actor,l.owner_id,l.team) group by l.id
  ) permitted where entry is not null;
  insert into private.crm_history(workspace_id,actor,kind,subject)
    values(wid,actor,'Report export',jsonb_array_length(result)||' inquiries');
  return result;
end $$;
create function public.crm_export_leads(wid uuid,ids uuid[]) returns jsonb
language sql security invoker set search_path='' as $$
  select private.crm_export_leads(wid,ids)
$$;
revoke all on function public.crm_export_leads(uuid,uuid[]),private.crm_export_leads(uuid,uuid[])
  from public,anon,authenticated,service_role;
grant execute on function public.crm_export_leads(uuid,uuid[]),private.crm_export_leads(uuid,uuid[]) to authenticated;
