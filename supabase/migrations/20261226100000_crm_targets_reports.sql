set local lock_timeout='4s';

create index crm_milestones on private.crm_activity_log(workspace_id,occurred_at)
  where kind in ('qualified','meeting held','accept','handoff','won');

-- A monthly number for one person or one sales group. Progress is always counted from recorded milestones.
create table private.crm_targets(
  workspace_id uuid references public.workspaces on delete cascade,
  id uuid default gen_random_uuid(), month date not null check(extract(day from month)=1),
  measure text not null check(measure in ('qualified','held','handoffs','won','revenue')),
  owner uuid references auth.users on delete cascade, team text check(length(team) between 1 and 50),
  amount numeric not null check(amount>0 and amount<1e13), currency text check(currency ~ '^[A-Z]{3}$'),
  primary key(workspace_id,id), check(num_nonnulls(owner,team)=1), check((measure='revenue')=(currency is not null))
);
create unique index crm_target_subject on private.crm_targets
  (workspace_id,month,measure,coalesce(owner::text,''),coalesce(team,''),coalesce(currency,''));
create index crm_target_owner on private.crm_targets(owner);
alter table private.crm_targets enable row level security;
revoke all on private.crm_targets from public,anon,authenticated,service_role;

create function private.crm_targets(wid uuid,cmd jsonb) returns jsonb
language plpgsql security definer set search_path='' set plan_cache_mode='force_custom_plan' as $$
declare
  v jsonb:=private.crm_context(wid); perms jsonb:=v->'permissions'; actor uuid:=auth.uid(); op text:=cmd->>'kind';
  manage boolean:=coalesce(perms ? 'assign' and v->>'scope' in ('team','workspace'),false);
  every boolean:=v->>'scope'='workspace'; zone_name text:=coalesce(private.crm_routing_config(wid)->>'zone','Africa/Cairo');
  month_arg date; span tstzrange; owner_arg uuid; team_arg text; people jsonb; groups jsonb;
