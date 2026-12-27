-- Phase 6: deals.
-- 1. A deal is its own record with a name, amount and stage. A lead can have several.
-- 2. The deal values that are on leads today become deals. The old value stays on the lead, unread, until the last phase.
-- 3. One command adds, changes, wins or loses a deal. Winning moves the lead to Done deal, as before.
-- 4. The deals page lists deals. Targets, reports and totals count and add up won deals.
set local lock_timeout='4s';

create function pg_temp.patch(fn regprocedure,before_text text,after_text text) returns void language plpgsql as $$
declare body text:=pg_get_functiondef(fn);
begin
  if (length(body)-length(replace(body,before_text,'')))/length(before_text)<>1 then raise exception '% changed near: %',fn,left(before_text,80); end if;
  execute replace(body,before_text,after_text);
end $$;

-- 1. Deals.
create function private.crm_deal_stages() returns jsonb language sql immutable set search_path='' as $$
  select '{"new":"New","analysis":"Needs Analysis","proposal":"Proposal Creation","presentation":"Proposal Presentation","negotiation":"Negotiation",
    "won":"Closed Won","lost":"Closed Lost"}'::jsonb
$$;
create table private.crm_deals(
  workspace_id uuid not null,
  id uuid not null default gen_random_uuid(),
  lead_id uuid not null,
  name text not null check(name=btrim(name) and length(name) between 1 and 200),
  amount numeric check(amount between 0 and 999999999999999.99),
  currency text check(currency ~ '^[A-Z]{3}$'),
  stage text not null default 'new' check(stage in ('new','analysis','proposal','presentation','negotiation','won','lost')),
  expected date,
  closed_at timestamptz,
  reason text,
  -- Who won or lost it. A win counts for this person.
  closed_by uuid,
  -- Set when the deal closed because its lead was lost: the stage to go back to if the lead is reopened.
  lost_from text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  primary key(workspace_id,id),
  foreign key(workspace_id,lead_id) references public.crm_lead_records(workspace_id,id) on delete cascade,
  check((amount is null)=(currency is null)),
  check(stage in ('won','lost') or (closed_at is null and lost_from is null))
);
create index crm_deals_lead on private.crm_deals(workspace_id,lead_id);
alter table private.crm_deals enable row level security;
alter table public.crm_lead_records add column lost_reason text;

-- 2. A deal needs a name, and the interest of the lead is the best one there is.
create function private.crm_deal_name(interest text) returns text language sql immutable set search_path='' as $$
  select coalesce(nullif(btrim(left(btrim(case when interest not in ('Interest pending','Customer record') then interest end),200)),''),'Deal')
$$;
-- Every value becomes a deal, and so does every won lead without one. A lost lead without a value never had a deal.
insert into private.crm_deals(workspace_id,lead_id,name,amount,currency,stage,expected,closed_at,reason,closed_by,lost_from,created_by,created_at)
  select l.workspace_id,l.id,private.crm_deal_name(l.interest),v.amount,case when v.amount is not null then l.deal->>'currency' end,coalesce(v.done,'new'),
    (l.deal->>'expected')::date,case when v.done is not null then (l.deal->>'actual')::timestamptz end,case when v.done='lost' then l.deal->>'reason' end,
    case when v.done is not null then (select a.credited_to from private.crm_activity_log a where a.workspace_id=l.workspace_id and a.lead_id=l.id and a.kind=v.done
      order by a.occurred_at desc,a.id limit 1) end,case when v.done='lost' then 'new' end,null,l.received_at
  from public.crm_lead_records l cross join lateral (select (l.deal->>'value')::numeric amount,case when l.closed in ('won','lost') then l.closed end done) v
  where v.amount is not null or l.closed='won';
update public.crm_lead_records set lost_reason=deal->>'reason' where closed='lost' and deal->>'reason' is not null;

