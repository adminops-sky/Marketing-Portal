-- Serialize intake, manual decisions and rotation in the same workspace transaction.
set local lock_timeout='3s';
alter table private.crm_journeys alter column assigned_at drop not null;
create table private.crm_routing_settings(
  workspace_id uuid primary key references public.workspaces on delete cascade,
  config jsonb not null
);
create table private.crm_designations(
  workspace_id uuid, person_id uuid, agent_id uuid not null,
  primary key(workspace_id,person_id),
  foreign key(workspace_id,person_id) references private.crm_people on delete cascade
);
create table private.crm_rotations(
  workspace_id uuid references public.workspaces on delete cascade,
  team text, previous_agent uuid not null, primary key(workspace_id,team)
);
-- Only the current owner's alert survives a handoff. Never copy profile answers into notifications.
create table private.crm_routes(
  workspace_id uuid, lead_id uuid, attribution jsonb not null default '{}',
  matches jsonb not null default '[]', notified_at timestamptz,
  primary key(workspace_id,lead_id),
  foreign key(workspace_id,lead_id) references private.crm_journeys on delete cascade
);
create table private.crm_assignment_reviews(
  workspace_id uuid, lead_id uuid, id uuid unique not null default gen_random_uuid(),
  reason text not null, previous_owner uuid, destination text not null, proposed uuid,
  choose_pipeline boolean not null, created timestamptz not null, due timestamptz not null,
  primary key(workspace_id,lead_id),
  foreign key(workspace_id,lead_id) references private.crm_routes on delete cascade
);
alter table private.crm_routing_settings enable row level security;
alter table private.crm_designations enable row level security;
alter table private.crm_rotations enable row level security;
alter table private.crm_routes enable row level security;
alter table private.crm_assignment_reviews enable row level security;
revoke all on private.crm_routing_settings,private.crm_designations,private.crm_rotations,
  private.crm_routes,private.crm_assignment_reviews from public,anon,authenticated,service_role;

create function private.crm_routing_config(wid uuid) returns jsonb language sql stable set search_path='' as $$
  select coalesce((select config from private.crm_routing_settings where workspace_id=wid),'{
    "revision":"initial","method":"round_robin","fallback":"","returning":"won","primary":"","backup":"",
    "minutes":15,"zone":"Africa/Cairo","days":[1,2,3,4,7],"opens":"09:00","closes":"17:00","holidays":[],"rules":[]}'::jsonb)
$$;

-- Calculate each day's boundaries in local time, including changes in UTC offset.
create function private.crm_review_due(start_at timestamptz,cfg jsonb) returns timestamptz
language plpgsql stable set search_path='' as $$
declare
  zone_name text:=cfg->>'zone'; d date:=(start_at at time zone zone_name)::date;
  remaining interval:=make_interval(mins=>(cfg->>'minutes')::int);
  opens_at timestamptz; closes_at timestamptz;
begin
  loop
    if cfg->'days' @> to_jsonb(extract(isodow from d)::int) and not cfg->'holidays' ? to_char(d,'YYYY-MM-DD') then
      opens_at:=greatest(start_at,(d+(cfg->>'opens')::time) at time zone zone_name);
      closes_at:=(d+(cfg->>'closes')::time) at time zone zone_name;
      if closes_at>opens_at then
        if remaining<=closes_at-opens_at then return opens_at+remaining; end if;
        remaining:=remaining-(closes_at-opens_at);
      end if;
    end if;
    d:=d+1;
  end loop;
end $$;

create function private.crm_agents(wid uuid)
returns table(id uuid,name text,teams text[],workload bigint,manager boolean,agent boolean)
language sql stable set search_path='' as $$
  with actors as materialized (
    select s.*,private.crm_for_member(wid,s.id) v from private.crm_staff(wid) s
    join auth.users u on u.id=s.id and u.deleted_at is null
  ), counts as (
    select l.owner_id,count(*) n from public.crm_leads l join private.crm_journeys j
      on j.workspace_id=l.workspace_id and j.lead_id=l.id
    where l.workspace_id=wid and l.owner_id is not null and j.closed is null group by l.owner_id
  )
  select a.id,a.name,case when cardinality(a.teams)=0 then array['General'] else a.teams end,coalesce(c.n,0),
    a.v->'permissions' ?& array['approve','assign'],
    coalesce(a.code in ('sales_agent','telesales') or (a.code is not null and a.v->>'scope'='assigned'
      and a.v->'permissions' ?& array['edit','contacts']),false)
  from actors a left join counts c on c.owner_id=a.id
  where a.v->>'scope' in ('workspace','assigned','team')
