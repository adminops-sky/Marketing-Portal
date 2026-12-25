set local lock_timeout='4s';

-- One paged, filtered read for every sales screen. crm_desk remains for older clients.
create index crm_received on public.crm_lead_records(workspace_id,received_at desc,id) where deleted_at is null;
create index crm_active_tasks on private.crm_tasks(workspace_id,lead_id) where state in ('scheduled','held');
create index crm_author_activity on private.crm_activity_log(workspace_id,author_id,lead_id,occurred_at);

-- Personal filters only. They store criteria, never results, so access is checked on every use.
create table private.crm_saved_filters(
  workspace_id uuid references public.workspaces on delete cascade,
  id uuid default gen_random_uuid(), actor uuid not null references auth.users on delete cascade,
  page text not null, name text not null check(length(name) between 1 and 60),
  filter jsonb not null, primary key(workspace_id,id)
);
create unique index crm_saved_names on private.crm_saved_filters(workspace_id,actor,page,lower(name));
create index crm_saved_actor on private.crm_saved_filters(actor);
alter table private.crm_saved_filters enable row level security;
revoke all on private.crm_saved_filters from public,anon,authenticated,service_role;

-- "2026-01-01..2026-01-31" in workspace dates, inclusive. Either side can be blank.
-- Named periods stay relative, so a saved filter keeps its meaning tomorrow.
create function private.crm_span(value text,zone_name text) returns tstzrange
language plpgsql stable set search_path='' as $$
declare today date:=(now() at time zone zone_name)::date; first_day date; last_day date;
begin
  if coalesce(value,'') in ('','..') then return null; end if;
  select f,l into first_day,last_day from (values('today',today,today),('yesterday',today-1,today-1),('last7',today-6,today),
    ('last30',today-29,today),('next7',today,today+6),
    ('month',date_trunc('month',today)::date,(date_trunc('month',today)+interval '1 month')::date-1)) p(name,f,l) where name=value;
  if found then return tstzrange(first_day::timestamp at time zone zone_name,(last_day+1)::timestamp at time zone zone_name,'[)'); end if;
  if value !~ '^([0-9]{4}-[0-9]{2}-[0-9]{2})?[.][.]([0-9]{4}-[0-9]{2}-[0-9]{2})?$' then raise check_violation; end if;
  return tstzrange(nullif(split_part(value,'..',1),'')::date::timestamp at time zone zone_name,
    (nullif(split_part(value,'..',2),'')::date+1)::timestamp at time zone zone_name,'[)');
end $$;

-- Latest assignment whose working-hours deadline has passed. Deadlines never decrease as
-- assignments get later, so one search replaces a calendar walk for every lead.
create function private.crm_due_cutoff(stamp timestamptz,cfg jsonb) returns timestamptz
language plpgsql stable set search_path='' as $$
declare lo timestamptz; hi timestamptz:=stamp; mid timestamptz; gap interval:=interval '60 days';
begin
  loop
    lo:=stamp-gap;
    exit when private.crm_review_due(lo,cfg)<=stamp;
    if gap>interval '7200 days' then return '-infinity'; end if;
    gap:=gap*2;
  end loop;
  while hi-lo>interval '1 second' loop
    mid:=lo+(hi-lo)/2;
    if private.crm_review_due(mid,cfg)<=stamp then lo:=mid; else hi:=mid; end if;
  end loop;
  return lo;
end $$;

-- "Web", "website" and "Demo · Website" are one source when filtering.
create function private.crm_source_key(value text) returns text
language sql immutable set search_path='' as $$
  select case when k in ('web','website') then 'website' else k end
  from (select regexp_replace(lower(btrim(value)),'^demo · ','') k) x
$$;