-- 3. Adds a deal, or changes only what the request mentions.
create or replace function private.crm_save_deal(w private.crm_change,cmd jsonb) returns private.crm_change language plpgsql set search_path='' as $$
declare d private.crm_deals; old_stage text; goal text; names jsonb:=private.crm_deal_stages();
begin
  if w.pipe->>'goal'='handoff' then raise check_violation using message='This pipeline ends with a handoff, so its leads have no deals'; end if;
  if nullif(cmd->>'deal','') is not null then
    select * into d from private.crm_deals x where x.workspace_id=w.wid and x.lead_id=(w.lead).id and x.id=(cmd->>'deal')::uuid for update;
    if not found then raise insufficient_privilege; end if;
    if d.stage='won' then raise check_violation using message='This deal is already won, so it cannot change'; end if;
    old_stage:=d.stage;
  else
    if (select count(*) from private.crm_deals x where x.workspace_id=w.wid and x.lead_id=(w.lead).id)>=50 then
      raise check_violation using message='A lead can have up to 50 deals'; end if;
    d.id:=gen_random_uuid();
  end if;
  goal:=coalesce(nullif(cmd->>'stage',''),old_stage,'new');
  if cmd ? 'name' then d.name:=btrim(cmd->>'name'); end if;
  if cmd ? 'value' then
    if cmd->>'value'<>'' and (cmd->>'value' !~ '^[0-9]{1,14}([.][0-9]{1,2})?$' or coalesce(cmd->>'currency','') !~ '^[A-Z]{3}$') then
      raise check_violation using message='Enter a valid amount and three-letter currency'; end if;
    d.amount:=nullif(cmd->>'value','')::numeric; d.currency:=case when d.amount is not null then cmd->>'currency' end;
  end if;
  if cmd ? 'expected' then d.expected:=nullif(cmd->>'expected','')::date; end if;
  if coalesce(length(d.name),0) not between 1 and 200 or not names ? goal or length(cmd->>'reason')>500 then
    raise check_violation using message='Check the name, stage and reason of the deal'; end if;
  if goal='won' then
    if d.amount is null then raise check_violation using message='Enter the amount to close this deal as won'; end if;
    if (w.lead).qualified_at is null and (coalesce(w.pipe->>'method',w.rules->>'method') in ('review','ai')
        or not private.crm_requirements(w.rules,w.pipe,'qualified',w.answers)) then
      raise check_violation using message='Qualify the lead before you close a deal as won'; end if;
    w.kind:='won';
    -- A later win leaves the lead where the first one put it.
    if (w.lead).closed is null then
      w.qualified:=(w.lead).qualified_at is null; w.lead.closed:='won';
      w.lead.stage:=case when w.pipe->'stages' @> '[{"id":"won"}]' then 'won' when w.qualified then 'qualified' else (w.lead).stage end;
    end if;
  elsif goal='lost' then
    if cmd ? 'reason' then d.reason:=btrim(cmd->>'reason'); end if;
    if coalesce(d.reason,'')='' then raise check_violation using message='Enter the reason why this deal was lost'; end if;
  end if;
  if goal<>'lost' then d.reason:=null; end if;
  if goal is distinct from old_stage then
    d.closed_at:=case when goal in ('won','lost') then w.at end; d.closed_by:=case when goal in ('won','lost') then w.actor end;
  end if;
  insert into private.crm_deals(workspace_id,id,lead_id,name,amount,currency,stage,expected,closed_at,reason,closed_by)
    values(w.wid,d.id,(w.lead).id,d.name,d.amount,d.currency,goal,d.expected,d.closed_at,d.reason,d.closed_by)
    on conflict(workspace_id,id) do update set name=excluded.name,amount=excluded.amount,currency=excluded.currency,stage=excluded.stage,
      expected=excluded.expected,closed_at=excluded.closed_at,reason=excluded.reason,closed_by=excluded.closed_by;
  w.event:=jsonb_build_object('deal',d.id,'name',d.name,'created',case when old_stage is null then true end,
    'from',case when old_stage<>goal then names->old_stage end,'stage',case when goal is distinct from old_stage then names->goal end,
    'value',d.amount,'currency',d.currency,'expected',d.expected,'reason',d.reason);
  return w;