$$;

create function private.crm_save_routing(wid uuid,cfg jsonb) returns void language plpgsql set search_path='' as $$
declare r jsonb; manager_id text;
begin
  if cfg->>'revision' is distinct from private.crm_routing_config(wid)->>'revision' then raise sqlstate 'PT409'; end if;
  if (cfg->>'method' in ('manual','round_robin','workload','campaign','custom')
    and cfg->>'returning' in ('won','latest','designated','normal')
    and length(cfg->>'fallback')<=50 and jsonb_typeof(cfg->'fallback')='string'
    and jsonb_typeof(cfg->'primary')='string' and jsonb_typeof(cfg->'backup')='string'
    and (cfg->>'backup'='' or (cfg->>'primary'<>'' and cfg->>'backup'<>cfg->>'primary'))
    and (cfg->>'minutes')::int between 1 and 1440
    and exists(select from pg_timezone_names where name=cfg->>'zone')
    and cfg->>'opens' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and cfg->>'closes' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    and cfg->>'opens'<cfg->>'closes' and jsonb_array_length(cfg->'days') between 1 and 7
    and '[1,2,3,4,5,6,7]'::jsonb @> (cfg->'days')
    and jsonb_array_length(cfg->'holidays')<=366 and jsonb_array_length(cfg->'rules')<=100
    and not exists(select from jsonb_array_elements_text(cfg->'holidays') d
      where d is null or d !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or d<>to_char(d::date,'YYYY-MM-DD')))
    is not true then raise check_violation using message='Check assignment settings, managers and working hours'; end if;
  foreach manager_id in array array[cfg->>'primary',cfg->>'backup'] loop
    if manager_id<>'' and not exists(select from private.crm_agents(wid) where manager and id=manager_id::uuid)
      then raise check_violation using message='Choose an active approver'; end if;
  end loop;
  for r in select * from jsonb_array_elements(cfg->'rules') loop
    if (length(trim(r->>'name')) between 1 and 100 and length(trim(r->>'value')) between 1 and 256
      and length(trim(r->>'team')) between 1 and 50 and jsonb_typeof(r->'active')='boolean'
      and (r->>'field' in ('campaign','source','form','ad','interest') or exists(
        select from jsonb_array_elements(private.crm_rules(wid)->'fields') f
        where 'field:'||(f->>'id')=r->>'field' and not coalesce((f->>'archived')::boolean,false)))
      and (nullif(r->>'owner','') is null or exists(select from private.crm_agents(wid)
        where id=(r->>'owner')::uuid and agent and r->>'team'=any(teams))))
      is not true then raise check_violation using message='Check rule details and agent team'; end if;
  end loop;
  insert into private.crm_routing_settings values(wid,cfg||jsonb_build_object('revision',gen_random_uuid()))
    on conflict(workspace_id) do update set config=excluded.config;
end $$;

-- Check every active rule; the chosen method never short-circuits conflict detection.
create function private.crm_match_rules(wid uuid,lead uuid,details jsonb) returns jsonb
language sql stable set search_path='' as $$
  with profile as (
    select d.fields||p.answers answers,details||jsonb_build_object('source',l.source,'interest',l.interest) attrs
    from private.crm_journeys j join private.crm_details d using(workspace_id,lead_id)
      join public.crm_leads l on l.workspace_id=j.workspace_id and l.id=j.lead_id
      join private.crm_people p on p.workspace_id=j.workspace_id and p.id=j.person_id
    where j.workspace_id=wid and j.lead_id=lead
  )
  select coalesce(jsonb_agg(r order by r::text),'[]') from profile,
    jsonb_array_elements(private.crm_routing_config(wid)->'rules') r
    left join jsonb_array_elements(private.crm_rules(wid)->'fields') f on 'field:'||(f->>'id')=r->>'field'
    cross join lateral (select case when f is null then attrs->(r->>'field')
      when not coalesce((f->>'archived')::boolean,false) and private.crm_applies(f,answers)
      then answers->(f->>'id') end val) x
  where (r->>'active')::boolean and exists(select from jsonb_array_elements_text(
    case when jsonb_typeof(val)='array' then val else jsonb_build_array(val) end) item
    where lower(trim(item))=lower(trim(r->>'value')))