begin
  if v is null or v->>'scope'='none' then raise insufficient_privilege; end if;
  -- People and groups this viewer can set targets for.
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',case when name like '%@%' then 'Agent '||left(id::text,6) else name end) order by name),'[]')
    into people from private.crm_staff(wid) where (code is not null or administrator)
      and (every or id=actor or (v->>'scope'='team' and array(select jsonb_array_elements_text(v->'teams')) && teams));
  select coalesce(jsonb_agg(t order by t),'[]') into groups from (select unnest(teams) t from private.crm_staff(wid)
    union select 'General') x where every or v->'teams' ? t;
  if op in ('save','delete') and not manage then raise insufficient_privilege; end if;
  if op='delete' then
    delete from private.crm_targets where workspace_id=wid and id=(cmd->>'id')::uuid
      and (every or groups ? team or people @> jsonb_build_array(jsonb_build_object('id',owner)));
    if not found then raise insufficient_privilege; end if;
    return '{}';
  end if;
  if cmd->>'month' !~ '^[1-9][0-9]{3}-(0[1-9]|1[012])$' then raise check_violation; end if;
  month_arg:=coalesce((cmd->>'month')||'-01',to_char(now() at time zone zone_name,'YYYY-MM-01'))::date;
  if op='save' then
    owner_arg:=nullif(cmd->>'owner','')::uuid; team_arg:=nullif(cmd->>'team','');
    if (case when owner_arg is not null then people @> jsonb_build_array(jsonb_build_object('id',owner_arg)) else groups ? team_arg end
      and (cmd->>'measure'<>'revenue' or perms ? 'revenue')) is not true then raise insufficient_privilege; end if;
    insert into private.crm_targets(workspace_id,month,measure,owner,team,amount,currency)
      values(wid,month_arg,cmd->>'measure',owner_arg,team_arg,(cmd->>'amount')::numeric,
        case when cmd->>'measure'='revenue' then upper(cmd->>'currency') end)
      on conflict(workspace_id,month,measure,coalesce(owner::text,''),coalesce(team,''),coalesce(currency,''))
      do update set amount=excluded.amount;
    return '{}';
  elsif op is distinct from 'data' then raise check_violation; end if;
  span:=tstzrange(month_arg::timestamp at time zone zone_name,(month_arg+interval '1 month') at time zone zone_name,'[)');
  return jsonb_build_object('month',to_char(month_arg,'YYYY-MM'),'zone',zone_name,'canManage',manage,
    'revenue',perms ? 'revenue','people',people,'groups',groups,
    'elapsed',greatest(0,least(1,round((extract(epoch from now()-lower(span))/extract(epoch from upper(span)-lower(span)))::numeric,3))),
    'rows',coalesce((
      with mine as materialized (
        select * from private.crm_targets t where workspace_id=wid and month=month_arg
          and (t.owner=actor or ((every or groups ? team or people @> jsonb_build_array(jsonb_build_object('id',t.owner)))
            and (measure<>'revenue' or perms ? 'revenue')))
      ), done as materialized (
        -- Credit stays with the person who completed the milestone. A group is credited through the lead's current group.
        select distinct a.credited_to agent,l.team,case a.kind when 'meeting held' then 'held' when 'qualified' then 'qualified'
            when 'won' then 'won' else 'handoffs' end measure,
          case when a.kind='meeting held' then coalesce(a.event->>'task',a.id::text) else a.lead_id::text end item,
          case when a.kind='won' then j.deal->>'currency' end currency,
          case when a.kind='won' then (j.deal->>'value')::numeric end amount
        from private.crm_activity_log a join public.crm_leads l on l.workspace_id=wid and l.id=a.lead_id
        join private.crm_journeys j on j.workspace_id=wid and j.lead_id=a.lead_id
        where exists(select from mine) and a.workspace_id=wid and span @> a.occurred_at
          and a.kind in ('qualified','meeting held','accept','handoff','won') and (a.kind<>'won' or j.closed='won')
      )
      select jsonb_agg(jsonb_build_object('id',t.id,'owner',t.owner,'team',t.team,'mine',t.owner=actor,
        'name',coalesce(t.team,(select x->>'name' from jsonb_array_elements(people) x where x->>'id'=t.owner::text),'Former member'),
        'measure',t.measure,'amount',t.amount,'currency',t.currency,'actual',r.actual) order by t.team nulls last,t.owner,t.measure)
      from mine t cross join lateral (
        select coalesce(case when t.measure='revenue' then sum(d.amount) filter(where d.currency=t.currency) else count(distinct d.item) end,0) actual
        from (select distinct item,currency,amount from done where measure=case when t.measure='revenue' then 'won' else t.measure end
          and case when t.owner is not null then agent=t.owner else team=t.team end) d
      ) r),'[]'));
end $$;

-- Two more named periods for filters and reports.
create or replace function private.crm_span(value text,zone_name text) returns tstzrange
language plpgsql stable set search_path='' as $$
declare today date:=(now() at time zone zone_name)::date; first_day date; last_day date;
begin
  if coalesce(value,'') in ('','..') then return null; end if;
  select f,l into first_day,last_day from (values('today',today,today),('yesterday',today-1,today-1),('last7',today-6,today),
    ('last30',today-29,today),('next7',today,today+6),
    ('month',date_trunc('month',today)::date,(date_trunc('month',today)+interval '1 month')::date-1),
    ('lastmonth',(date_trunc('month',today)-interval '1 month')::date,date_trunc('month',today)::date-1),
    ('year',date_trunc('year',today)::date,(date_trunc('year',today)+interval '1 year')::date-1)) p(name,f,l) where name=value;
  if found then return tstzrange(first_day::timestamp at time zone zone_name,(last_day+1)::timestamp at time zone zone_name,'[)'); end if;
  if value !~ '^([0-9]{4}-[0-9]{2}-[0-9]{2})?[.][.]([0-9]{4}-[0-9]{2}-[0-9]{2})?$' then raise check_violation; end if;
  return tstzrange(nullif(split_part(value,'..',1),'')::date::timestamp at time zone zone_name,
    (nullif(split_part(value,'..',2),'')::date+1)::timestamp at time zone zone_name,'[)');
end $$;

-- One report for every breakdown. crm_reports remains for older clients.
create function private.crm_report(wid uuid,filter jsonb,download boolean) returns jsonb
language plpgsql security definer set search_path='' set plan_cache_mode='force_custom_plan' as $$
declare
  actor uuid:=auth.uid(); v jsonb:=private.crm_context(wid); perms jsonb:=v->'permissions'; money boolean:=coalesce(perms ? 'revenue',false);
  cfg jsonb; zone_name text; span tstzrange; prior tstzrange; ends timestamptz; by_arg text; pipes jsonb;
  f_team text:=nullif(filter->>'team',''); f_source text:=private.crm_source_key(nullif(filter->>'source',''));
  f_pipe text:=nullif(filter->>'pipeline',''); result jsonb; agents jsonb;