end $$;

-- A lost lead takes its open deals with it, and reopening it brings those back.
create or replace function private.crm_change_stage(w private.crm_change,cmd jsonb) returns private.crm_change language plpgsql set search_path='' as $$
declare goal text:=cmd->>'stage'; method text:=coalesce(w.pipe->>'method',w.rules->>'method'); st jsonb; phase text;
begin
  select x into st from jsonb_array_elements(w.pipe->'stages') x where x->>'id'=goal;
  phase:=private.crm_phase(st);
  if goal='won' then raise check_violation using message='Close a deal as won to move the lead to this stage'; end if;
  if st is null or (w.lead).review='pending' or not private.crm_requirements(w.rules,w.pipe,goal,w.answers) then
    raise check_violation using message='Check required stage fields or qualification'; end if;
  w.event:=w.event||jsonb_build_object('stage',st->>'name','from',(select x->>'name' from jsonb_array_elements(w.pipe->'stages') x where x->>'id'=(w.lead).stage));
  if phase='unqualified' then
    w.lost:=(w.lead).closed is null;
    w.lead.closed:='lost'; w.lead.stage:=goal; w.lead.lost_reason:=coalesce(nullif(btrim(cmd->>'reason'),''),st->>'name');
    update private.crm_deals set lost_from=coalesce(lost_from,stage),stage='lost',reason=(w.lead).lost_reason,closed_at=coalesce(closed_at,w.at),closed_by=coalesce(closed_by,w.actor)
      where workspace_id=w.wid and lead_id=(w.lead).id and (stage not in ('won','lost') or lost_from is not null);
    if cmd->>'kind'='move' then w.event:=w.event||jsonb_build_object('reason',(w.lead).lost_reason); end if;
    return w;
  end if;
  if phase='qualified' and (w.lead).qualified_at is null then
    if method='ai' then raise check_violation using message='Review the qualification with the assistant first'; end if;
    if not private.crm_requirements(w.rules,w.pipe,'qualified',w.answers) then
      raise check_violation using message='Check required fields and qualification criteria'; end if;
  end if;
  if (w.lead).closed is not null then
    w.lead.closed:=null; w.lead.lost_reason:=null;
    update private.crm_deals set stage=lost_from,lost_from=null,reason=null,closed_at=null,closed_by=null
      where workspace_id=w.wid and lead_id=(w.lead).id and lost_from is not null;
  end if;
  if phase='qualified' and (w.lead).qualified_at is null and method='review' then
    w.lead.review:='pending'; w.lead.submitted_by:=w.actor;
    if cmd->>'kind'='move' then w.kind:='review requested'; end if;
  else
    w.qualified:=phase='qualified' and (w.lead).qualified_at is null;
    w.lead.stage:=goal;
  end if;
  return w;
end $$;

do $$ declare fn regprocedure:='private.crm_save_change(private.crm_change,text)'; begin
  perform pg_temp.patch(fn,$q$'lost',(w.lead).deal);$q$,$q$'lost',jsonb_build_object('reason',(w.lead).lost_reason));$q$);
  perform pg_temp.patch(fn,'deal=(w.lead).deal','lost_reason=(w.lead).lost_reason');
end $$;
do $$ declare fn regprocedure:='private.crm_journey_command(uuid,uuid,jsonb)'; begin
  perform pg_temp.patch(fn,$q$op in ('won','lost','deal')$q$,$q$op='deal'$q$);
  perform pg_temp.patch(fn,$q$is not null then 'move' else op end$q$,$q$is not null then 'move' when w.kind='won' then 'won' else op end$q$);