$$;

create function private.crm_open_review(wid uuid,lead uuid,reason text,previous_owner uuid,
  destination text,proposed uuid,choose_pipeline boolean) returns void language plpgsql set search_path='' as $$
declare stamp timestamptz:=clock_timestamp();
begin
  insert into private.crm_assignment_reviews(workspace_id,lead_id,reason,previous_owner,destination,proposed,choose_pipeline,created,due)
    values(wid,lead,reason,previous_owner,destination,proposed,choose_pipeline,stamp,
      private.crm_review_due(stamp,private.crm_routing_config(wid)));
  if previous_owner is null then
    update public.crm_leads set owner_id=null,released=false,pending=true,team=destination where workspace_id=wid and id=lead;
    update private.crm_journeys set assigned_at=null where workspace_id=wid and lead_id=lead;
  else
    update public.crm_leads set pending=true where workspace_id=wid and id=lead;
  end if;
end $$;

create function private.crm_route(wid uuid,lead uuid,details jsonb) returns void language plpgsql set search_path='' as $$
declare
  cfg jsonb; j private.crm_journeys; matches jsonb; attrs jsonb;
  picked uuid; dest text; preferred uuid; cause text:=nullif(details->>'forceReview','');
  manual_owner uuid:=nullif(details->>'owner','')::uuid;
  rotating boolean:=false; stamp timestamptz:=clock_timestamp();