begin
  if (perms ? 'reports') is not true or (download and not perms ? 'export') then raise insufficient_privilege; end if;
  by_arg:=coalesce(nullif(filter->>'by',''),'source');
  if (jsonb_typeof(filter)='object' and filter-array['period','by','team','source','pipeline']='{}'::jsonb
    and by_arg in ('source','campaign','pipeline','stage','team','owner')) is not true then raise check_violation; end if;
  cfg:=private.crm_routing_config(wid); zone_name:=coalesce(cfg->>'zone','Africa/Cairo'); pipes:=private.crm_rules(wid)->'pipelines';
  span:=coalesce(private.crm_span(filter->>'period',zone_name),tstzrange(null,null));
  ends:=least(upper(span),now());
  if lower(span)<ends then prior:=tstzrange(lower(span)-(ends-lower(span)),lower(span),'[)'); end if;
  if download then
    insert into private.crm_history(workspace_id,actor,kind,subject)
      values(wid,actor,'Report export',left(coalesce(nullif(filter->>'period',''),'All time')||' by '||by_arg,200));
  end if;

  with visible as materialized (
    select l.id,l.source,l.team,j.pipeline,j.stage,l.received_at,j.qualified_at,j.handoff_at,j.closed='won' won,
      case when j.closed='won' then (j.deal->>'actual')::timestamptz end won_at,j.deal->>'currency' currency,(j.deal->>'value')::numeric amount,
      (f_team is null or l.team=f_team) and (f_source is null or private.crm_source_key(l.source)=f_source)
        and (f_pipe is null or j.pipeline=f_pipe) picked
    from public.crm_leads l join private.crm_journeys j on j.workspace_id=wid and j.lead_id=l.id
    where l.workspace_id=wid and (v->>'scope' in ('none','workspace') or private.crm_visible(v,actor,l.owner_id,l.team))
  ), events as materialized (
    select l.id,e.measure,e.stamp,e.stamp is null or span @> e.stamp as now
    from visible l cross join lateral (values('inquiries',l.received_at),('qualified',l.qualified_at),
      ('handoffs',l.handoff_at),('won',l.won_at)) e(measure,stamp)
    -- Postgres can treat an unbounded range as containing null, so missing dates are excluded first.
    where l.picked and ((e.stamp is not null and (span @> e.stamp or prior @> e.stamp))
      -- A win without a closing date still counts when no period is chosen.
      or (e.measure='won' and l.won and e.stamp is null and lower(span) is null and upper(span) is null))
  ), facts as materialized (
    select l.*,e.inquiries,e.qualified,e.handoffs,e.won_now from (
      select id,bool_or(measure='inquiries') inquiries,bool_or(measure='qualified') qualified,bool_or(measure='handoffs') handoffs,
        bool_or(measure='won') won_now from events where events.now group by 1) e join visible l using(id)
  ), labelled as (
    select f.*,coalesce(case by_arg when 'source' then nullif(btrim(f.source),'') when 'team' then f.team
      when 'pipeline' then (select x->>'name' from jsonb_array_elements(pipes) x where x->>'id'=f.pipeline)
      when 'stage' then (select case when jsonb_array_length(pipes)>1 then x->>'name'||' · ' else '' end||(s->>'name')
        from jsonb_array_elements(pipes) x,jsonb_array_elements(x->'stages') s where x->>'id'=f.pipeline and s->>'id'=f.stage)
      when 'campaign' then coalesce((select nullif(btrim(r.attribution->>'campaign'),'') from private.crm_routes r
          where r.workspace_id=wid and r.lead_id=f.id),
        (select nullif(btrim(a.event->>'campaign'),'') from private.crm_activity_log a where a.workspace_id=wid and a.lead_id=f.id
          and a.kind in ('create','intake','import') order by a.occurred_at,a.id limit 1),'No campaign')
      end,'Unspecified') label from facts f where by_arg<>'owner'
  ), amounts as (
    select label,currency,sum(amount) amount from labelled where won_now and money and currency is not null group by 1,2
  ), breakdown as (
    select label,count(*) filter(where inquiries) inquiries,count(*) filter(where qualified) qualified,
      count(*) filter(where handoffs) handoffs,count(*) filter(where won_now) won from labelled group by 1
  ), edges as (
    select coalesce(lower(span),min(stamp)) first_at,coalesce(ends,now()) last_at from events where events.now and stamp<=now()
  ), step as (
    select first_at,last_at,case when last_at-first_at<=interval '45 days' then 'day'
      when last_at-first_at<=interval '200 days' then 'week' else 'month' end unit from edges
  ), buckets as (
    select generate_series(date_trunc(s.unit,s.first_at at time zone zone_name),
      (s.last_at at time zone zone_name)-interval '1 microsecond',('1 '||s.unit)::interval) bucket,s.unit from step s
  ), counted as (
    select date_trunc(s.unit,e.stamp at time zone zone_name) bucket,count(*) filter(where measure='inquiries') inquiries,
      count(*) filter(where measure='qualified') qualified,count(*) filter(where measure='handoffs') handoffs,
      count(*) filter(where measure='won') won from events e cross join step s where e.now and stamp<=now() group by 1
  )
  select jsonb_build_object('zone',zone_name,'by',by_arg,'canExport',perms ? 'export','money',money,
    'from',(select (first_at at time zone zone_name)::date from edges),
    'to',(select ((last_at-interval '1 microsecond') at time zone zone_name)::date from edges),
    'unit',(select s.unit from step s),
    'totals',(select jsonb_build_object('inquiries',count(*) filter(where inquiries),'qualified',count(*) filter(where qualified),
      'handoffs',count(*) filter(where handoffs),'won',count(*) filter(where won_now)) from facts),
    'before',case when prior is not null then (select jsonb_build_object('inquiries',count(*) filter(where measure='inquiries'),
      'qualified',count(*) filter(where measure='qualified'),'handoffs',count(*) filter(where measure='handoffs'),
      'won',count(*) filter(where measure='won')) from events where prior @> stamp) end,
    'revenue',case when money then coalesce((select jsonb_agg(r) from (select currency,sum(amount) amount from facts
      where won_now and currency is not null group by 1 order by 1) r),'[]') end,
    'trend',coalesce((select jsonb_agg(jsonb_build_object('day',b.bucket::date,'inquiries',coalesce(c.inquiries,0),
      'qualified',coalesce(c.qualified,0),'handoffs',coalesce(c.handoffs,0),'won',coalesce(c.won,0)) order by b.bucket)
      from buckets b left join counted c using(bucket)),'[]'),
    'rows',coalesce((select jsonb_agg(to_jsonb(b)||jsonb_build_object('revenue',coalesce((select jsonb_agg(
        jsonb_build_object('currency',a.currency,'amount',a.amount) order by a.currency) from amounts a where a.label=b.label),'[]'))
      order by b.inquiries desc,b.label) from (select * from breakdown order by inquiries desc,label limit 500) b),'[]'),
    'teams',array(select distinct team from visible order by 1),
    'sources',array(select source from visible group by source order by count(*) desc,source limit 100),
    'pipelines',(select jsonb_agg(jsonb_build_object('id',x->>'id','name',x->>'name')) from jsonb_array_elements(pipes) x),
    'meetings',(select jsonb_build_object(
      'scheduled',count(*) filter(where state='scheduled' and coalesce(t.ends,t.due)>now()),
      'unconfirmed',count(*) filter(where state='scheduled' and coalesce(t.ends,t.due)<=now()),
      'held',count(*) filter(where state in ('held','done')),'missing',count(*) filter(where state='held'),
      'noShow',count(*) filter(where state='no-show'),'cancelled',count(*) filter(where state='cancelled'))
      from private.crm_tasks t join visible l on l.id=t.lead_id and l.picked
      where t.workspace_id=wid and t.kind='meeting' and span @> t.due)
  ) into result;

  if by_arg='owner' then
    with leads as materialized (
      select l.id,l.owner_id,j.closed,j.assigned_at,j.attempt,j.connected,j.deal,c.opt_out
      from public.crm_leads l join private.crm_journeys j on j.workspace_id=wid and j.lead_id=l.id
      join private.crm_people c on c.workspace_id=wid and c.id=j.person_id
      where l.workspace_id=wid and (v->>'scope' in ('none','workspace') or private.crm_visible(v,actor,l.owner_id,l.team))
        and (f_team is null or l.team=f_team) and (f_source is null or private.crm_source_key(l.source)=f_source)
        and (f_pipe is null or j.pipeline=f_pipe)
    ), late as (
      select lead_id,count(*) n from private.crm_tasks where workspace_id=wid and kind='followup' and state='scheduled' and due<now() group by 1
    ), workload as (
      select owner_id agent,count(*) as open,sum(case when not opt_out then late.n end) overdue
      from leads left join late on late.lead_id=leads.id where closed is null group by 1
    ), events as (
      -- Personal historical credit is the sole exception to current lead visibility.
      -- No customer, attribution, deal or record identifiers cross this boundary.
      select a.credited_to agent,a.kind,a.lead_id,coalesce(a.event->>'task',a.id::text) appointment
      from private.crm_activity a left join leads l on l.id=a.lead_id
      where a.workspace_id=wid and span @> a.occurred_at and a.kind in ('qualified','meeting held','accept','handoff','won')
        and (l.id is not null or (a.credited_to=actor and num_nonnulls(f_team,f_source,f_pipe)=0))
    ), credit as (
      select agent,count(distinct lead_id) filter(where kind='qualified') qualified,
        count(distinct appointment) filter(where kind='meeting held') held,
        count(distinct lead_id) filter(where kind in ('accept','handoff')) handoffs,
        count(distinct lead_id) filter(where kind='won') won from events group by 1
    ), response as (
      select a.credited_to agent,
        round(avg(private.crm_response_minutes(l.assigned_at,e.stamp,cfg)) filter(where e.is_attempt),1) attempt,
        round(avg(private.crm_response_minutes(l.assigned_at,e.stamp,cfg)) filter(where not e.is_attempt),1) contact
      from leads l cross join lateral (values (true,l.attempt),(false,l.connected)) e(is_attempt,stamp)
      join lateral (
        select x.credited_to from private.crm_activity_log x where x.workspace_id=wid and x.lead_id=l.id
          and case when x.kind='call' then e.is_attempt or x.event->>'outcome'<>'No answer'
            when x.kind='whatsapp' then x.event->>'outcome'=case when e.is_attempt then 'Sent' else 'Reply' end
            else false end
        order by x.occurred_at,x.id limit 1
      ) a on true
      where l.assigned_at is not null and e.stamp is not null and span @> e.stamp group by 1
    ), people as (
      select case when u.agent is null then 'Unassigned' when s.name is null or s.name like '%@%' or s.name=u.agent::text
          then 'Agent '||left(u.agent::text,6) else s.name end label,
        coalesce(c.qualified,0) qualified,coalesce(c.held,0) held,coalesce(c.handoffs,0) handoffs,coalesce(c.won,0) won,
        coalesce(w.open,0) as open,coalesce(w.overdue,0) overdue,r.attempt,r.contact
      from (select agent from workload union select agent from credit union select agent from response) u
      left join workload w on w.agent is not distinct from u.agent
      left join credit c on c.agent is not distinct from u.agent
      left join response r on r.agent is not distinct from u.agent
      left join private.crm_staff(wid) s on s.id=u.agent
    ) select coalesce(jsonb_agg(p order by won desc,qualified desc,label),'[]') into agents from people p;
    result:=result||jsonb_build_object('agents',agents);
  end if;
  return result;
end $$;

create function public.crm_targets(wid uuid,cmd jsonb) returns jsonb
language sql security invoker set search_path='' as $$select private.crm_targets(wid,cmd)$$;
create function public.crm_report(wid uuid,filter jsonb,download boolean) returns jsonb
language sql security invoker set search_path='' as $$select private.crm_report(wid,filter,download)$$;
revoke all on function private.crm_targets(uuid,jsonb),public.crm_targets(uuid,jsonb),private.crm_report(uuid,jsonb,boolean),
  public.crm_report(uuid,jsonb,boolean) from public,anon,authenticated,service_role;
grant execute on function private.crm_targets(uuid,jsonb),public.crm_targets(uuid,jsonb),private.crm_report(uuid,jsonb,boolean),
  public.crm_report(uuid,jsonb,boolean) to authenticated;