end $$;
-- The other deals of a won lead stay open for work.
select pg_temp.patch('private.crm_open_lead(private.crm_change,uuid,text)',$q$((w.lead).closed='lost' and op='move')$q$,$q$((w.lead).closed='lost' and op='move') and not ((w.lead).closed='won' and op='deal')$q$);
select pg_temp.patch('private.crm_routed_command(uuid,uuid,jsonb)',$q$op in ('won','lost','accept'$q$,$q$op in ('deal','accept'$q$);

-- The record and every list row show the deals to people who may see them.
do $$ declare fn regprocedure:='private.crm_project_record(uuid,uuid,uuid,text)'; begin
  perform pg_temp.patch(fn,'answers jsonb; events jsonb; tasks jsonb;','answers jsonb; events jsonb; tasks jsonb; money boolean;');
  perform pg_temp.patch(fn,$q$  return base||jsonb_build_object('deal',case when v->'permissions' ? 'revenue' or (v->'permissions' ? 'edit'
      and (actor=(base->>'owner_id')::uuid or v->'permissions' ? 'edit_team')) then j.deal end,
$q$,$q$  money:=v->'permissions' ? 'revenue' or (v->'permissions' ? 'edit' and (actor=(base->>'owner_id')::uuid or v->'permissions' ? 'edit_team'));
  return base||jsonb_build_object('lost_reason',case when money then (select l.lost_reason from public.crm_lead_records l where l.workspace_id=wid and l.id=lead) end,
    'deals',case when money then (select coalesce(jsonb_agg(jsonb_build_object('id',d.id,'name',d.name,'amount',d.amount,'currency',d.currency,'stage',d.stage,'expected',d.expected,
      'closed_at',d.closed_at,'reason',d.reason,'closed_by',d.closed_by) order by d.created_at desc,d.id),'[]') from private.crm_deals d where d.workspace_id=wid and d.lead_id=lead) end,
$q$);
end $$;

-- A returning customer goes to the person of the latest win.
select pg_temp.patch('private.crm_route(uuid,uuid,jsonb)',$q$(h.deal->>'actual')::timestamptz end$q$,
  $q$(select max(d.closed_at) from private.crm_deals d where d.workspace_id=wid and d.lead_id=h.lead_id and d.stage='won') end$q$);

-- An import brings its value as a deal.
do $$ declare fn regprocedure:='private.crm_ingest_row(uuid,text,text,boolean,jsonb,text,uuid)'; begin
  perform pg_temp.patch(fn,'attempt,connected,handoff_at,closed,deal)','attempt,connected,handoff_at,closed)');
  perform pg_temp.patch(fn,$q$            first_at,connected_at,handed,outcome,deal_arg);
$q$,$q$            first_at,connected_at,handed,outcome);
        if outcome='lost' and private.crm_phase(st)='unqualified' then
          update public.crm_lead_records set lost_reason=st->>'name' where workspace_id=wid and id=lid;
        end if;
        if deal_arg ? 'value' or outcome='won' then
          insert into private.crm_deals(workspace_id,lead_id,name,amount,currency,stage,closed_at,reason,closed_by,lost_from)
            values(wid,lid,private.crm_deal_name(interest_arg),(deal_arg->>'value')::numeric,deal_arg->>'currency',case when outcome in ('won','lost') then outcome else 'new' end,
              case when outcome in ('won','lost') then closed_at end,case when outcome='lost' and private.crm_phase(st)='unqualified' then st->>'name' end,
              case when outcome in ('won','lost') then owner_arg end,case when outcome='lost' then 'new' end);
        end if;
$q$);
end $$;

-- 4. The deals page. Lead filters find the leads, deal filters their deals.
select pg_temp.patch('private.crm_filter_valid(jsonb)',$q$'sourced_by','as']$q$,$q$'sourced_by','as','deal']$q$);
do $$ declare fn regprocedure:='private.crm_find(uuid,text,jsonb,integer)'; begin
  perform pg_temp.patch(fn,'summary jsonb; page_size int:=50;',$q$summary jsonb; page_size int:=50; f_deal text:=filter->>'deal'; f_board boolean:=coalesce(filter->>'as'='board',false);$q$);
  perform pg_temp.patch(fn,$q$'expected','-expected','actual','-actual') then$q$,$q$'expected','-expected','actual','-actual') or not private.crm_deal_stages() ? f_deal then$q$);
  perform pg_temp.patch(fn,$q$  ), visible as not materialized ($q$,$q$  ), offers as materialized (
    select d.*,case when d.stage in ('won','lost') then d.stage else 'open' end state from private.crm_deals d where d.workspace_id=wid
      and (section='crmDeals' or f_reason is not null or s_expected is not null or s_closed is not null or f_has && array['deals','no_deals'])
      and (f_reason is null or strpos(lower(d.reason),f_reason)>0)
      -- Postgres can treat an unbounded range as containing null, so missing dates are excluded first.
      and (s_expected is null or (d.expected is not null and s_expected @> (d.expected::timestamp at time zone zone_name)))
      and (s_closed is null or (d.closed_at is not null and s_closed @> d.closed_at))
  ), visible as not materialized ($q$);
  perform pg_temp.patch(fn,'l.whatsapp_pending_at,l.deal,l.historical,l.rating','l.whatsapp_pending_at,l.historical,l.rating');
  perform pg_temp.patch(fn,'l.qualified_at,l.handoff_at,l.whatsapp_pending_at,l.deal,l.historical) j','l.qualified_at,l.handoff_at,l.whatsapp_pending_at,l.historical) j');
  perform pg_temp.patch(fn,'      j.deal,c.customer_since,','      said.hit,c.customer_since,');
  perform pg_temp.patch(fn,$q$    cross join lateral (select j.deal->>'value' is not null
      and (p ? 'revenue' or (p ? 'edit' and (l.owner_id=actor or p ? 'edit_team'))) visible) deal
$q$,$q$    cross join lateral (select (p ? 'revenue' or (p ? 'edit' and (l.owner_id=actor or p ? 'edit_team'))) and l.id in (select lead_id from offers) visible) deal
    cross join lateral (select f_q is null or strpos(lower(l.interest),f_q)>0 or strpos(lower(l.source),f_q)>0 or strpos(lower(l.team),f_q)>0
      or (contacts and (strpos(lower(c.name),f_q)>0 or (strpos(c.phone,f_phone)>0 and (l.owner_id=actor or length(ltrim(f_phone,'+'))>=9)))) hit) said
$q$);
  perform pg_temp.patch(fn,$q$      and (f_state is null or gone or coalesce$q$,$q$      and (f_state is null or gone or section='crmDeals' or coalesce$q$);
  perform pg_temp.patch(fn,$q$      and (f_q is null or strpos(lower(l.interest),f_q)>0 or strpos(lower(l.source),f_q)>0 or strpos(lower(l.team),f_q)>0
        or (contacts and (strpos(lower(c.name),f_q)>0 or (strpos(c.phone,f_phone)>0 and (l.owner_id=actor or length(ltrim(f_phone,'+'))>=9)))))
      -- Deal criteria follow the same rule as the deal projection.
      and ((section<>'crmDeals' and f_reason is null and s_expected is null and s_closed is null) or (
        (j.deal is not null or j.closed in ('won','lost'))
        and (p ? 'revenue' or (p ? 'edit' and (l.owner_id=actor or p ? 'edit_team')))
        and (f_reason is null or strpos(lower(j.deal->>'reason'),f_reason)>0)
        and (s_expected is null or s_expected @> ((j.deal->>'expected')::date::timestamp at time zone zone_name))
        and (s_closed is null or (j.closed is not null and s_closed @> (j.deal->>'actual')::timestamptz))))
$q$,$q$      and (said.hit or (section='crmDeals' and l.id in (select lead_id from offers where strpos(lower(name),f_q)>0)))
      and ((section<>'crmDeals' and f_reason is null and s_expected is null and s_closed is null) or deal.visible)
$q$);
  perform pg_temp.patch(fn,$q$      case when section='crmDeals' then b.deal end deal,b.follow_due$q$,'      b.hit,b.follow_due');
  perform pg_temp.patch(fn,$q$  ), chosen as ($q$,$q$  ), deal_rows as materialized (
    select o.*,(f_deal is null or o.stage=f_deal) and (f_state is null or o.state=f_state) picked
    from shown m join offers o on o.lead_id=m.id where section='crmDeals' and (m.hit or strpos(lower(o.name),f_q)>0)
  ), deal_page as materialized (
    -- The board takes the first 25 of every stage: the ones that close soonest, or closed last.
    select * from (select d.*,row_number() over(partition by case when f_board then stage end order by
        case when f_board then closed_at end desc nulls last,case when f_board then expected end,
        case f_sort when 'value' then amount end,case f_sort when '-value' then amount end desc nulls last,
        case f_sort when 'expected' then expected::timestamptz when 'actual' then closed_at end,
        case f_sort when '-expected' then expected::timestamptz when '-actual' then closed_at end desc nulls last,created_at desc,id) n
      from deal_rows d where picked) x where case when f_board then n<=25 else n>page_index*page_size and n<=(page_index+1)*page_size end
  ), chosen as (
    select lead_id id,min(n) n from deal_page group by 1
    union all$q$);
  perform pg_temp.patch(fn,$q$where section not in ('crmCustomers','crmPipeline','crmCalendar') order by$q$,$q$where section not in ('crmCustomers','crmPipeline','crmCalendar','crmDeals') order by$q$);
  perform pg_temp.patch(fn,$q$        case f_sort when 'value' then (deal->>'value')::numeric end,case f_sort when '-value' then (deal->>'value')::numeric end desc nulls last,
        case f_sort when 'expected' then (deal->>'expected')::timestamptz when 'actual' then (deal->>'actual')::timestamptz end,
        case f_sort when '-expected' then (deal->>'expected')::timestamptz when '-actual' then (deal->>'actual')::timestamptz end desc nulls last,
$q$,'');
  perform pg_temp.patch(fn,$q$'total',(select case when section='crmCustomers' then count(distinct person_id) else count(*) end from shown)$q$,
    $q$'total',case when section='crmDeals' then (select count(*) from deal_rows where picked) else (select case when section='crmCustomers' then count(distinct person_id) else count(*) end from shown) end$q$);
  -- The totals leave out the chosen stage and state, so the other stages keep their numbers.
  perform pg_temp.patch(fn,$q$case when section='crmDeals' then coalesce((select jsonb_agg(d) from (
      select coalesce(closed,'open') state,deal->>'currency' currency,count(*) count,sum((deal->>'value')::numeric) amount
      from shown group by 1,2 order by 1,2) d),'[]') end$q$,$q$case when section='crmDeals' then jsonb_build_object(
      'rows',coalesce((select jsonb_agg(jsonb_build_object('id',id,'lead',lead_id,'name',name,'amount',amount,'currency',currency,'stage',stage,'expected',expected,
        'closed_at',closed_at,'reason',reason) order by n,id) from deal_page),'[]'),
      'totals',coalesce((select jsonb_agg(d) from (select stage,currency,count(*) count,sum(amount) amount from deal_rows group by 1,2 order by 1,2) d),'[]')) end$q$);
end $$;

-- A win is a won deal everywhere: in targets, both reports and the totals. It counts for the person who closed it.
do $$ declare fn regprocedure:='private.crm_targets(uuid,jsonb)'; begin
  perform pg_temp.patch(fn,$q$when 'qualified' then 'qualified'
            when 'won' then 'won' else 'handoffs' end measure,$q$,$q$when 'qualified' then 'qualified' else 'handoffs' end measure,$q$);
  perform pg_temp.patch(fn,$q$ item,
          case when a.kind='won' then j.deal->>'currency' end currency,
          case when a.kind='won' then (j.deal->>'value')::numeric end amount
$q$,$q$ item,
          null::text currency,null::numeric amount
$q$);
  perform pg_temp.patch(fn,$q$        join private.crm_journeys j on j.workspace_id=wid and j.lead_id=a.lead_id
        where exists(select from mine) and a.workspace_id=wid and span @> a.occurred_at
          and a.kind in ('qualified','meeting held','accept','handoff','won') and (a.kind<>'won' or j.closed='won')
$q$,$q$        where exists(select from mine) and a.workspace_id=wid and span @> a.occurred_at and a.kind in ('qualified','meeting held','accept','handoff')
        union all
        select d.closed_by,l.team,'won',d.id::text,d.currency,d.amount from private.crm_deals d join public.crm_leads l on l.workspace_id=wid and l.id=d.lead_id
        where exists(select from mine) and d.workspace_id=wid and d.stage='won' and span @> d.closed_at
$q$);
end $$;
do $$ declare fn regprocedure:='private.crm_report(uuid,jsonb,boolean)'; begin
  perform pg_temp.patch(fn,$q$l.received_at,j.qualified_at,j.handoff_at,j.closed='won' won,
      case when j.closed='won' then (j.deal->>'actual')::timestamptz end won_at,j.deal->>'currency' currency,(j.deal->>'value')::numeric amount,
$q$,$q$l.received_at,j.qualified_at,j.handoff_at,
$q$);
  perform pg_temp.patch(fn,$q$    where l.workspace_id=wid and l.deleted_at is null and l.pipeline is not null and (v->>'scope' in ('none','workspace') or private.crm_visible(v,actor,l.owner_id,t.name))
  ), events as materialized ($q$,$q$    where l.workspace_id=wid and l.deleted_at is null and l.pipeline is not null and (v->>'scope' in ('none','workspace') or private.crm_visible(v,actor,l.owner_id,t.name))
  ), wins as materialized (
    select d.lead_id id,d.closed_at stamp,d.currency,d.amount,d.closed_at is null or span @> d.closed_at as now
    from private.crm_deals d join visible l on l.id=d.lead_id and l.picked where d.workspace_id=wid and d.stage='won'
      and ((d.closed_at is not null and (span @> d.closed_at or prior @> d.closed_at))
      -- A win without a closing date still counts when no period is chosen.
      or (d.closed_at is null and lower(span) is null and upper(span) is null))
  ), events as materialized ($q$);
  perform pg_temp.patch(fn,$q$      ('handoffs',l.handoff_at),('won',l.won_at)) e(measure,stamp)$q$,$q$      ('handoffs',l.handoff_at)) e(measure,stamp)$q$);
  perform pg_temp.patch(fn,$q$    where l.picked and ((e.stamp is not null and (span @> e.stamp or prior @> e.stamp))
      -- A win without a closing date still counts when no period is chosen.
      or (e.measure='won' and l.won and e.stamp is null and lower(span) is null and upper(span) is null))
$q$,$q$    where l.picked and e.stamp is not null and (span @> e.stamp or prior @> e.stamp)
    union all select id,'won',stamp,wins.now from wins
$q$);
  perform pg_temp.patch(fn,$q$bool_or(measure='won') won_now from events$q$,$q$count(*) filter(where measure='won') won_now from events$q$);
  perform pg_temp.patch(fn,'select label,currency,sum(amount) amount from labelled where won_now and money and currency is not null group by 1,2',
    'select f.label,w.currency,sum(w.amount) amount from labelled f join wins w on w.id=f.id and w.now where money and w.currency is not null group by 1,2');
  perform pg_temp.patch(fn,'count(*) filter(where handoffs) handoffs,count(*) filter(where won_now) won from labelled','count(*) filter(where handoffs) handoffs,sum(won_now) won from labelled');
  perform pg_temp.patch(fn,$q$'handoffs',count(*) filter(where handoffs),'won',count(*) filter(where won_now)) from facts)$q$,$q$'handoffs',count(*) filter(where handoffs),'won',coalesce(sum(won_now),0)) from facts)$q$);
  perform pg_temp.patch(fn,$q$sum(amount) amount from facts
      where won_now and currency is not null group by 1$q$,$q$sum(amount) amount from wins
      where wins.now and currency is not null group by 1$q$);
  perform pg_temp.patch(fn,'j.attempt,j.connected,j.deal,c.opt_out','j.attempt,j.connected,c.opt_out');
  perform pg_temp.patch(fn,$q$select a.credited_to agent,a.kind,a.lead_id,coalesce(a.event->>'task',a.id::text) appointment$q$,
    $q$select a.credited_to agent,a.kind,a.lead_id,coalesce(a.event->>'deal',a.lead_id::text) deal,coalesce(a.event->>'task',a.id::text) appointment$q$);
  perform pg_temp.patch(fn,$q$count(distinct lead_id) filter(where kind='won') won$q$,$q$count(distinct deal) filter(where kind='won') won$q$);