create function private.crm_filter_valid(filter jsonb) returns boolean
language sql immutable set search_path='' as $$
  select jsonb_typeof(filter)='object' and filter - array['q','team','pipeline','stage','source','owner','state','view',
      'reason','month','received','assigned','activity','quiet','meeting','qualified','expected','closed']='{}'::jsonb
    and not exists(select from jsonb_each(filter) e where jsonb_typeof(e.value)<>'string' or length(e.value#>>'{}')>200)
$$;

-- Filters change which plan is best. A cached generic plan made pooled connections about 70 times slower.
create function private.crm_find(wid uuid,section text,filter jsonb,page_index int)
returns jsonb language plpgsql stable security definer set search_path='' set plan_cache_mode='force_custom_plan' as $$
declare
  v jsonb:=private.crm_context(wid); p jsonb:=v->'permissions'; actor uuid:=auth.uid();
  every boolean:=v->>'scope'='workspace'; contacts boolean:=coalesce(p ? 'contacts',false);
  routing jsonb:=private.crm_routing_config(wid); rules jsonb:=private.crm_rules(wid);
  zone_name text:=coalesce(routing->>'zone','Africa/Cairo');
  today timestamptz:=(now() at time zone zone_name)::date::timestamp at time zone zone_name;
  tomorrow timestamptz:=((now() at time zone zone_name)::date+1)::timestamp at time zone zone_name;
  trend_from timestamptz:=((now() at time zone zone_name)::date-29)::timestamp at time zone zone_name;
  f_q text; f_phone text; f_team text; f_pipe text; f_stage text; f_source text; f_owner text; f_state text; f_view text; f_reason text;
  s_received tstzrange; s_assigned tstzrange; s_activity tstzrange; s_quiet tstzrange; s_meeting tstzrange;
  s_qualified tstzrange; s_expected tstzrange; s_closed tstzrange; month_from timestamptz; month_to timestamptz;
  attempt_cfg jsonb; contact_cfg jsonb; attempt_late timestamptz; contact_late timestamptz;
  a_from timestamptz; a_to timestamptz; c_from timestamptz; c_to timestamptz; first_month date;
  needed jsonb; selected uuid[]; summary jsonb; page_size int:=50;
begin
  if v is null or v->>'scope'='none' then raise insufficient_privilege; end if;
  if (section in ('crmLeads','crmToday','crmTeamToday','crmCustomers','crmPipeline','crmCalendar','crmFollowUps','crmMeetings','crmDeals')
    and page_index between 0 and 1000000 and private.crm_filter_valid(filter)) is not true then raise check_violation; end if;
  if section='crmCustomers' and not contacts then raise insufficient_privilege; end if;
  select jsonb_object_agg(key,btrim(value)) into filter from jsonb_each_text(filter) where btrim(value)<>'';
  filter:=coalesce(filter,'{}');
  f_q:=lower(filter->>'q'); f_team:=filter->>'team'; f_stage:=filter->>'stage'; f_source:=private.crm_source_key(filter->>'source');
  f_owner:=filter->>'owner'; f_state:=filter->>'state'; f_view:=filter->>'view'; f_reason:=lower(filter->>'reason');
  f_pipe:=filter->>'pipeline';
  if f_q ~ '^[+0-9 ()-]+$' then f_phone:=nullif(regexp_replace(f_q,'[ ()-]','','g'),''); end if;
  if f_state not in ('open','won','lost','handoff') or f_owner !~ '^(me|none|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})$'
    or f_view not in ('unassigned','transfers','reviews','new','attempt','contact','untouched','untouched_me','no_next',
      'whatsapp','missing','overdue','followups','meetings','attendance','feedback') then raise check_violation; end if;
  if section='crmPipeline' and not exists(select from jsonb_array_elements(rules->'pipelines') x where x->>'id'=f_pipe) then
    f_pipe:=rules#>>'{pipelines,0,id}'; end if;
  s_received:=private.crm_span(filter->>'received',zone_name); s_assigned:=private.crm_span(filter->>'assigned',zone_name);
  s_activity:=private.crm_span(filter->>'activity',zone_name); s_meeting:=private.crm_span(filter->>'meeting',zone_name);
  s_qualified:=private.crm_span(filter->>'qualified',zone_name); s_expected:=private.crm_span(filter->>'expected',zone_name);
  s_closed:=private.crm_span(filter->>'closed',zone_name); s_quiet:=private.crm_span((filter->>'quiet')||'..',zone_name);

  attempt_cfg:=routing||jsonb_build_object('minutes',rules->'attemptMinutes');
  contact_cfg:=routing||jsonb_build_object('minutes',rules->'contactMinutes');
  attempt_late:=private.crm_due_cutoff(now(),attempt_cfg); contact_late:=private.crm_due_cutoff(now(),contact_cfg);
  if section='crmCalendar' then
    if filter->>'month' !~ '^[1-9][0-9]{3}-(0[1-9]|1[012])$' then raise check_violation; end if;
    first_month:=coalesce((filter->>'month')||'-01',to_char(now() at time zone zone_name,'YYYY-MM-01'))::date;
    month_from:=first_month::timestamp at time zone zone_name;
    month_to:=(first_month+interval '1 month') at time zone zone_name;
    a_from:=private.crm_due_cutoff(month_from,attempt_cfg); a_to:=private.crm_due_cutoff(month_to,attempt_cfg);
    c_from:=private.crm_due_cutoff(month_from,contact_cfg); c_to:=private.crm_due_cutoff(month_to,contact_cfg);
  end if;
  -- Required answers this viewer can read, with the pipeline that needs each one.
  select jsonb_agg(jsonb_build_object('f',f,'pipe',s.pipe)) into needed
  from jsonb_array_elements(rules->'fields') f cross join lateral (
    select null::text pipe where coalesce((f->>'required')::boolean,false)
    union select pl->>'id' from jsonb_array_elements(rules->'pipelines') pl,jsonb_array_elements(pl->'stages') st
      where st->'required' ? (f->>'id')
  ) s where not coalesce((f->>'archived')::boolean,false) and private.crm_field_allowed(f,v,false);

  with tasks as materialized (
    select t.lead_id,min(due) filter(where state='scheduled') next_due,
      min(due) filter(where kind='followup') follow_due,min(due) filter(where kind='meeting') meet_due,
      coalesce(bool_or(state='held'),false) feedback,
      coalesce(bool_or(kind='meeting' and state='scheduled' and coalesce(ends,due)<=now()),false) attendance,
      coalesce(bool_or(kind='followup' and due<=now()),false) follow_late,
      coalesce(bool_or(kind='followup' and due>=today and due<tomorrow),false) follow_today,
      coalesce(bool_or(kind='meeting' and state='scheduled' and due>=today and due<tomorrow),false) meet_today,
      coalesce(bool_or(kind='meeting' and s_meeting @> due),false) meet_match,
      min(due) filter(where due>=month_from and due<month_to) month_due
    from private.crm_tasks t where t.workspace_id=wid and state in ('scheduled','held') group by 1
  ), visible as materialized (
    select l.id,l.received_at,l.team,l.source,l.interest,l.owner_id,l.pending
    from public.crm_leads l where l.workspace_id=wid and (every or private.crm_visible(v,actor,l.owner_id,l.team))
      and (section<>'crmToday' or l.owner_id=actor)
  ), base as (
    select l.*,j.pipeline,j.stage,j.closed,j.person_id,j.review,j.assigned_at,j.qualified_at,j.handoff_at,j.whatsapp_pending_at,
      j.deal,c.customer_since,t.feedback,t.attendance,t.follow_late,t.follow_today,t.meet_today,t.next_due,t.month_due,
      t.follow_due,t.meet_due,t.lead_id is not null tasked,
      j.lead_id is not null and j.closed is null as open,
      j.lead_id is not null and j.closed is null and not c.opt_out as active,
      j.closed is null and not c.opt_out and not j.historical and l.owner_id is not null and j.assigned_at is not null
        and j.attempt is null as needs_attempt,
      j.closed is null and not c.opt_out and not j.historical and l.owner_id is not null and j.assigned_at is not null
        and j.connected is null as needs_contact,
      j.closed is null and j.attempt is null and j.connected is null and j.lead_id is not null as untouched
    from visible l left join private.crm_journeys j on j.workspace_id=wid and j.lead_id=l.id
    left join private.crm_people c on c.workspace_id=wid and c.id=j.person_id
    left join tasks t on t.lead_id=l.id
    where (f_team is null or l.team=f_team) and (f_source is null or private.crm_source_key(l.source)=f_source)
      and (f_owner is null or case f_owner when 'me' then l.owner_id=actor when 'none' then l.owner_id is null
        else l.owner_id::text=f_owner end)
      and (f_pipe is null or j.pipeline=f_pipe)
      and (f_state is null or coalesce(j.closed,'open')=f_state)
      and (s_received is null or s_received @> l.received_at)
      and (s_assigned is null or s_assigned @> j.assigned_at)
      and (s_qualified is null or s_qualified @> j.qualified_at)
      and (s_meeting is null or t.meet_match or exists(select from private.crm_tasks m where m.workspace_id=wid
        and m.lead_id=l.id and m.kind='meeting' and s_meeting @> m.due))
      and (s_activity is null or exists(select from private.crm_activity_log a where a.workspace_id=wid and a.lead_id=l.id
        and s_activity @> a.occurred_at))
      and (s_quiet is null or not exists(select from private.crm_activity_log a where a.workspace_id=wid and a.lead_id=l.id
        and s_quiet @> a.occurred_at))
      and (f_q is null or strpos(lower(l.interest),f_q)>0 or strpos(lower(l.source),f_q)>0 or strpos(lower(l.team),f_q)>0
        or (contacts and (strpos(lower(c.name),f_q)>0 or strpos(c.phone,f_phone)>0)))
      -- Deal criteria follow the same rule as the deal projection.
      and ((section<>'crmDeals' and f_reason is null and s_expected is null and s_closed is null) or (
        (j.deal is not null or j.closed in ('won','lost'))
        and (p ? 'revenue' or (p ? 'edit' and (l.owner_id=actor or p ? 'edit_team')))
        and (f_reason is null or strpos(lower(j.deal->>'reason'),f_reason)>0)
        and (s_expected is null or s_expected @> ((j.deal->>'expected')::date::timestamp at time zone zone_name))
        and (s_closed is null or (j.closed is not null and s_closed @> (j.deal->>'actual')::timestamptz))))
      and case section
        when 'crmToday' then j.closed is null or t.lead_id is not null
        when 'crmTeamToday' then j.closed is null or t.lead_id is not null
        when 'crmCustomers' then c.customer_since is not null
        when 'crmPipeline' then j.closed is null
        when 'crmFollowUps' then j.closed is null and not c.opt_out and t.follow_due is not null
        when 'crmMeetings' then t.meet_due is not null
        else true end
  ), matching as materialized (
    select b.id,b.received_at,b.source,b.person_id,b.customer_since,b.pipeline,b.stage,b.closed,b.qualified_at,b.handoff_at,
      case when section='crmDeals' then b.deal end deal,b.follow_due,b.meet_due,
      coalesce(b.review='pending',false) reviews,b.owner_id is null and b.closed is null unassigned,
      b.owner_id is not null and b.pending transfers,b.received_at>=today as new,
      coalesce(b.needs_attempt,false) attempt,coalesce(b.needs_contact,false) contact,b.untouched,
      b.untouched is not null and b.owner_id is not distinct from actor and b.open and not exists(
        select from private.crm_activity_log a where a.workspace_id=wid and a.author_id=actor and a.lead_id=b.id
          and a.occurred_at>=coalesce(b.assigned_at,b.received_at) and a.kind not in ('create','import','intake')) untouched_me,
      coalesce(b.active,false) and b.next_due is null no_next,
      b.whatsapp_pending_at is not null and b.closed is null whatsapp,
      b.open and (b.interest='Interest pending' or (needed is not null and exists(
        select from private.crm_details d join private.crm_people c on c.workspace_id=wid and c.id=b.person_id,
          jsonb_array_elements(needed) n where d.workspace_id=wid and d.lead_id=b.id
          and coalesce(n->>'pipe',b.pipeline)=b.pipeline and private.crm_applies(n->'f',d.fields||c.answers)
          and btrim(coalesce((d.fields||c.answers)->>(n#>>'{f,id}'),'')) in ('','[]')))) missing,
      coalesce(b.active and b.follow_late,false) or coalesce(b.attendance,false) or coalesce(b.feedback,false)
        or coalesce(b.needs_attempt and b.assigned_at<=attempt_late,false)
        or coalesce(b.needs_contact and b.assigned_at<=contact_late,false) overdue,
      coalesce(b.active and b.follow_today,false) followups,coalesce(b.meet_today,false) meetings,
      coalesce(b.attendance,false) attendance,coalesce(b.feedback,false) feedback,
      least(b.next_due,case when b.needs_attempt or b.needs_contact then b.assigned_at end) act_by,
      least(b.month_due,case when (b.needs_attempt and b.assigned_at>a_from and b.assigned_at<=a_to)
        or (b.needs_contact and b.assigned_at>c_from and b.assigned_at<=c_to) then greatest(b.assigned_at,month_from) end) in_month
    from base b
  ), shown as materialized (
    select m.* from matching m where (f_stage is null or m.stage=f_stage) and (section<>'crmCalendar' or m.in_month is not null)
      and case f_view when 'unassigned' then unassigned when 'transfers' then transfers when 'reviews' then reviews
        when 'new' then m.new when 'attempt' then attempt when 'contact' then contact when 'untouched' then untouched
        when 'untouched_me' then untouched_me when 'no_next' then no_next when 'whatsapp' then whatsapp
        when 'missing' then missing when 'overdue' then overdue when 'followups' then followups when 'meetings' then meetings
        when 'attendance' then attendance when 'feedback' then feedback else true end
  ), chosen as (
    select id,row_number() over(order by customer_since desc,person_id,received_at desc,id) n from shown
      where section='crmCustomers' and person_id in (select person_id from shown group by person_id
        order by max(customer_since) desc,person_id limit page_size offset page_index*page_size)
    union all
    select id,n from (select id,row_number() over(partition by stage order by reviews desc,act_by nulls last,received_at desc,id) n
      from shown where section='crmPipeline') lanes where n<=25
    union all
    select id,n from (select id,row_number() over(order by in_month,id) n from shown where section='crmCalendar') dates where n<=400
    union all
    (select id,row_number() over(order by
        case when section in ('crmToday','crmTeamToday') then not reviews end,
        case when section in ('crmToday','crmTeamToday') then not overdue end,
        case section when 'crmToday' then act_by when 'crmTeamToday' then act_by when 'crmFollowUps' then follow_due
          when 'crmMeetings' then meet_due end nulls last,received_at desc,id) n
      from shown where section not in ('crmCustomers','crmPipeline','crmCalendar')
      order by n limit page_size offset page_index*page_size)
  ), trend as (
    select received_at stamp,'inquiries' measure,coalesce(nullif(btrim(source),''),'Unspecified') origin from matching
      where section in ('crmToday','crmTeamToday') and received_at between trend_from and now()
    union all
    select e.stamp,e.measure,null from matching m cross join lateral
      (values(m.qualified_at,'qualifications'),(m.handoff_at,'handoffs')) e(stamp,measure)
      where section in ('crmToday','crmTeamToday') and e.stamp between trend_from and now()
  )
  select array(select id from chosen order by n,id),jsonb_build_object(
    'total',(select case when section='crmCustomers' then count(distinct person_id) else count(*) end from shown),
    'teams',array(select distinct team from visible order by 1),
    'sources',array(select source from visible group by source order by count(*) desc,source limit 100),
    'views',(select jsonb_build_object('all',count(*),'unassigned',count(*) filter(where unassigned),
      'transfers',count(*) filter(where transfers),'reviews',count(*) filter(where reviews),'new',count(*) filter(where m.new),
      'attempt',count(*) filter(where attempt),'contact',count(*) filter(where contact),
      'untouched',count(*) filter(where untouched),'untouched_me',count(*) filter(where untouched_me),
      'no_next',count(*) filter(where no_next),'whatsapp',count(*) filter(where whatsapp),
      'missing',count(*) filter(where missing),'overdue',count(*) filter(where overdue),
      'followups',count(*) filter(where followups),'meetings',count(*) filter(where meetings),
      'attendance',count(*) filter(where attendance),'feedback',count(*) filter(where feedback)) from matching m),
    'stages',coalesce((select jsonb_agg(s) from (select pipeline,stage,count(*) count from matching
      where pipeline is not null group by 1,2) s),'[]'),
    'deals',case when section='crmDeals' then coalesce((select jsonb_agg(d) from (
      select coalesce(closed,'open') state,deal->>'currency' currency,count(*) count,sum((deal->>'value')::numeric) amount
      from shown group by 1,2 order by 1,2) d),'[]') end,
    'activity',coalesce((select jsonb_agg(t) from (select (stamp at time zone zone_name)::date as day,measure,origin source,
      count(*) count from trend group by 1,2,3) t),'[]')
  ) into selected,summary;

  return private.crm_sales_projection(wid,selected,section='crmTeamToday')||jsonb_build_object(
    'zone',zone_name,'whatsapp',coalesce((select jsonb_build_object('mode',mode,
      'sent',numbers @> '[{"sent":true}]','reply',numbers @> '[{"reply":true}]')
      from private.crm_wa_settings where workspace_id=wid),'{"mode":"manual","sent":false,"reply":false}'::jsonb),
    'listing',summary||jsonb_build_object('order',selected,'page',page_index,'size',page_size,'asOf',now(),
      'filter',filter||case when section='crmPipeline' then jsonb_build_object('pipeline',f_pipe)
        when section='crmCalendar' then jsonb_build_object('month',to_char(first_month,'YYYY-MM')) else '{}'::jsonb end,
      'saved',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name,'filter',f.filter) order by lower(name))
        from private.crm_saved_filters f where workspace_id=wid and f.actor=auth.uid() and page=section),'[]')));
end $$;

create function private.crm_saved(wid uuid,cmd jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare v jsonb:=private.crm_context(wid); uid uuid:=auth.uid();
begin
  if v is null or v->>'scope'='none' then raise insufficient_privilege; end if;
  if cmd->>'kind'='save' then
    if (cmd->>'page' in ('crmLeads','crmDeals') and private.crm_filter_valid(cmd->'filter') and cmd->'filter'<>'{}') is not true
      then raise check_violation; end if;
    perform pg_advisory_xact_lock(hashtextextended('crm-filters/'||wid||uid,0));
    if (select count(*) from private.crm_saved_filters where workspace_id=wid and actor=uid)>=50
      then raise check_violation using message='Delete a saved filter before adding another'; end if;
    insert into private.crm_saved_filters(workspace_id,actor,page,name,filter)
      values(wid,uid,cmd->>'page',btrim(cmd->>'name'),cmd->'filter')
      on conflict(workspace_id,actor,page,lower(name)) do update set name=excluded.name,filter=excluded.filter;
  elsif cmd->>'kind'='delete' then
    delete from private.crm_saved_filters where workspace_id=wid and actor=uid and id=(cmd->>'id')::uuid;
  else raise check_violation; end if;
end $$;

create function public.crm_find(wid uuid,section text,filter jsonb,page_index int) returns jsonb
language sql stable security invoker set search_path='' as $$select private.crm_find(wid,section,filter,page_index)$$;
create function public.crm_saved(wid uuid,cmd jsonb) returns void
language sql security invoker set search_path='' as $$select private.crm_saved(wid,cmd)$$;
revoke all on function private.crm_span(text,text),private.crm_due_cutoff(timestamptz,jsonb),private.crm_filter_valid(jsonb),
  private.crm_source_key(text),private.crm_find(uuid,text,jsonb,int),public.crm_find(uuid,text,jsonb,int),
  private.crm_saved(uuid,jsonb),public.crm_saved(uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function private.crm_find(uuid,text,jsonb,int),public.crm_find(uuid,text,jsonb,int),
  private.crm_saved(uuid,jsonb),public.crm_saved(uuid,jsonb) to authenticated;