begin
  perform pg_advisory_xact_lock(hashtextextended(wid::text,42));
  select * into strict j from private.crm_journeys where workspace_id=wid and lead_id=lead for update;
  if j.historical or j.closed is not null then return; end if;
  cfg:=private.crm_routing_config(wid);
  attrs:=jsonb_strip_nulls(jsonb_build_object('campaign',details->>'campaign','form',details->>'form','ad',details->>'ad'));
  matches:=private.crm_match_rules(wid,lead,attrs);
  insert into private.crm_routes(workspace_id,lead_id,attribution,matches) values(wid,lead,attrs,matches)
    on conflict do nothing;
  if not found then return; end if;
  dest:=coalesce(matches#>>'{0,team}',nullif(cfg->>'fallback',''));
  if jsonb_array_length(matches)>1 then
    cause:=concat_ws(' · ',cause,'Multiple rules matched');
  elsif manual_owner is not null then
    select id,coalesce(nullif(details->>'team',''),teams[1]) into picked,dest from private.crm_agents(wid)
      where id=manual_owner and agent and (nullif(details->>'team','') is null or details->>'team'=any(teams));
    if picked is null then cause:=coalesce(cause,'Selected agent unavailable'); end if;
  elsif exists(select from private.crm_people where workspace_id=wid and id=j.person_id and customer_since is not null) then
    if cfg->>'returning'='designated' then
      select agent_id into preferred from private.crm_designations where workspace_id=wid and person_id=j.person_id;
    elsif cfg->>'returning' in ('latest','won') then
      select case when cfg->>'returning'='won' then coalesce((
        select a.credited_to from private.crm_activity a where a.workspace_id=wid and a.lead_id=h.lead_id
          and a.kind='won' order by a.occurred_at desc limit 1),l.owner_id) else l.owner_id end into preferred
      from private.crm_journeys h join public.crm_leads l on h.workspace_id=l.workspace_id and h.lead_id=l.id
      where h.workspace_id=wid and h.person_id=j.person_id and l.id<>lead and
        (cfg->>'returning'='latest' or h.closed='won')
      order by case when cfg->>'returning'='won' then (h.deal->>'actual')::timestamptz end desc nulls last,
        l.received_at desc,l.id limit 1;
    end if;
    if preferred is not null then
      select id into picked from private.crm_agents(wid) where id=preferred and agent;
      if found then
        select case when dest=any(teams) then dest else teams[1] end into dest from private.crm_agents(wid) where id=picked;
      end if;
    end if;
  end if;
  if cause is null and picked is null then
    if dest is null then cause:='No fallback team';
    elsif cfg->>'method'='manual' then cause:='Manual assignment';
    else
      preferred:=nullif(matches#>>'{0,owner}','')::uuid;
      select a.id into picked from private.crm_agents(wid) a
        left join private.crm_rotations t on t.workspace_id=wid and t.team=dest
        where a.agent and dest=any(a.teams) and (preferred is null or preferred=a.id)
        order by case when cfg->>'method'='workload' then a.workload end,
          (a.id<=t.previous_agent),a.id limit 1;
      if picked is null then cause:='No eligible agent'; end if;
      rotating:=preferred is null;
    end if;
  end if;
  if cause is not null then
    perform private.crm_open_review(wid,lead,cause,null,coalesce(dest,nullif(details->>'team',''),'General'),
      picked,nullif(details->>'forceReview','') is not null);
    return;
  end if;
  if rotating then
    insert into private.crm_rotations values(wid,dest,picked)
      on conflict(workspace_id,team) do update set previous_agent=excluded.previous_agent;
  end if;
  update public.crm_leads set owner_id=picked,team=dest,pending=false,released=false where workspace_id=wid and id=lead;
  update private.crm_journeys set assigned_at=stamp where workspace_id=wid and lead_id=lead;
  update private.crm_routes set notified_at=stamp where workspace_id=wid and lead_id=lead;
  insert into private.crm_activity(workspace_id,lead_id,author_id,kind,event)
    values(wid,lead,coalesce(auth.uid(),wid),'assigned',jsonb_build_object('owner',picked,'team',dest));
end $$;

-- A contact field can affect other open inquiries for that same person.
create function private.crm_refresh_reviews(wid uuid,person uuid default null) returns void language plpgsql set search_path='' as $$
declare pending record; hit jsonb;
begin
  for pending in
    select r.* from private.crm_routes r join private.crm_assignment_reviews q using(workspace_id,lead_id)
      join private.crm_journeys j using(workspace_id,lead_id)
      where r.workspace_id=wid and (person is null or j.person_id=person)
  loop
    hit:=private.crm_match_rules(wid,pending.lead_id,pending.attribution);
    if hit<>pending.matches then
      update private.crm_routes set matches=hit where workspace_id=wid and lead_id=pending.lead_id;
      -- Replace the decision token while retaining the original waiting time and deadline.
      update private.crm_assignment_reviews set id=gen_random_uuid(),destination=coalesce(hit#>>'{0,team}',
          nullif(private.crm_routing_config(wid)->>'fallback',''),destination),
        proposed=nullif(hit#>>'{0,owner}','')::uuid,
        reason=case when choose_pipeline then reason when jsonb_array_length(hit)>1 then 'Multiple rules matched'
          else 'Routing details changed' end
        where workspace_id=wid and lead_id=pending.lead_id;
    end if;
  end loop;
end $$;

create function private.crm_reroute(wid uuid,lead uuid) returns void language plpgsql set search_path='' as $$
declare item record; hit jsonb; dest text; proposed uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended(wid::text,42));
  for item in
    select l.id,l.owner_id,l.team,r.matches,r.attribution,j.closed
    from public.crm_leads l join private.crm_journeys j on j.workspace_id=l.workspace_id and j.lead_id=l.id
      left join private.crm_routes r on r.workspace_id=l.workspace_id and r.lead_id=l.id
    where l.workspace_id=wid and not j.historical and l.owner_id is not null and
      j.person_id=(select person_id from private.crm_journeys where workspace_id=wid and lead_id=lead)
    for update of l
  loop
    if item.closed is not null then
      delete from private.crm_assignment_reviews where workspace_id=wid and lead_id=item.id;
      if found then update public.crm_leads set pending=false where workspace_id=wid and id=item.id; end if;
      continue;
    end if;
    hit:=private.crm_match_rules(wid,item.id,coalesce(item.attribution,'{}'));
    if coalesce(item.matches,'[]')=hit then continue; end if;
    insert into private.crm_routes(workspace_id,lead_id,matches) values(wid,item.id,hit)
      on conflict(workspace_id,lead_id) do update set matches=excluded.matches;
    delete from private.crm_assignment_reviews where workspace_id=wid and lead_id=item.id;
    if found then update public.crm_leads set pending=false where workspace_id=wid and id=item.id; end if;
    dest:=hit#>>'{0,team}'; proposed:=nullif(hit#>>'{0,owner}','')::uuid;
    if jsonb_array_length(hit)>1 or dest<>item.team or proposed<>item.owner_id then
      perform private.crm_open_review(wid,item.id,case when jsonb_array_length(hit)>1 then 'Multiple rules matched'
        else 'Routing details changed' end,item.owner_id,dest,proposed,false);
    end if;
  end loop;
  perform private.crm_refresh_reviews(wid,(select person_id from private.crm_journeys where workspace_id=wid and lead_id=lead));
end $$;

create function private.crm_can_resolve(v jsonb,cfg jsonb,owner_id uuid,team text) returns boolean
language sql stable set search_path='' as $$
  select coalesce(v->'permissions' ?& array['approve','assign'] and private.crm_visible(v,auth.uid(),owner_id,team)
    and (cfg->>'primary'='' or auth.uid()::text in (cfg->>'primary',cfg->>'backup') or v ? 'administrator'),false)
$$;

create function private.crm_routing_action(wid uuid,cmd jsonb) returns jsonb language plpgsql set search_path='' as $$
declare
  v jsonb; cfg jsonb; op text:=cmd->>'kind'; target uuid:=nullif(cmd->>'owner','')::uuid;
  dest text:=cmd->>'team'; rid uuid:=(cmd->>'id')::uuid; req private.crm_assignment_reviews;
  l public.crm_leads; pid uuid; approving boolean:=cmd->>'decision'='approve'; stamp timestamptz;
begin
  perform pg_advisory_xact_lock(hashtextextended(wid::text,42));
  v:=private.crm_context(wid); cfg:=private.crm_routing_config(wid);
  if v is null or octet_length(cmd::text)>262144 then raise insufficient_privilege; end if;
  if op='routing' and v->'permissions' ? 'settings' then
    perform private.crm_save_routing(wid,cmd->'routing');
    perform private.crm_refresh_reviews(wid);
  elsif op='designate' and v->'permissions' ?& array['assign','contacts'] then
    select j.person_id into pid from private.crm_journeys j join public.crm_leads x
      on j.workspace_id=x.workspace_id and j.lead_id=x.id
      where x.workspace_id=wid and x.id=rid and private.crm_visible(v,auth.uid(),x.owner_id,x.team);
    if not found then raise insufficient_privilege; end if;
    if target is null then
      delete from private.crm_designations where workspace_id=wid and person_id=pid;
    elsif exists(select from private.crm_agents(wid) where agent and id=target
      and (v->>'scope'='workspace' or v->'teams' ?| teams)) then
      insert into private.crm_designations values(wid,pid,target)
        on conflict(workspace_id,person_id) do update set agent_id=excluded.agent_id;
    else raise insufficient_privilege; end if;
  elsif op='resolve' and v->'permissions' ?& array['assign','approve'] then
    select * into req from private.crm_assignment_reviews where workspace_id=wid and id=rid for update;
    if not found then raise sqlstate 'PT409' using message='This review has already changed'; end if;
    select * into strict l from public.crm_leads where workspace_id=wid and id=req.lead_id for update;
    if not private.crm_can_resolve(v,cfg,l.owner_id,l.team) then raise insufficient_privilege; end if;
    if req.previous_owner is distinct from l.owner_id or not exists(
      select from private.crm_routes r join private.crm_journeys j using(workspace_id,lead_id)
      where r.workspace_id=wid and r.lead_id=l.id and j.closed is null
        and private.crm_match_rules(wid,l.id,r.attribution)=r.matches)
      then raise sqlstate 'PT409' using message='Routing changed. Refresh reviews.'; end if;
    if (cmd->>'decision' in ('approve','decline') and length(trim(cmd->>'reason')) between 1 and 1000
      and (approving or req.previous_owner is not null)) is not true then raise check_violation; end if;
    stamp:=clock_timestamp();
    if approving then
      if not exists(select from private.crm_agents(wid) where id=target and dest=any(teams)
        and (agent or (target=auth.uid() and v ? 'administrator' and not exists(select from private.crm_agents(wid) where agent)))
        and (v->>'scope'='workspace' or v->'teams' ? dest)) then raise insufficient_privilege; end if;
      if req.choose_pipeline then
        if not exists(select from jsonb_array_elements(private.crm_rules(wid)->'pipelines') pl
          where pl->>'id'=cmd->>'pipeline') then raise check_violation using message='Choose a pipeline'; end if;
        update private.crm_journeys set pipeline=cmd->>'pipeline',stage='new' where workspace_id=wid and lead_id=l.id;
      end if;
      update public.crm_leads set owner_id=target,team=dest,pending=false,released=false where workspace_id=wid and id=l.id;
      update private.crm_journeys set assigned_at=coalesce(assigned_at,stamp) where workspace_id=wid and lead_id=l.id;
      update private.crm_routes set notified_at=stamp where workspace_id=wid and lead_id=l.id;
    else
      update public.crm_leads set pending=false where workspace_id=wid and id=l.id;
    end if;
    insert into private.crm_activity(workspace_id,lead_id,author_id,kind,event)
      values(wid,l.id,auth.uid(),case when not approving then 'transfer declined' when l.owner_id is null
      then 'assignment approved' else 'transfer approved' end,jsonb_build_object('previous',l.owner_id,
        'owner',case when approving then target else l.owner_id end,'reason',cmd->>'reason','pipeline',cmd->>'pipeline'));
    delete from private.crm_assignment_reviews where workspace_id=wid and id=rid;
  else raise insufficient_privilege; end if;
  return '{}'::jsonb;
end $$;

create function private.crm_routing_data(wid uuid) returns jsonb language plpgsql stable set search_path='' as $$
declare
  v jsonb:=private.crm_context(wid); perms jsonb:=v->'permissions'; cfg jsonb:=private.crm_routing_config(wid);
  staff jsonb; reviews jsonb; alerts jsonb; designated jsonb; stamp timestamptz:=clock_timestamp();
begin
  if v is null then raise insufficient_privilege; end if;
  if perms ?| array['settings','assign'] then
    with roster as materialized (select * from private.crm_agents(wid))
    select jsonb_agg(to_jsonb(a)||jsonb_build_object(
      'manual',a.id=auth.uid() and v ? 'administrator' and not exists(select from roster where agent),
      'teams',case when v->>'scope'='workspace' or perms ? 'settings' then a.teams
        else array(select t from unnest(a.teams) t where v->'teams' ? t) end) order by name,id) into staff from roster a
      where (perms ? 'settings' and (agent or manager)) or (agent and
        (v->>'scope'='workspace' or v->'teams' ?| teams));
  end if;
  if perms ?& array['assign','contacts'] then
    select jsonb_object_agg(d.person_id,d.agent_id) into designated from private.crm_designations d
      where d.workspace_id=wid and exists(select from private.crm_journeys j join public.crm_leads l
        on j.workspace_id=l.workspace_id and j.lead_id=l.id
        where j.workspace_id=wid and j.person_id=d.person_id and private.crm_visible(v,auth.uid(),l.owner_id,l.team));
  end if;
  if perms ?& array['assign','approve'] then
    select jsonb_agg(jsonb_build_object('id',q.id,'lead',l.id,'interest',coalesce(l.interest,l.source),
      'reason',q.reason,'created',q.created,'due',q.due,'current',l.owner_id,'team',q.destination,
      'proposed',q.proposed,'pipeline',q.choose_pipeline,
      'rules',coalesce((select jsonb_agg(case when rule->>'field' like 'field:%'
        and not visible.fields ? substr(rule->>'field',7) then 'Restricted rule' else rule->>'name' end)
        from jsonb_array_elements(r.matches) rule),'[]'),
      'changed',coalesce((select jsonb_object_agg(k,val) from jsonb_each(visible.fields) as field(k,val)
        where exists(select from jsonb_array_elements(r.matches) rule where rule->>'field'='field:'||k)),'{}'),
      'commitments',coalesce((select jsonb_agg(jsonb_build_object('kind',t.kind,'due',t.due) order by t.due)
        from private.crm_tasks t where t.workspace_id=wid and t.lead_id=l.id and t.state='scheduled'),'[]'))
      order by q.created,q.id) into reviews
    from private.crm_assignment_reviews q join private.crm_routes r using(workspace_id,lead_id)
      join public.crm_leads l on q.workspace_id=l.workspace_id and q.lead_id=l.id
      join private.crm_journeys j on j.workspace_id=q.workspace_id and j.lead_id=l.id
      join private.crm_people p on p.workspace_id=j.workspace_id and p.id=j.person_id
      join private.crm_details d on d.workspace_id=j.workspace_id and d.lead_id=l.id
      cross join lateral (select private.crm_filter(private.crm_rules(wid),v,d.fields||p.answers) fields) visible
    where q.workspace_id=wid and private.crm_can_resolve(v,cfg,l.owner_id,l.team);
  end if;
  select jsonb_agg(a order by a.at desc) into alerts from (
    select l.id lead,'assigned' kind,r.notified_at at from private.crm_routes r
      join public.crm_leads l on r.workspace_id=l.workspace_id and r.lead_id=l.id
      join private.crm_journeys j on j.workspace_id=r.workspace_id and j.lead_id=l.id
      where r.workspace_id=wid and l.owner_id=auth.uid() and r.notified_at is not null and not j.historical and j.closed is null
        and private.crm_visible(v,auth.uid(),l.owner_id,l.team)
    union all
    select (q->>'lead')::uuid,case when cfg->>'backup'=auth.uid()::text then 'escalated' else 'review' end,
      case when cfg->>'backup'=auth.uid()::text then (q->>'due')::timestamptz else (q->>'created')::timestamptz end
      from jsonb_array_elements(reviews) q where cfg->>'primary' in ('',auth.uid()::text)
        or (cfg->>'backup'=auth.uid()::text and (q->>'due')::timestamptz<=stamp)
    ) a;
  return jsonb_build_object('configured',cfg->>'revision'<>'initial',
    'routing',case when perms ? 'settings' then cfg end,'staff',coalesce(staff,'[]'),
    'reviews',coalesce(reviews,'[]'),'alerts',coalesce(alerts,'[]'),'designated',coalesce(designated,'{}'),'now',stamp);
end $$;

-- Reuse the verified journey command, including its token, field and ownership checks.
alter function private.crm_command(uuid,uuid,jsonb) rename to crm_journey_command;
create function private.crm_command(wid uuid,token uuid,cmd jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  op text:=cmd->>'kind'; lid uuid:=(cmd->>'id')::uuid; result jsonb; old_start timestamptz;
  v jsonb; configured boolean; owner_arg uuid; stamp timestamptz;
begin
  if private.crm_context(wid) is null then raise insufficient_privilege; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,42));
  v:=private.crm_context(wid);
  if exists(select from private.crm_requests r where r.workspace_id=wid and r.actor=auth.uid() and r.token=$2)
    then return private.crm_journey_command(wid,token,cmd); end if;
  configured:=exists(select from private.crm_routing_settings where workspace_id=wid);
  if op not in ('create','configure','profile','note') and exists(select from public.crm_leads l
    where l.workspace_id=wid and l.id=lid and l.pending and (l.owner_id is null or op='transfer'))
    then raise insufficient_privilege; end if;
  if op='transfer' then
    select assigned_at into old_start from private.crm_journeys where workspace_id=wid and lead_id=lid;
    if configured and (nullif(trim(cmd->>'reason'),'') is null or not exists(select from private.crm_agents(wid)
        where id=(cmd->>'owner')::uuid and agent and cmd->>'team'=any(teams)))
      then raise check_violation using message='Select an eligible agent and record a transfer reason'; end if;
  end if;
  result:=private.crm_journey_command(wid,token,cmd);
  lid:=(result->>'id')::uuid;
  if op='configure' then
    perform private.crm_refresh_reviews(wid);
  elsif op='create' and configured then
    if v->'permissions' ? 'assign' then owner_arg:=nullif(cmd->>'owner','')::uuid; end if;
    perform private.crm_route(wid,lid,jsonb_build_object('campaign',cmd->>'campaign','form',cmd->>'form',
      'ad',cmd->>'ad','owner',owner_arg,'team',cmd->>'team'));
    update private.crm_activity a set event=(a.event-'owner')||jsonb_strip_nulls(jsonb_build_object('owner',l.owner_id))
      from public.crm_leads l where a.workspace_id=wid and l.workspace_id=wid and l.id=lid and a.lead_id=lid and a.kind='create';
  elsif op='create' then
    insert into private.crm_routes(workspace_id,lead_id,attribution,notified_at)
      values(wid,lid,jsonb_build_object('campaign',cmd->>'campaign','form',cmd->>'form','ad',cmd->>'ad'),clock_timestamp());
  elsif op='profile' then
    if cmd ? 'interest' then
      if coalesce(length(trim(cmd->>'interest')),0) not between 1 and 200 then
        raise check_violation using message='Enter a valid interest'; end if;
      update public.crm_leads set interest=trim(cmd->>'interest')
        where workspace_id=wid and id=lid and interest is distinct from trim(cmd->>'interest');
      if found then
        insert into private.crm_activity(workspace_id,lead_id,author_id,kind,event)
          values(wid,lid,auth.uid(),'interest',jsonb_build_object('interest',trim(cmd->>'interest')));
      end if;
    end if;
    perform private.crm_reroute(wid,lid);
  elsif op='transfer' then
    stamp:=clock_timestamp();
    update private.crm_journeys set assigned_at=case when not historical then coalesce(old_start,stamp) end
      where workspace_id=wid and lead_id=lid;
    update private.crm_routes set notified_at=stamp where workspace_id=wid and lead_id=lid;
    update private.crm_activity set event=event||jsonb_strip_nulls(jsonb_build_object('reason',cmd->>'reason'))
      where id=(select id from private.crm_activity where workspace_id=wid and lead_id=lid and kind='transfer'
        order by occurred_at desc limit 1);
  elsif op in ('won','lost','accept') then
    update public.crm_leads l set pending=false where l.workspace_id=wid and l.id=lid
      and exists(select from private.crm_journeys j where j.workspace_id=wid and j.lead_id=lid and j.closed is not null);
    delete from private.crm_assignment_reviews where workspace_id=wid and lead_id=lid and exists(
      select from private.crm_journeys where workspace_id=wid and lead_id=lid and closed is not null);
    if found then update public.crm_leads set pending=false where workspace_id=wid and id=lid; end if;
  end if;
  return result;
end $$;

alter function private.crm_queue_action(uuid,uuid,text) rename to crm_base_queue_action;
create function private.crm_queue_action(wid uuid,lead uuid,action text) returns boolean
language plpgsql security definer set search_path='' as $$
declare stamp timestamptz;
begin
  if private.crm_context(wid) is null then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,42));
  if not private.crm_base_queue_action(wid,lead,action) then return false; end if;
  if action='claim' then
    stamp:=clock_timestamp();
    update private.crm_journeys set assigned_at=coalesce(assigned_at,stamp)
      where workspace_id=wid and lead_id=lead and not historical;
    if found then
      insert into private.crm_routes(workspace_id,lead_id,notified_at) values(wid,lead,stamp)
        on conflict(workspace_id,lead_id) do update set notified_at=excluded.notified_at;
    end if;
  end if;
  return true;
end $$;

revoke all on function private.crm_routing_config(uuid),private.crm_review_due(timestamptz,jsonb),
  private.crm_agents(uuid),private.crm_save_routing(uuid,jsonb),private.crm_match_rules(uuid,uuid,jsonb),
  private.crm_open_review(uuid,uuid,text,uuid,text,uuid,boolean),private.crm_route(uuid,uuid,jsonb),
  private.crm_refresh_reviews(uuid,uuid),private.crm_reroute(uuid,uuid),private.crm_can_resolve(jsonb,jsonb,uuid,text),
  private.crm_routing_action(uuid,jsonb),private.crm_routing_data(uuid),
  private.crm_journey_command(uuid,uuid,jsonb),private.crm_command(uuid,uuid,jsonb),
  private.crm_base_queue_action(uuid,uuid,text),private.crm_queue_action(uuid,uuid,text)
  from public,anon,authenticated,service_role;
grant execute on function private.crm_command(uuid,uuid,jsonb),private.crm_queue_action(uuid,uuid,text) to authenticated;