end $$;
do $$ declare fn regprocedure:='private.crm_report(uuid,jsonb,boolean)'; body text:=pg_get_functiondef(fn); begin
  -- Two lists of columns still name the old value.
  if (length(body)-length(replace(body,'l.handoff_at,l.deal) j','')))/length('l.handoff_at,l.deal) j')<>2 then raise exception 'crm_report changed'; end if;
  execute replace(body,'l.handoff_at,l.deal) j','l.handoff_at) j');
end $$;
do $$ declare fn regprocedure:='private.crm_reports(uuid,text,boolean)'; begin
  perform pg_temp.patch(fn,$q$      j.closed='won' and (first_day is null or period @> (j.deal->>'actual')::timestamptz) won,
      j.deal->>'currency' currency,(j.deal->>'value')::numeric amount
$q$,$q$      (select count(*) from private.crm_deals d where d.workspace_id=wid and d.lead_id=j.lead_id and d.stage='won' and (first_day is null or period @> d.closed_at)) won
$q$);
  perform pg_temp.patch(fn,'where inquiry or qualified or handoff or won','where inquiry or qualified or handoff or won>0');
  perform pg_temp.patch(fn,$q$    select section,bucket,currency,sum(amount)::text amount from dimensions
    where won and perms ? 'revenue' group by section,bucket,currency$q$,$q$    select l.section,l.bucket,d.currency,sum(d.amount)::text amount from dimensions l
    join private.crm_deals d on d.workspace_id=wid and d.lead_id=l.lead_id and d.stage='won' and (first_day is null or period @> d.closed_at)
    where perms ? 'revenue' group by 1,2,3$q$);
  perform pg_temp.patch(fn,'count(*) filter(where handoff) handoffs,count(*) filter(where won) won
    from dimensions','count(*) filter(where handoff) handoffs,sum(won) won
    from dimensions');
  perform pg_temp.patch(fn,$q$'won',count(*) filter(where won)) from leads$q$,$q$'won',coalesce(sum(won),0)) from leads$q$);
  perform pg_temp.patch(fn,$q$select a.credited_to agent,a.kind,a.lead_id,coalesce(a.event->>'task',a.id::text) appointment$q$,
    $q$select a.credited_to agent,a.kind,a.lead_id,coalesce(a.event->>'deal',a.lead_id::text) deal,coalesce(a.event->>'task',a.id::text) appointment$q$);
  perform pg_temp.patch(fn,$q$count(distinct lead_id) filter(where kind='won') won$q$,$q$count(distinct deal) filter(where kind='won') won$q$);
end $$;
do $$ declare fn regprocedure:='private.crm_sales_projection(uuid,uuid[],boolean)'; begin
  perform pg_temp.patch(fn,$q$'won',count(*) filter(where closed='won')$q$,
    $q$'won',coalesce(sum((select count(*) from private.crm_deals d where d.workspace_id=wid and d.lead_id=l.id and d.stage='won')) filter(where closed='won'),0)$q$);
  perform pg_temp.patch(fn,$q$l.deal->>'currency' as currency,sum((l.deal->>'value')::numeric) as amount
        from public.crm_lead_records l$q$,$q$d.currency,sum(d.amount) as amount
        from public.crm_lead_records l join private.crm_deals d on d.workspace_id=wid and d.lead_id=l.id and d.stage='won'$q$);
end $$;

revoke all on private.crm_deals from public,anon,authenticated,service_role;
revoke all on function private.crm_deal_stages(),private.crm_deal_name(text) from public,anon,authenticated,service_role;
drop function pg_temp.patch(regprocedure,text,text);
notify pgrst,'reload schema';
