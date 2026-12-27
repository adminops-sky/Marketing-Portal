-- Phase 8: Today, targets and one report.
-- 1. Follow-up risk by rules: high, medium or low, always with the rule that matched. Each workspace sets its own limits.
-- 2. Today is one page. It shows the leads of everyone the role can see, and replaces Team Today, Follow-ups and Meetings.
-- 3. Targets run for a week, a month or a quarter, can count calls and carry a note. Progress is measured in working days.
-- 4. The report adds the steps from new to won, speed, work by person, and deals. Marketing and Management see teams, never names.
--    Sales and Telesales get the report of their own leads.
set local lock_timeout='4s';

create or replace function pg_temp.patch(fn regprocedure,before_text text,after_text text) returns void language plpgsql as $$
declare body text:=pg_get_functiondef(fn);
begin
  if (length(body)-length(replace(body,before_text,'')))/length(before_text)<>1 then raise exception '% changed near: %',fn,left(before_text,80); end if;
  execute replace(body,before_text,after_text);
end $$;

-- 1. The rule that makes a lead risky, or null for a low risk. The first three are high, the others medium.
-- No fixed search path, so a list of leads can work it out inside its own query.
create function private.crm_risk(follow_due timestamptz,next_due timestamptz,waiting timestamptz,contact_at timestamptz,
  late timestamptz,attempt timestamptz,high timestamptz,medium timestamptz) returns text language sql immutable
return case when follow_due<late then 'late' when waiting<=attempt then 'attempt'
  -- The first call is planned by itself until its time is up.
  when waiting is not null then null
  when next_due is null then case when contact_at<=high then 'quiet' else 'unplanned' end
  when contact_at<=medium then 'silent' end;

-- The moments behind the limits: anything older breaks the rule. A follow-up is late in working days.
create function private.crm_risk_limits(wid uuid) returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object('attempt',private.crm_due_cutoff(now(),cfg||jsonb_build_object('minutes',rules->'attemptMinutes')),
    'late',private.crm_due_cutoff(now(),cfg||jsonb_build_object('minutes',(rules#>>'{risk,lateDays}')::int
      *(extract(epoch from (cfg->>'closes')::time-(cfg->>'opens')::time)/60)::int)),
    'high',now()-(rules#>>'{risk,highDays}')::int*interval '1 day','medium',now()-(rules#>>'{risk,mediumDays}')::int*interval '1 day')
  from (select private.crm_routing_config(wid) cfg,private.crm_rules(wid) rules) x
$$;

-- The badge of one lead: the rule, and since when.
create function private.crm_lead_risk(wid uuid,lead uuid,cut jsonb) returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object('rule',rule,'at',case rule when 'late' then follow_due when 'attempt' then waiting when 'unplanned' then null else contact_at end)
  from public.crm_lead_records l join private.crm_people p on p.workspace_id=wid and p.id=l.person_id and not p.opt_out
    cross join lateral (select min(due) follow_due from private.crm_tasks where workspace_id=wid and lead_id=l.id and kind='followup' and state='scheduled') t
    cross join lateral (select case when l.owner_id is not null and l.attempt is null then l.assigned_at end waiting,
      coalesce(l.last_contact_at,l.assigned_at,l.received_at) contact_at) w
    cross join lateral private.crm_risk(follow_due,l.next_due_at,waiting,contact_at,(cut->>'late')::timestamptz,(cut->>'attempt')::timestamptz,
      (cut->>'high')::timestamptz,(cut->>'medium')::timestamptz) rule
  where l.workspace_id=wid and l.id=lead and l.pipeline is not null and l.closed is null and not l.historical and l.deleted_at is null and rule is not null
$$;

-- The limits are part of the workflow settings. A page that was open before this update sends none, and they stay as they are.
do $$ begin
  perform pg_temp.patch('private.crm_rules(uuid)',$q$  select coalesce((select config$q$,$q$  select '{"risk":{"lateDays":1,"highDays":5,"mediumDays":3}}'::jsonb||coalesce((select config$q$);
  perform pg_temp.patch('private.crm_publish(uuid,jsonb,jsonb)',$q$  prev:=private.crm_rules(wid);$q$,$q$  prev:=private.crm_rules(wid);
  cfg:=jsonb_build_object('risk',prev->'risk')||cfg;$q$);
  perform pg_temp.patch('private.crm_publish(uuid,jsonb,jsonb)',$q$  for k in select jsonb_object_keys(cfg->'outcomes') loop$q$,$q$  if (jsonb_typeof(cfg->'risk')='object' and (cfg->'risk')-array['lateDays','highDays','mediumDays']='{}'
    and (cfg#>>'{risk,lateDays}')::int between 1 and 30 and (cfg#>>'{risk,mediumDays}')::int between 1 and 365
    and (cfg#>>'{risk,highDays}')::int between (cfg#>>'{risk,mediumDays}')::int and 365) is not true
    then raise check_violation using message='Check the follow-up risk limits'; end if;
  for k in select jsonb_object_keys(cfg->'outcomes') loop$q$);
  perform pg_temp.patch('private.crm_record_more(uuid,uuid)',$q$jsonb_build_object('version',l.version,$q$,$q$jsonb_build_object('version',l.version,'risk',private.crm_lead_risk(wid,lead,private.crm_risk_limits(wid)),$q$);
  -- Sales and Telesales see the report of their own leads. The CRM reports section of the access page still closes it.
  perform pg_temp.patch('private.crm_catalog(uuid)',$q$'{create,contacts,history,whatsapp,edit,fields_view,fields_edit}'$q$,$q$'{create,contacts,history,whatsapp,edit,fields_view,fields_edit,reports}'$q$);
  perform pg_temp.patch('private.crm_catalog(uuid)',$q$'{create,contacts,history,edit,fields_view,fields_edit}'$q$,$q$'{create,contacts,history,edit,fields_view,fields_edit,reports}'$q$);
end $$;

-- 2. The list of leads: risk, one Today, and a calendar of meetings.
do $$ declare fn regprocedure:='private.crm_find(uuid,text,jsonb,integer)'; begin
  perform pg_temp.patch(fn,$q$
  trend_from timestamptz:=((now() at time zone zone_name)::date-29)::timestamp at time zone zone_name;$q$,'');
  perform pg_temp.patch(fn,$q$attempt_cfg jsonb; contact_cfg jsonb;$q$,$q$attempt_cfg jsonb; contact_cfg jsonb; cut jsonb; r_late timestamptz; r_high timestamptz; r_medium timestamptz; f_meetings boolean:=coalesce(filter->>'as'='meetings',false);$q$);
  perform pg_temp.patch(fn,$q$'crmLeads','crmToday','crmTeamToday','crmCustomers','crmPipeline','crmCalendar','crmFollowUps','crmMeetings','crmDeals'$q$,
    $q$'crmLeads','crmToday','crmCustomers','crmPipeline','crmCalendar','crmDeals'$q$);
  perform pg_temp.patch(fn,$q$'late','whatsapp','no_whatsapp','unanswered']$q$,$q$'late','whatsapp','no_whatsapp','unanswered','contacted','qualified']$q$);
  perform pg_temp.patch(fn,$q$f_sort not in ('oldest',$q$,$q$f_sort not in ('risk','oldest',$q$);
  perform pg_temp.patch(fn,$q$'attendance','feedback') then raise$q$,$q$'attendance','feedback','late','high','medium') then raise$q$);
  perform pg_temp.patch(fn,$q$attempt_late:=private.crm_due_cutoff(now(),attempt_cfg);$q$,$q$cut:=private.crm_risk_limits(wid); attempt_late:=(cut->>'attempt')::timestamptz;
  r_late:=(cut->>'late')::timestamptz; r_high:=(cut->>'high')::timestamptz; r_medium:=(cut->>'medium')::timestamptz;$q$);
  -- Meetings only: the other tasks and the call limits leave the month.
  perform pg_temp.patch(fn,$q$min(due) filter(where due>=month_from and due<month_to) month_due$q$,$q$min(due) filter(where due>=month_from and due<month_to and (kind='meeting' or not f_meetings)) month_due$q$);
  perform pg_temp.patch(fn,$q$case when (b.needs_attempt and b.assigned_at>a_from$q$,$q$case when f_meetings then null when (b.needs_attempt and b.assigned_at>a_from$q$);
  perform pg_temp.patch(fn,$q$l.historical,l.rating,l.deleted_at$q$,$q$l.historical,l.rating,l.deleted_at,l.last_contact_at$q$);
  perform pg_temp.patch(fn,$q$
      and (section<>'crmToday' or l.owner_id=actor)$q$,'');
  perform pg_temp.patch(fn,$q$t.follow_due,t.meet_due,t.lead_id is not null tasked,$q$,$q$t.follow_due,j.historical,coalesce(l.last_contact_at,j.assigned_at,l.received_at) contact_at,$q$);
  perform pg_temp.patch(fn,$q$min(due) filter(where kind='followup') follow_due,min(due) filter(where kind='meeting') meet_due,$q$,$q$min(due) filter(where kind='followup') follow_due,$q$);
  perform pg_temp.patch(fn,$q$when 'unanswered' then j.attempt is not null and j.connected is null end)$q$,
    $q$when 'unanswered' then j.attempt is not null and j.connected is null when 'contacted' then j.connected is not null when 'qualified' then j.qualified_at is not null end)$q$);
  perform pg_temp.patch(fn,$q$
        when 'crmTeamToday' then j.closed is null or t.lead_id is not null$q$,'');
  perform pg_temp.patch(fn,$q$
        when 'crmFollowUps' then j.closed is null and not c.opt_out and t.follow_due is not null
        when 'crmMeetings' then t.meet_due is not null$q$,'');
  perform pg_temp.patch(fn,$q$b.qualified_at,b.handoff_at,
      b.hit,b.follow_due,b.meet_due,b.assigned_at,$q$,$q$
      b.hit,b.owner_id,b.assigned_at,coalesce(b.active and b.follow_late,false) late,
      case when b.active and not b.historical then private.crm_risk(b.follow_due,b.next_due,case when b.needs_attempt then b.assigned_at end,b.contact_at,
        r_late,attempt_late,r_high,r_medium) end rule,$q$);
  perform pg_temp.patch(fn,$q$when 'missing' then missing when 'overdue' then overdue$q$,$q$when 'late' then late when 'high' then rule in ('late','attempt','quiet') when 'medium' then rule in ('unplanned','silent')
        when 'missing' then missing when 'overdue' then overdue$q$);
  perform pg_temp.patch(fn,$q$
        case when section in ('crmToday','crmTeamToday') then not reviews end,
        case when section in ('crmToday','crmTeamToday') then not overdue end,
        case section when 'crmToday' then act_by when 'crmTeamToday' then act_by when 'crmFollowUps' then follow_due
          when 'crmMeetings' then meet_due end nulls last,received_at desc,id$q$,$q$
        case when section='crmToday' then not reviews end,
        -- High risk, then anything else that is late, then medium risk, then by time.
        case when section='crmToday' or f_sort='risk' then case when rule in ('late','attempt','quiet') then 0 when overdue then 1 when rule is not null then 2 else 3 end end,
        case when section='crmToday' or f_sort='risk' then act_by end nulls last,received_at desc,id$q$);
  perform pg_temp.patch(fn,$q$
  ), trend as (
    select received_at stamp,'inquiries' measure,coalesce(nullif(btrim(source),''),'Unspecified') origin from matching
      where section in ('crmToday','crmTeamToday') and received_at between trend_from and now()
    union all
    select e.stamp,e.measure,null from matching m cross join lateral
      (values(m.qualified_at,'qualifications'),(m.handoff_at,'handoffs')) e(stamp,measure)
      where section in ('crmToday','crmTeamToday') and e.stamp between trend_from and now()
  )$q$,$q$
  )$q$);
  perform pg_temp.patch(fn,$q$'missing',count(*) filter(where missing),$q$,$q$'late',count(*) filter(where late),'high',count(*) filter(where rule in ('late','attempt','quiet')),
      'medium',count(*) filter(where rule in ('unplanned','silent')),'missing',count(*) filter(where missing),$q$);
  -- Who needs help, from the same leads as the list, so each number opens as many.
  perform pg_temp.patch(fn,$q$
    'activity',coalesce((select jsonb_agg(t) from (select (stamp at time zone zone_name)::date as day,measure,origin source,
      count(*) count from trend group by 1,2,3) t),'[]')$q$,$q$
    'people',case when section='crmToday' and v->>'scope' in ('team','workspace') then coalesce((select jsonb_agg(x) from (
      select owner_id id,count(*) filter(where contact) contact,count(*) filter(where late) late,count(*) filter(where rule in ('late','attempt','quiet')) high
      from matching where owner_id is not null group by 1 having bool_or(contact or late or rule in ('late','attempt','quiet')) order by 4 desc,3 desc,2 desc,1 limit 50) x),'[]') end$q$);
  perform pg_temp.patch(fn,$q$private.crm_sales_projection(wid,selected,section='crmTeamToday')$q$,$q$private.crm_sales_projection(wid,selected,false)$q$);
  perform pg_temp.patch(fn,$q$'listing',summary||jsonb_build_object('order',selected,$q$,$q$'listing',summary||jsonb_build_object('order',selected,
      'risks',(select coalesce(jsonb_object_agg(id,risk),'{}') from unnest(selected) id cross join lateral private.crm_lead_risk(wid,id,cut) risk where risk is not null),$q$);
end $$;

-- 3. Targets. The date is the first day of the week (Monday), month or quarter.
alter table private.crm_targets rename column month to starts_on;
alter table private.crm_targets drop constraint crm_targets_month_check,drop constraint crm_targets_measure_check;
alter table private.crm_targets add column period text not null default 'month' check(period in ('week','month','quarter')),
  add column note text check(length(note) between 1 and 500),
  add constraint crm_targets_measure_check check(measure in ('calls','qualified','held','handoffs','won','revenue')),
  add constraint crm_targets_start_check check(starts_on=date_trunc(period,starts_on::timestamp)::date);
alter table private.crm_targets add column ends_on date not null generated always as
  ((starts_on+case period when 'week' then interval '7 days' when 'month' then interval '1 month' else interval '3 months' end)::date) stored;
drop index private.crm_target_subject;
create unique index crm_target_subject on private.crm_targets(workspace_id,period,starts_on,measure,coalesce(owner::text,''),coalesce(team,''),coalesce(currency,''));
do $$ begin perform pg_temp.patch('private.capture_waiting_notice()','new.month','new.starts_on'); end $$;

-- Working days from the first day up to, but not including, the last.
create function private.crm_work_days(first_day date,last_day date,cfg jsonb) returns int language sql stable set search_path='' as $$
  select count(*)::int from generate_series(first_day,last_day-1,interval '1 day') d
  where cfg->'days' @> to_jsonb(extract(isodow from d)::int) and not cfg->'holidays' ? to_char(d,'YYYY-MM-DD')
$$;

create or replace function private.crm_targets(wid uuid,cmd jsonb) returns jsonb language plpgsql security definer set search_path='' set plan_cache_mode='force_custom_plan' as $$
declare
  v jsonb:=private.crm_context(wid); perms jsonb:=v->'permissions'; actor uuid:=auth.uid(); op text:=cmd->>'kind';
  manage boolean:=coalesce(perms ? 'assign' and v->>'scope' in ('team','workspace'),false);
  every boolean:=v->>'scope'='workspace'; totals boolean:=v->>'scope'='none'; cfg jsonb:=private.crm_routing_config(wid);
  zone_name text:=coalesce(cfg->>'zone','Africa/Cairo'); today date:=(now() at time zone zone_name)::date;
  day_text text:=coalesce(cmd->>'on',(cmd->>'month')||'-01'); period_arg text:=coalesce(cmd->>'period',case when op='save' or cmd ? 'month' then 'month' end);
  start_arg date; owner_arg uuid; team_arg text; people jsonb; groups jsonb;
begin
  -- A role that sees totals only reads the targets of teams.
  if v is null or (totals and (op='data' and perms ? 'reports') is not true) then raise insufficient_privilege; end if;
  -- People and groups this viewer can set targets for.
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',case when name like '%@%' then 'Agent '||left(id::text,6) else name end) order by name),'[]')
    into people from private.crm_staff(wid) where not totals and (code is not null or administrator)
      and (every or id=actor or (v->>'scope'='team' and array(select jsonb_array_elements_text(v->'teams')) && teams));
  select coalesce(jsonb_agg(t order by t),'[]') into groups from (select unnest(teams) t from private.crm_staff(wid)
    union select 'General') x where every or v->'teams' ? t;
  if op in ('save','delete') and not manage then raise insufficient_privilege; end if;
  if op in ('save','delete') and not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429'; end if;
  if op='delete' then
    delete from private.crm_targets where workspace_id=wid and id=(cmd->>'id')::uuid
      and (every or groups ? team or people @> jsonb_build_array(jsonb_build_object('id',owner)));
    if not found then raise insufficient_privilege; end if;
    return '{}';
  end if;
  if day_text !~ '^[1-9][0-9]{3}-(0[1-9]|1[012])-(0[1-9]|[12][0-9]|3[01])$' or period_arg not in ('week','month','quarter') then raise check_violation; end if;
  start_arg:=date_trunc(period_arg,coalesce(day_text::date,today)::timestamp)::date;
  if op='save' then
    owner_arg:=nullif(cmd->>'owner','')::uuid; team_arg:=nullif(cmd->>'team','');
    if (case when owner_arg is not null then people @> jsonb_build_array(jsonb_build_object('id',owner_arg)) else groups ? team_arg end
      and (cmd->>'measure'<>'revenue' or perms ? 'revenue')) is not true then raise insufficient_privilege; end if;
    insert into private.crm_targets(workspace_id,period,starts_on,measure,owner,team,amount,currency,note)
      values(wid,period_arg,start_arg,cmd->>'measure',owner_arg,team_arg,(cmd->>'amount')::numeric,
        case when cmd->>'measure'='revenue' then upper(cmd->>'currency') end,nullif(btrim(cmd->>'note'),''))
      on conflict(workspace_id,period,starts_on,measure,coalesce(owner::text,''),coalesce(team,''),coalesce(currency,''))
      do update set amount=excluded.amount,note=excluded.note;
    return '{}';
  elsif op is distinct from 'data' then raise check_violation; end if;
  -- Without a period: every target that runs today.
  return jsonb_build_object('period',period_arg,'start',start_arg,'zone',zone_name,'canManage',manage,
    'revenue',perms ? 'revenue','people',people,'groups',groups,
    'rows',coalesce((
      with mine as materialized (
        select t.*,tstzrange(starts_on::timestamp at time zone zone_name,ends_on::timestamp at time zone zone_name,'[)') span from private.crm_targets t
        where workspace_id=wid and case when period_arg is null then today>=starts_on and today<ends_on else period=period_arg and starts_on=start_arg end
          and (t.owner=actor or (case when totals then t.team is not null else every or groups ? team or people @> jsonb_build_array(jsonb_build_object('id',t.owner)) end
            and (measure<>'revenue' or perms ? 'revenue')))
      ), reach as materialized (
        select tstzrange(min(lower(span)),max(upper(span)),'[)') span,bool_or(measure='calls') calls from mine having count(*)>0
      ), done as materialized (
        -- Credit stays with the person who completed the milestone. A group is credited through the lead's current group.
        select a.credited_to agent,l.team,case a.kind when 'call' then 'calls' when 'meeting held' then 'held' when 'qualified' then 'qualified' else 'handoffs' end measure,
          case a.kind when 'call' then a.id::text when 'meeting held' then coalesce(a.event->>'task',a.id::text) else a.lead_id::text end item,
          a.occurred_at stamp,null::text currency,null::numeric amount
        from reach r join private.crm_activity_log a on a.workspace_id=wid and r.span @> a.occurred_at
          and (a.kind in ('qualified','meeting held','accept','handoff') or (r.calls and a.kind='call')) join public.crm_leads l on l.workspace_id=wid and l.id=a.lead_id
        union all
        select d.closed_by,l.team,'won',d.id::text,d.closed_at,d.currency,d.amount from reach r join private.crm_deals d on d.workspace_id=wid and d.stage='won' and r.span @> d.closed_at
          join public.crm_leads l on l.workspace_id=wid and l.id=d.lead_id
      )
      select jsonb_agg(jsonb_build_object('id',t.id,'owner',t.owner,'team',t.team,'mine',t.owner=actor,'period',t.period,'start',t.starts_on,
        'name',coalesce(t.team,(select x->>'name' from jsonb_array_elements(people) x where x->>'id'=t.owner::text),'Former member'),
        'measure',t.measure,'amount',t.amount,'currency',t.currency,'note',t.note,'actual',r.actual,'left',w.days,
        'elapsed',case when w.total=0 then (today>=t.ends_on)::int else round(1-w.days::numeric/w.total,3) end)
        order by t.team nulls last,t.owner,t.ends_on,t.measure)
      from mine t cross join lateral (
        select coalesce(case when t.measure='revenue' then sum(d.amount) filter(where d.currency=t.currency) else count(distinct d.item) end,0) actual
        from done d where d.measure=case when t.measure='revenue' then 'won' else t.measure end and t.span @> d.stamp
          and case when t.owner is not null then agent=t.owner else team=t.team end
      ) r cross join lateral (select private.crm_work_days(greatest(today,t.starts_on),t.ends_on,cfg) days,private.crm_work_days(t.starts_on,t.ends_on,cfg) total) w),'[]'));
end $$;

-- 4. The report.
create or replace function private.crm_report(wid uuid,filter jsonb,download boolean) returns jsonb language plpgsql security definer set search_path='' set plan_cache_mode='force_custom_plan' as $$
declare
  actor uuid:=auth.uid(); v jsonb:=private.crm_context(wid); perms jsonb:=v->'permissions';
  -- A role that sees no leads gets teams instead of people. Sales see the money of their own deals.
  names boolean:=v->>'scope'<>'none'; own boolean:=v->>'scope'='assigned'; money boolean:=coalesce(perms ? 'revenue' or (v->>'scope'='assigned' and perms ? 'edit'),false);
  cfg jsonb; zone_name text; opens_at time; closes_at time; span tstzrange; prior tstzrange; ends timestamptz; by_arg text; pipes jsonb;
  f_team text:=nullif(filter->>'team',''); f_source text:=private.crm_source_key(nullif(filter->>'source',''));
  f_pipe text:=nullif(filter->>'pipeline',''); result jsonb;
  -- The same list as lossReasons in the portal. Another reason is typed by hand and can hold a name.
  reasons text[]:=array['Opted our rival','Price is too high','Junk Lead','Not interested','No requirement','Need only in future','Product not satisfying','No proper follow-up','Appointment missed'];
begin
  if (perms ? 'reports') is not true or (download and not perms ? 'export') then raise insufficient_privilege; end if;
  by_arg:=coalesce(nullif(filter->>'by',''),'source');
  if (jsonb_typeof(filter)='object' and filter-array['period','by','team','source','pipeline']='{}'::jsonb
    and by_arg in ('source','campaign','pipeline','stage','team')) is not true then raise check_violation; end if;
  cfg:=private.crm_routing_config(wid); zone_name:=coalesce(cfg->>'zone','Africa/Cairo'); pipes:=private.crm_rules(wid)->'pipelines';
  opens_at:=(cfg->>'opens')::time; closes_at:=(cfg->>'closes')::time;
  span:=coalesce(private.crm_span(filter->>'period',zone_name),tstzrange(null,null));
  ends:=least(upper(span),now());
  if lower(span)<ends then prior:=tstzrange(lower(span)-(ends-lower(span)),lower(span),'[)'); end if;
  if download and not private.consume_budget(auth.uid(),wid,'export') then raise sqlstate 'PT429'; end if;
  if download then
    insert into private.crm_history(workspace_id,actor,kind,subject)
      values(wid,actor,'Report export',left(coalesce(nullif(filter->>'period',''),'All time')||' by '||by_arg,200));
  end if;

  with visible as materialized (
    select l.id,l.source,t.name team,l.pipeline,l.stage,l.received_at,l.qualified_at,l.handoff_at,l.owner_id,l.closed,l.assigned_at,l.attempt,l.connected,l.person_id,
      (f_team is null or t.name=f_team) and (f_source is null or private.crm_source_key(l.source)=f_source)
        and (f_pipe is null or l.pipeline=f_pipe) picked,span @> l.received_at as now,coalesce(prior @> l.received_at,false) as was
    from public.crm_lead_records l join private.teams t on t.workspace_id=wid and t.id=l.team_id
    where l.workspace_id=wid and l.deleted_at is null and l.pipeline is not null and (v->>'scope' in ('none','workspace') or private.crm_visible(v,actor,l.owner_id,t.name))
  ), offers as materialized (
    select d.lead_id id,case when d.stage in ('won','lost') then d.stage else 'open' end state,d.closed_at stamp,d.currency,d.amount,d.reason,
      d.closed_at is null or span @> d.closed_at as now
    from private.crm_deals d join visible l on l.id=d.lead_id and l.picked where d.workspace_id=wid and (d.stage not in ('won','lost')
      or (d.closed_at is not null and (span @> d.closed_at or prior @> d.closed_at))
      -- A win without a closing date still counts when no period is chosen.
      or (d.closed_at is null and lower(span) is null and upper(span) is null))
  ), wins as materialized (select * from offers where state='won'
  ), events as materialized (
    select l.id,e.measure,e.stamp,e.stamp is null or span @> e.stamp as now
    from visible l cross join lateral (values('inquiries',l.received_at),('qualified',l.qualified_at),
      ('handoffs',l.handoff_at)) e(measure,stamp)
    -- Postgres can treat an unbounded range as containing null, so missing dates are excluded first.
    where l.picked and e.stamp is not null and (span @> e.stamp or prior @> e.stamp)
    union all select id,'won',stamp,wins.now from wins
  ), facts as materialized (
    select l.*,e.inquiries,e.qualified,e.handoffs,e.won_now from (
      select id,bool_or(measure='inquiries') inquiries,bool_or(measure='qualified') qualified,bool_or(measure='handoffs') handoffs,
        count(*) filter(where measure='won') won_now from events where events.now group by 1) e join visible l using(id)
  ), labelled as (
    select f.*,coalesce(case by_arg when 'source' then nullif(btrim(f.source),'') when 'team' then f.team
      when 'pipeline' then (select x->>'name' from jsonb_array_elements(pipes) x where x->>'id'=f.pipeline)
      when 'stage' then (select case when jsonb_array_length(pipes)>1 then x->>'name'||' · ' else '' end||(s->>'name')
        from jsonb_array_elements(pipes) x,jsonb_array_elements(x->'stages') s where x->>'id'=f.pipeline and s->>'id'=f.stage)
      when 'campaign' then coalesce((select nullif(btrim(r.attribution->>'campaign'),'') from private.crm_routes r
          where r.workspace_id=wid and r.lead_id=f.id),
        (select nullif(btrim(a.event->>'campaign'),'') from private.crm_activity_log a where a.workspace_id=wid and a.lead_id=f.id
          and a.kind in ('create','intake','import') order by a.occurred_at,a.id limit 1),'No campaign')
      end,'Unspecified') label from facts f
  ), amounts as (
    select f.label,w.currency,sum(w.amount) amount from labelled f join wins w on w.id=f.id and w.now where money and w.currency is not null group by 1,2
  ), breakdown as (
    select label,count(*) filter(where inquiries) inquiries,count(*) filter(where qualified) qualified,
      count(*) filter(where handoffs) handoffs,sum(won_now) won from labelled group by 1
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
  ), workdays as materialized (
    -- Working minutes before each day, so the time between two moments is one subtraction instead of a walk over the days.
    select d::date d,work,coalesce(sum(case when work then extract(epoch from closes_at-opens_at)/60 else 0 end) over(order by d rows between unbounded preceding and 1 preceding),0) so_far
    from generate_series((select min(assigned_at) at time zone zone_name from visible where picked)::date,(now() at time zone zone_name)::date,interval '1 day') d
      cross join lateral (select cfg->'days' @> to_jsonb(extract(isodow from d)::int) and not cfg->'holidays' ? to_char(d,'YYYY-MM-DD') work) w
  ), replies as materialized (
    -- The first attempt and the first real contact with a lead, in working minutes after its person got it.
    select l.id,l.team,r.first,span @> r.stamp as now,z.so_far+case when z.work then extract(epoch from least(greatest(r.at::time,opens_at),closes_at)-opens_at)/60 else 0 end
      -a.so_far-case when a.work then extract(epoch from least(greatest(r.start::time,opens_at),closes_at)-opens_at)/60 else 0 end minutes
    from visible l cross join lateral (select x.*,x.stamp at time zone zone_name at,l.assigned_at at time zone zone_name start from (values(true,l.attempt),(false,l.connected)) x(first,stamp)) r
      join workdays a on a.d=r.start::date join workdays z on z.d=r.at::date
    where l.picked and r.stamp>=l.assigned_at and (span @> r.stamp or prior @> r.stamp)
  ), done as materialized (
    -- Personal historical credit is the sole exception to current lead visibility.
    -- No customer, attribution, deal or record identifiers cross this boundary.
    select a.credited_to agent,l.team,a.kind,a.lead_id,a.occurred_at,a.id,a.event->>'outcome' outcome,
      case a.kind when 'won' then coalesce(a.event->>'deal',a.lead_id::text) when 'meeting held' then coalesce(a.event->>'task',a.id::text) else a.lead_id::text end item
    from private.crm_activity a left join visible l on l.id=a.lead_id and l.picked
    where a.workspace_id=wid and span @> a.occurred_at and a.kind in ('call','whatsapp','qualified','meeting held','accept','handoff','won')
      and (l.id is not null or (names and a.credited_to=actor and num_nonnulls(f_team,f_source,f_pipe)=0)) and (not own or a.credited_to=actor)
  ), firsts as (
    -- A first attempt inside the period is also the first one we find there, and so is a first contact.
    select distinct on (d.lead_id,x.first) d.lead_id,x.first,d.agent from done d cross join (values(true),(false)) x(first)
    where case when d.kind='call' then x.first or d.outcome<>'No answer' when d.kind='whatsapp' then d.outcome=case when x.first then 'Sent' else 'Reply' end else false end
    order by d.lead_id,x.first,d.occurred_at,d.id
  ), parts as (
    select case when names then owner_id::text else team end who,'open' part,null::text item,null::numeric minutes from visible where picked and closed is null
    union all
    -- Leads with a late follow-up, the same ones as on Today.
    select case when names then l.owner_id::text else l.team end,'late',null,null from visible l join private.crm_people p on p.workspace_id=wid and p.id=l.person_id and not p.opt_out
      where l.picked and l.closed is null and exists(select from private.crm_tasks t where t.workspace_id=wid and t.lead_id=l.id and t.kind='followup' and t.state='scheduled' and t.due<=now())
    union all select case when names then agent::text else team end,case when kind in ('accept','handoff') then 'handoff' when outcome='No answer' then 'unanswered' else kind end,item,null
      from done where kind<>'whatsapp'
    union all select case when names then f.agent::text else r.team end,case when r.first then 'attempt' else 'contact' end,null,r.minutes
      from replies r left join firsts f on f.lead_id=r.id and f.first=r.first where r.now and (not names or f.agent is not null)
  ), work as (
    select who,count(*) filter(where part='open') as open,count(*) filter(where part='late') overdue,count(*) filter(where part in ('call','unanswered')) calls,
      count(*) filter(where part='call') answered,count(distinct item) filter(where part='meeting held') held,count(distinct item) filter(where part='qualified') qualified,
      count(distinct item) filter(where part='handoff') handoffs,count(distinct item) filter(where part='won') won,
      round(avg(minutes) filter(where part='attempt'),1) attempt,round(avg(minutes) filter(where part='contact'),1) contact
    from parts group by 1
  )
  select jsonb_build_object('zone',zone_name,'by',by_arg,'canExport',perms ? 'export','money',money,
    'from',(select (first_at at time zone zone_name)::date from edges),
    'to',(select ((last_at-interval '1 microsecond') at time zone zone_name)::date from edges),
    'unit',(select s.unit from step s),
    'totals',(select jsonb_build_object('inquiries',count(*) filter(where inquiries),'qualified',count(*) filter(where qualified),
      'handoffs',count(*) filter(where handoffs),'won',coalesce(sum(won_now),0)) from facts),
    'before',case when prior is not null then (select jsonb_build_object('inquiries',count(*) filter(where measure='inquiries'),
      'qualified',count(*) filter(where measure='qualified'),'handoffs',count(*) filter(where measure='handoffs'),
      'won',count(*) filter(where measure='won')) from events where prior @> stamp) end,
    -- The leads that arrived in the period, as they are now.
    'funnel',(select jsonb_build_object('now',jsonb_build_object('new',count(*) filter(where g.now),'contacted',count(connected) filter(where g.now),'qualified',count(qualified_at) filter(where g.now),
        'won',count(*) filter(where g.now and closed='won'),'lost',count(*) filter(where g.now and closed='lost')),
      'before',case when prior is not null then jsonb_build_object('new',count(*) filter(where was),'contacted',count(connected) filter(where was),'qualified',count(qualified_at) filter(where was),
        'won',count(*) filter(where was and closed='won'),'lost',count(*) filter(where was and closed='lost')) end) from visible g where picked),
    'speed',(select jsonb_build_object('attempt',round(avg(minutes) filter(where first and r.now),1),'contact',round(avg(minutes) filter(where not first and r.now),1),
      'before',jsonb_build_object('attempt',round(avg(minutes) filter(where first and not r.now),1),'contact',round(avg(minutes) filter(where not first and not r.now),1))) from replies r),
    'deals',(select jsonb_build_object('open',count(*) filter(where state='open'),'lost',count(*) filter(where state='lost' and o.now),
        'before',case when prior is not null then jsonb_build_object('lost',count(*) filter(where state='lost' and not o.now)) end) from offers o)
      ||jsonb_build_object('value',case when money then coalesce((select jsonb_agg(r) from (select currency,sum(amount) amount from offers where state='open' and currency is not null group by 1 order by 1) r),'[]') end,
        'average',case when money then coalesce((select jsonb_agg(r) from (select currency,round(avg(amount),2) amount from wins where wins.now and currency is not null group by 1 order by 1) r),'[]') end,
        'reasons',coalesce((select jsonb_agg(r) from (select coalesce(case when names or reason=any(reasons) then reason else 'Other' end,'No reason given') reason,count(*) count
          from offers where state='lost' and offers.now group by 1 order by 2 desc,1 limit 10) r),'[]')),
    'work',jsonb_build_object('by',case when names then 'person' else 'team' end,'rows',coalesce((select jsonb_agg((to_jsonb(w)-'who')||jsonb_build_object('id',case when names then who end,
      'label',case when who is null then 'Unassigned' when not names then who when s.name is null or s.name like '%@%' or s.name=who then 'Agent '||left(who,6) else s.name end)
      order by w.won desc,w.qualified desc,w.calls desc,s.name,who) from work w left join private.crm_staff(wid) s on names and s.id::text=who),'[]')),
    'revenue',case when money then coalesce((select jsonb_agg(r) from (select currency,sum(amount) amount from wins
      where wins.now and currency is not null group by 1 order by 1) r),'[]') end,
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
  return result;
end $$;

revoke all on function private.crm_risk(timestamptz,timestamptz,timestamptz,timestamptz,timestamptz,timestamptz,timestamptz,timestamptz),
  private.crm_risk_limits(uuid),private.crm_lead_risk(uuid,uuid,jsonb),private.crm_work_days(date,date,jsonb) from public,anon,authenticated,service_role;
drop function pg_temp.patch(regprocedure,text,text);
notify pgrst,'reload schema';
