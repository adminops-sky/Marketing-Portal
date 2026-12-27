-- Phase 7: new leads and assignment.
-- 1. An inquiry with the same phone and interest as an open lead joins that lead by itself, and the owner is told.
--    Another interest makes a new lead for the same contact. Only an unclear match waits for a manager.
-- 2. Managers and Team Leaders decide about matches of leads they can see. Before, only administrators could.
--    The Team Leader role gets the right to decide, which it did not have.
-- 3. Assignment rules and the default team hold the team record instead of its typed name.
-- 4. A lead without a contact attempt moves once to the next person, who gets the full time. After that a manager decides.
-- 5. Lead reminders become notifications of the portal, so one inbox and one choice for email and push cover everything.
--    The CRM's own alert tables and functions stay, unused, until the last phase.
set local lock_timeout='4s';

create or replace function pg_temp.patch(fn regprocedure,before_text text,after_text text) returns void language plpgsql as $$
declare body text:=pg_get_functiondef(fn);
begin
  if (length(body)-length(replace(body,before_text,'')))/length(before_text)<>1 then raise exception '% changed near: %',fn,left(before_text,80); end if;
  execute replace(body,before_text,after_text);
end $$;

-- 1. Whose inquiry is this? 'new': nobody has the number. 'join': one open lead fits. 'person': a known contact with
-- another request. 'ask': a manager decides, for the given reason. "options" lists the leads of the contact, best match first.
create function private.crm_find_match(wid uuid,phone_arg text,name_arg text,interest_arg text,received timestamptz,known uuid default null,
  out verdict text,out lead uuid,out reason text,out options uuid[]) language plpgsql stable set search_path='' as $$
declare policy jsonb:=private.crm_policy(wid); people uuid[]; live uuid[]; fits uuid[]; vague boolean;
begin
  people:=case when known is not null then array[known] else array(select n.person_id from private.crm_phones n where n.workspace_id=wid and n.phone=phone_arg
    and exists(select from public.crm_lead_records l where l.workspace_id=wid and l.person_id=n.person_id and l.pipeline is not null and l.deleted_at is null)) end;
  if people='{}' then
    if (policy->>'names')::boolean then
      options:=array(select l.id from private.crm_people p join public.crm_lead_records l on l.workspace_id=wid and l.person_id=p.id
        where p.workspace_id=wid and lower(p.name)=lower(name_arg) and l.pipeline is not null and l.deleted_at is null order by l.received_at desc); end if;
    lead:=options[1]; verdict:=case when lead is null then 'new' else 'ask' end; reason:=case when lead is not null then 'Same name, another number' end;
    return;
  end if;
  -- An imported lead has no deadlines and no alerts, so a new inquiry never disappears into it.
  with own as (select l.id,l.received_at,l.closed is null and not l.historical active,lower(l.interest)=lower(interest_arg) same,l.interest='Interest pending' unknown
    from public.crm_lead_records l where l.workspace_id=wid and l.person_id=any(people) and l.pipeline is not null and l.deleted_at is null)
  select array_agg(id order by active and same desc,active desc,received_at desc),array_agg(id) filter(where active),
    array_agg(id) filter(where active and same),bool_or(active and unknown) into options,live,fits,vague from own;
  if policy->>'mode'='active' then fits:=coalesce(fits,live); end if;
  lead:=options[1];
  if cardinality(people)>1 then reason:='More than one contact has this number';
  elsif known is null and exists(select from private.crm_people p where p.workspace_id=wid and p.id=people[1] and p.opt_out) then
    reason:='This contact asked not to be contacted';
  elsif policy->>'mode'='separate' or live is null then verdict:='person';
  elsif policy->>'mode'='interest' and known is null and (interest_arg='Interest pending' or (fits is null and vague)) then
    reason:='The interest is missing, so it may be the same request';
  elsif fits is null then verdict:='person';
  elsif cardinality(fits)>1 then reason:='More than one open lead fits';
  elsif exists(select from public.crm_lead_records l where l.workspace_id=wid and l.id=fits[1]
    and abs(extract(epoch from received-l.received_at))>(policy->>'days')::int*86400) then
    reason:=format('The open lead is older than %s days',policy->>'days');
  else verdict:='join'; end if;
  verdict:=coalesce(verdict,'ask');
end $$;

-- Website forms, social forms and file imports. An imported history and a customer list keep their review.
do $$ declare fn regprocedure:='private.crm_ingest_row(uuid,text,text,boolean,jsonb,text,uuid)'; begin
  perform pg_temp.patch(fn,'cfg jsonb:=private.crm_rules(wid); policy jsonb:=private.crm_policy(wid);','cfg jsonb:=private.crm_rules(wid); asked text:=decision; m record;');
  -- A manager decides who the contact is. The sender filled in the fields.
  perform pg_temp.patch(fn,'if viewer is null then viewer:=','if (viewer ? ''administrator'') is not true then viewer:=');
  perform pg_temp.patch(fn,$q$      select coalesce(array_agg(l.id order by
        (j.closed is null and abs(extract(epoch from received-l.received_at))<=(policy->>'days')::int*86400
          and (policy->>'mode'='active' or (policy->>'mode'='interest' and lower(l.interest)=lower(interest_arg)))) desc,
        l.received_at desc),'{}') into options
      from (select p.id from private.crm_people p where p.workspace_id=wid and p.phone=phone_arg
          union select p.id from private.crm_people p where (policy->>'names')::boolean
            and p.workspace_id=wid and lower(p.name)=lower(name_arg) offset 0) p
        cross join lateral (select x.lead_id,x.closed from private.crm_journeys x
          where x.workspace_id=wid and x.person_id=p.id offset 0) j
        cross join lateral (select x.id,x.received_at,x.interest from public.crm_lead_records x
          where x.workspace_id=wid and x.id=j.lead_id and x.deleted_at is null offset 0) l;
$q$,$q$      m:=private.crm_find_match(wid,phone_arg,name_arg,interest_arg,received);
      options:=coalesce(m.options,'{}');
$q$);
  perform pg_temp.patch(fn,$q$elsif cardinality(options)>0 then issue:='Possible existing contact'; end if;$q$,
    $q$elsif m.verdict='ask' then issue:=m.reason;
      elsif m.verdict<>'new' and (hist or item->>'recordType'='customer') then issue:='Possible existing contact';
      elsif m.verdict='join' then decision:='link'; target:=m.lead;
      elsif m.verdict='person' then decision:='new'; target:=m.lead; end if;$q$);
  perform pg_temp.patch(fn,$q$      if policy->>'mode'='separate' or not exists(select from public.crm_leads l where l.workspace_id=wid and l.id=target
        and abs(extract(epoch from received-l.received_at))<=(policy->>'days')::int*86400
        and (policy->>'mode'='active' or lower(l.interest)=lower(interest_arg)))
        then raise check_violation using message='This inquiry falls outside your duplicate rules'; end if;
$q$,'');
  perform pg_temp.patch(fn,$q$lid:=target; status_arg:='updated';$q$,
    $q$lid:=target; status_arg:='updated'; if asked is null then issue:='Joined an open lead'; end if;$q$);
  -- The contact keeps its name. The history shows when the form had another one.
  perform pg_temp.patch(fn,$q$metadata||jsonb_strip_nulls(jsonb_build_object('decision',decision)));$q$,
    $q$metadata||jsonb_strip_nulls(jsonb_build_object('decision',asked,'name',case when decision='link' then
          (select name_arg from private.crm_people p where p.workspace_id=wid and p.id=pid and lower(p.name)<>lower(name_arg)) end)));$q$);
end $$;

-- Every way in writes a "linked inquiry" to the history, so the owner is told here. An unread alert is not repeated.
do $$ declare fn regprocedure:='private.follow_lead_activity()'; begin
  perform pg_temp.patch(fn,$q$l.id=new.lead_id;
  elsif$q$,$q$l.id=new.lead_id;
    if new.kind='linked inquiry' then
      insert into private.portal_notification_events(workspace_id,area,action,actor_id,subject_id,resource_id)
        select l.workspace_id,'crm','repeat',nullif(new.author_id,l.workspace_id),l.owner_id,l.id from public.crm_lead_records l
        where l.workspace_id=new.workspace_id and l.id=new.lead_id and l.owner_id is distinct from new.author_id
          and private.crm_inbox_eligible(l.workspace_id,l.id,l.owner_id,'repeat')
          and not exists(select from private.portal_notification_events e where e.area='crm' and e.workspace_id=l.workspace_id and e.resource_id=l.id
            and e.subject_id=l.owner_id and e.action='repeat' and e.happened_at>now()-interval '30 days'
            and not exists(select from private.portal_notification_reads r where r.user_id=l.owner_id and r.event_id=e.id));
    end if;
  elsif$q$);
end $$;

-- A person types an inquiry in. The same rules, but nobody learns or takes over a contact they cannot see.
create or replace function private.crm_intake_command(wid uuid,token uuid,cmd jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v jsonb:=private.crm_context(wid); result jsonb; m record; entry jsonb; actor uuid:=auth.uid(); seen boolean;
  person_arg uuid; phone_arg text:=regexp_replace(cmd->>'phone','[ ()-]','','g'); source_arg text:=coalesce(nullif(trim(cmd->>'source'),''),'Manual');
begin
  if v is null then raise insufficient_privilege; end if;
  if cmd->>'kind' is distinct from 'create' then return private.crm_routed_command(wid,token,cmd); end if;
  if token is null or octet_length(cmd::text)>32768 or not v->'permissions' ?& array['create','contacts']
    or v->>'scope'='none' then raise insufficient_privilege; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,42));
  if exists(select from private.crm_requests r where r.workspace_id=wid and r.actor=auth.uid() and r.token=$2) then return private.crm_routed_command(wid,token,cmd); end if;
  person_arg:=nullif(cmd->>'person','')::uuid;
  m:=private.crm_find_match(wid,phone_arg,trim(cmd->>'name'),trim(cmd->>'interest'),now(),person_arg);
  if m.verdict<>'new' then
    select p.id,exists(select from public.crm_lead_records x where x.workspace_id=wid and x.person_id=p.id and x.pipeline is not null and x.deleted_at is null
        and private.crm_visible(v,actor,x.owner_id,private.team_name(wid,x.team_id))),
      jsonb_build_object('phone',p.phone,'name',p.name,'optOut',p.opt_out) into person_arg,seen,entry
      from public.crm_lead_records l join private.crm_people p on p.workspace_id=wid and p.id=l.person_id where l.workspace_id=wid and l.id=m.lead;
    if nullif(cmd->>'person','') is null then entry:=jsonb_build_object('phone',phone_arg,'name',cmd->>'name');
    elsif seen is not true then raise insufficient_privilege; end if;
  end if;
  if m.verdict='person' and seen then cmd:=cmd||jsonb_build_object('person',person_arg);
  elsif m.verdict<>'new' then
    if length(coalesce(trim(cmd->>'interest'),'')) not between 1 and 200 or length(coalesce(trim(entry->>'name'),'')) not between 1 and 150
      or (nullif(cmd->>'person','') is null and coalesce(phone_arg,'') !~ '^[+]?[0-9]{6,15}$') then raise check_violation using message='Check contact and interest'; end if;
    entry:=jsonb_strip_nulls(entry||jsonb_build_object('ref',token,'interest',cmd->>'interest','campaign',cmd->>'campaign','form',cmd->>'form','received',now()));
    if m.verdict='join' then
      perform private.crm_ingest_row(wid,source_arg,'Manual entry',false,entry,'link',m.lead);
      result:=jsonb_strip_nulls(jsonb_build_object('joined',true,'id',case when private.crm_project(wid,actor,m.lead,'search') is not null then m.lead end));
    else
      insert into private.crm_disputes(workspace_id,source,account,historical,input,reason,candidates)
        values(wid,source_arg,'Manual entry',false,entry,coalesce(m.reason,'The contact belongs to someone else'),m.options);
      result:='{"submitted":true}';
    end if;
    insert into private.crm_requests values(wid,actor,token,result);
    return result;
  end if;
  result:=private.crm_routed_command(wid,token,cmd);
  if result->>'id' is not null and private.crm_project(wid,actor,(result->>'id')::uuid,'search') is null then
    result:='{"submitted":true}';
    update private.crm_requests r set result='{"submitted":true}' where workspace_id=wid and r.actor=auth.uid() and r.token=$2;
  end if;
  return result;
end $$;

-- 2. An administrator decides about every match. A manager needs to see every lead the inquiry may belong to.
create function private.crm_can_match(wid uuid,v jsonb,actor uuid,candidates uuid[],historical boolean) returns boolean
language sql stable set search_path='' as $$
  select coalesce(v ? 'administrator' or (not historical and v->'permissions' ?& array['approve','assign'] and
    (select bool_and(private.crm_visible(v,actor,l.owner_id,private.team_name(wid,l.team_id))) from public.crm_lead_records l
      where l.workspace_id=wid and l.id=any(candidates) and l.deleted_at is null)),false)
$$;
-- A Team Leader decides when nobody called a lead twice, so the role gets the right to decide. That covers qualifications in the own team too.
select pg_temp.patch('private.crm_catalog(uuid)',$q$'{create,contacts,history,assign,edit,edit_team,fields_view,fields_edit,reports}'$q$,
  $q$'{create,contacts,history,assign,approve,edit,edit_team,fields_view,fields_edit,reports}'$q$);
create function private.crm_waiting_matches(wid uuid,v jsonb) returns jsonb language sql stable set search_path='' as $$
  select coalesce(jsonb_agg(to_jsonb(r)-'number'||jsonb_build_object(
    'input',(select jsonb_object_agg(key,value) from jsonb_each(private.hide_input(r.input)) where key in ('ref','name','hidden','interest','campaign','form','note','received')),
    'candidates',coalesce((select jsonb_agg(jsonb_build_object('id',l.id,'name',p.name,'hidden',private.hide_phone(p.phone),'same',p.phone=regexp_replace(r.number,'[ ()-]','','g'),
        'interest',l.interest,'at',l.received_at,'source',l.source,'closed',l.closed,'owner',o.name) order by array_position(r.candidates,l.id))
      from public.crm_lead_records l join private.crm_people p on p.workspace_id=wid and p.id=l.person_id
      left join private.crm_staff(wid) o on o.id=l.owner_id where l.workspace_id=wid and l.id=any(r.candidates) and l.deleted_at is null),'[]')) order by r.created_at),'[]')
  from (select id,source,account,historical,input,input->>'phone' number,created_at,reason,candidates from private.crm_disputes q
    where q.workspace_id=wid and q.decision is null and private.crm_can_match(wid,v,auth.uid(),q.candidates,q.historical) order by q.created_at limit 100) r
$$;
do $$ declare fn regprocedure:='private.crm_intake_current(uuid,jsonb)'; begin
  perform pg_temp.patch(fn,$q$  if op='data' and page_id in ('crmApprovals','crmRouting','summary') then$q$,$q$  if op='data' and page_id='crmNeedsReview' then
    if (v ? 'administrator' or (v->'permissions' ?& array['approve','assign'] and v->>'scope' in ('team','workspace'))) is not true then raise insufficient_privilege; end if;
    return private.crm_routing_data(wid)||jsonb_build_object('disputes',private.crm_waiting_matches(wid,v));
  end if;
  if op='data' and page_id in ('crmApprovals','crmRouting','summary') then$q$);
  perform pg_temp.patch(fn,$q$  if (v->>'administrator')::boolean is not true then raise insufficient_privilege; end if;$q$,
    $q$  if (v->>'administrator')::boolean is not true and not (op='match' and exists(select from private.crm_disputes q where q.workspace_id=wid
    and q.id=(cmd->>'id')::uuid and private.crm_can_match(wid,v,auth.uid(),q.candidates,q.historical))) then raise insufficient_privilege; end if;$q$);
  perform pg_temp.patch(fn,$q$      result:=result||jsonb_build_object('disputes',coalesce((select jsonb_agg(to_jsonb(r)-'number'||jsonb_build_object('candidates',
        coalesce((select jsonb_agg(jsonb_build_object('id',l.id,'name',p.name,'hidden',private.hide_phone(p.phone),'same',p.phone=regexp_replace(r.number,'[ ()-]','','g'),'interest',l.interest,
          'at',l.received_at,'source',l.source,'closed',j.closed,'owner',m.name) order by array_position(r.candidates,l.id))
          from public.crm_leads l join private.crm_journeys j on j.workspace_id=l.workspace_id and j.lead_id=l.id
          join private.crm_people p on p.workspace_id=l.workspace_id and p.id=j.person_id
          left join private.crm_staff(wid) m on m.id=l.owner_id where l.workspace_id=wid and l.id=any(r.candidates)),'[]'))
          order by r.created_at)
        from (select id,source,account,historical,private.hide_input(input) input,input->>'phone' number,created_at,reason,candidates from private.crm_disputes
          where workspace_id=wid and decision is null order by created_at limit 100) r),'[]'));$q$,
    $q$      result:=result||jsonb_build_object('disputes',private.crm_waiting_matches(wid,v));$q$);
  fn:='private.crm_intake(uuid,jsonb)';
  perform pg_temp.patch(fn,$q$if private.crm_context(wid)->>'administrator' is distinct from 'true' then$q$,
    $q$if private.crm_context(wid) is null or (cmd->>'kind'='activate' and private.crm_context(wid)->>'administrator' is distinct from 'true') then$q$);
  fn:='private.crm_phone(uuid,text,uuid)';
  perform pg_temp.patch(fn,$q$  -- Inquiries in review are no leads yet. Only administrators decide about them.
  elsif kind='review' and v ? 'administrator' then
    select input->>'phone' into number from private.crm_disputes where workspace_id=wid and id=record and decision is null;$q$,
    $q$  -- Inquiries in review are no leads yet. Whoever decides about one may open its number.
  elsif kind='review' then
    select q.input->>'phone' into number from private.crm_disputes q where q.workspace_id=wid and q.id=record and q.decision is null
      and private.crm_can_match(wid,v,auth.uid(),q.candidates,q.historical);$q$);
end $$;

-- 3. Assignment settings hold team records. Everyone keeps reading and saving names.
update private.crm_routing_settings s set config=s.config||jsonb_build_object(
  'fallback',coalesce((select t.id::text from private.teams t where t.workspace_id=s.workspace_id and lower(t.name)=lower(s.config->>'fallback')),''),
  'rules',(select coalesce(jsonb_agg(r||jsonb_build_object('team',t.id,'active',(r->>'active')::boolean and t.id is not null) order by n),'[]')
    from jsonb_array_elements(s.config->'rules') with ordinality x(r,n)
    left join private.teams t on t.workspace_id=s.workspace_id and lower(t.name)=lower(btrim(r->>'team'))));
create or replace function private.crm_routing_config(wid uuid) returns jsonb language sql stable set search_path='' as $$
  select coalesce((select s.config||jsonb_build_object(
      'fallback',coalesce((select t.name from private.teams t where t.workspace_id=wid and t.id::text=s.config->>'fallback'),''),
      'rules',(select coalesce(jsonb_agg(r||jsonb_build_object('team',coalesce(t.name,'')) order by n),'[]')
        from jsonb_array_elements(s.config->'rules') with ordinality x(r,n) left join private.teams t on t.workspace_id=wid and t.id::text=r->>'team'))
    from private.crm_routing_settings s where s.workspace_id=wid),'{
    "revision":"initial","method":"round_robin","fallback":"","returning":"won","primary":"","backup":"","missedAttempt":"automatic",
    "minutes":15,"zone":"Africa/Cairo","days":[1,2,3,4,7],"opens":"09:00","closes":"17:00","holidays":[],"rules":[]}'::jsonb)
$$;
do $$ begin
  perform pg_temp.patch('private.crm_save_routing(uuid,jsonb)',$q$values(wid,cfg||jsonb_build_object('revision',gen_random_uuid()))$q$,
    $q$values(wid,cfg||jsonb_build_object('revision',gen_random_uuid(),
      'fallback',case when cfg->>'fallback'='' then '' else private.team_id(wid,cfg->>'fallback')::text end,
      'rules',(select coalesce(jsonb_agg(x||jsonb_build_object('team',private.team_id(wid,x->>'team')) order by n),'[]')
        from jsonb_array_elements(cfg->'rules') with ordinality q(x,n))))$q$);
  perform pg_temp.patch('private.crm_update(uuid,uuid,jsonb)',$q$(config->>'fallback'=before_data->>'name'
          or config->'rules' @> jsonb_build_array(jsonb_build_object('team',before_data->>'name')))$q$,
    $q$(config->>'fallback'=target::text or config->'rules' @> jsonb_build_array(jsonb_build_object('team',target)))$q$);
  perform pg_temp.patch('private.rename_team(uuid,text,text)',$q$  update private.crm_routing_settings set config=config||jsonb_build_object('revision',gen_random_uuid(),
    'fallback',case when config->>'fallback'=old_name then new_name else config->>'fallback' end,
    'rules',(select coalesce(jsonb_agg(case when r->>'team'=old_name then r||jsonb_build_object('team',new_name) else r end order by n),'[]')
      from jsonb_array_elements(config->'rules') with ordinality x(r,n)))
    where workspace_id=wid and (config->>'fallback'=old_name or config->'rules' @> jsonb_build_array(jsonb_build_object('team',old_name)));$q$,
    $q$  update private.crm_routing_settings set config=config||jsonb_build_object('revision',gen_random_uuid()) where workspace_id=wid;$q$);
end $$;

do $$ declare fn regprocedure:='private.crm_routing_data(uuid)'; begin
  perform pg_temp.patch(fn,$q$'interest',coalesce(l.interest,l.source),$q$,$q$'interest',coalesce(l.interest,l.source),'name',case when perms ? 'contacts' then p.name end,$q$);
  perform pg_temp.patch(fn,$q$'staff',coalesce(staff,'[]'),$q$,$q$'staff',coalesce(staff,'[]'),
    'teams',coalesce((select jsonb_agg(t.name order by lower(t.name)) from private.teams t where t.workspace_id=wid and perms ? 'settings'),'[]'),$q$);
end $$;

-- 4. The next person in the team, by the workspace's method: in turns, or whoever has the fewest open leads.
create function private.crm_next_agent(wid uuid,team_name text,chosen uuid,skipped uuid) returns uuid language sql stable set search_path='' as $$
  select a.id from private.crm_agents(wid) a left join private.crm_rotations t on t.workspace_id=wid and t.team=team_name
  where a.agent and team_name=any(a.teams) and (chosen is null or a.id=chosen) and a.id is distinct from skipped
  order by case when private.crm_routing_config(wid)->>'method'='workload' then a.workload end,(a.id<=t.previous_agent),a.id limit 1
$$;
do $$ begin
  perform pg_temp.patch('private.crm_route(uuid,uuid,jsonb)',$q$      select a.id into picked from private.crm_agents(wid) a
        left join private.crm_rotations t on t.workspace_id=wid and t.team=dest
        where a.agent and dest=any(a.teams) and (preferred is null or preferred=a.id)
        order by case when cfg->>'method'='workload' then a.workload end,
          (a.id<=t.previous_agent),a.id limit 1;$q$,$q$      picked:=private.crm_next_agent(wid,dest,preferred,null);$q$);
end $$;

create index crm_lead_waiting on public.crm_lead_records(workspace_id,assigned_at)
  where connected is null and closed is null and deleted_at is null and not historical;
create or replace function public.process_crm_deadlines() returns integer language plpgsql security definer set search_path='' as $$
declare
  wid uuid; cfg jsonb; item record; target uuid; n integer:=0; stamp timestamptz:=clock_timestamp(); late timestamptz;
begin
  for wid in select workspace_id from private.crm_routing_settings
    where config->>'missedAttempt' in ('automatic','review') order by workspace_id
  loop
    if not pg_try_advisory_xact_lock(hashtextextended(wid::text,42)) then continue; end if;
    perform pg_advisory_xact_lock_shared(hashtextextended(wid::text,310));
    cfg:=private.crm_routing_config(wid);
    if coalesce(cfg->>'missedAttempt','remind') not in ('automatic','review') then continue; end if;
    late:=private.crm_due_cutoff(stamp,cfg||jsonb_build_object('minutes',private.crm_rules(wid)->'attemptMinutes'));
    for item in select l.id,l.owner_id,l.whatsapp_pending_at,private.team_name(wid,l.team_id) team,r.attribution,
        exists(select from private.crm_lead_owners o where o.workspace_id=wid and o.lead_id=l.id and o.reason='First attempt overdue') moved
      from public.crm_lead_records l join private.crm_people p on p.workspace_id=wid and p.id=l.person_id
      left join private.crm_routes r on r.workspace_id=wid and r.lead_id=l.id
      where l.workspace_id=wid and l.pipeline is not null and l.deleted_at is null and l.owner_id is not null and not l.pending and not l.released
        and not l.deadline_checked and not l.historical and l.closed is null and l.attempt is null and l.connected is null and not p.opt_out
        and l.assigned_at<=late
        -- Someone who got the lead by hand has the full time too.
        and not exists(select from private.crm_lead_owners o where o.workspace_id=wid and o.lead_id=l.id and o.ended_at is null and o.started_at>late)
        -- Whoever opened the number a moment ago may be on the phone.
        and not exists(select from private.crm_phone_views v where v.viewed_by=l.owner_id and v.viewed_at>stamp-interval '15 minutes' and v.kind='lead' and v.record_id=l.id)
        and not exists(select from private.crm_assignment_reviews q where q.workspace_id=wid and q.lead_id=l.id)
      order by l.assigned_at limit 50 for update of l skip locked
    loop
      target:=case when cfg->>'missedAttempt'='automatic' and not item.moved and item.whatsapp_pending_at is null
        then private.crm_next_agent(wid,item.team,null,item.owner_id) end;
      insert into private.crm_routes(workspace_id,lead_id,matches)
        values(wid,item.id,private.crm_match_rules(wid,item.id,coalesce(item.attribution,'{}')))
        on conflict(workspace_id,lead_id) do update set matches=excluded.matches;
      if target is null then
        perform private.crm_open_review(wid,item.id,'First attempt overdue',item.owner_id,item.team,null,false);
        update public.crm_lead_records set deadline_checked=true where workspace_id=wid and id=item.id;
      else
        update public.crm_lead_records set owner_id=target,assigned_at=stamp where workspace_id=wid and id=item.id;
        insert into private.crm_rotations values(wid,item.team,target)
          on conflict(workspace_id,team) do update set previous_agent=excluded.previous_agent;
        update private.crm_routes set notified_at=stamp where workspace_id=wid and lead_id=item.id;
        insert into private.crm_activity(workspace_id,lead_id,author_id,kind,event)
          values(wid,item.id,wid,'transfer',jsonb_build_object('previous',item.owner_id,'owner',target,
            'reason','First attempt overdue','automated',true));
      end if;
      n:=n+1;
    end loop;
  end loop;
  perform private.crm_remind(clock_timestamp());
  return n;
end $$;

-- 5. Reminders. The job runs every minute; each reminder is claimed once and skipped when it is more than six hours late.
alter table private.crm_tasks add column reminded_at timestamptz;
create index crm_tasks_waiting on private.crm_tasks(state,due) where state in ('scheduled','held');
create unique index inbox_lead_reminder on private.portal_notification_events(workspace_id,resource_id,subject_id,detail_code,(coalesce(crm_occurrence,resource_id)))
  where detail_code in ('attempt_due','contact_due','backup');
create function private.crm_remind(stamp timestamptz) returns void language plpgsql set search_path='' as $$
declare wid uuid; cfg jsonb; rules jsonb;
begin
  if not pg_try_advisory_xact_lock(hashtextextended('crm-reminders',0)) then return; end if;
  with waiting as (
    select t.workspace_id,t.id,t.lead_id,t.kind,t.due,l.owner_id,step.code
    from private.crm_tasks t join public.crm_lead_records l on l.workspace_id=t.workspace_id and l.id=t.lead_id
      join private.crm_people p on p.workspace_id=l.workspace_id and p.id=l.person_id
      cross join lateral (select case when t.kind='followup' then 'followup_due' when t.state='held' then 'feedback'
        when coalesce(t.ends,t.due)<=stamp then 'attendance' else 'meeting_soon' end) step(code)
      cross join lateral (select case step.code when 'followup_due' then t.due when 'feedback' then t.schedule_changed_at+interval '1 hour'
        when 'attendance' then coalesce(t.ends,t.due) else t.due-interval '15 minutes' end) moment(at)
    where ((t.state='scheduled' and t.due between stamp-interval '2 days' and stamp+interval '15 minutes') or (t.state='held' and t.kind='meeting' and t.schedule_changed_at>stamp-interval '8 hours'))
      and moment.at<=stamp and moment.at>stamp-interval '6 hours' and coalesce(t.reminded_at,'-infinity')<moment.at
      and l.closed is null and l.deleted_at is null and not p.opt_out and private.crm_inbox_eligible(t.workspace_id,t.lead_id,l.owner_id,t.kind)
  ), claimed as (
    update private.crm_tasks t set reminded_at=stamp from waiting w where t.workspace_id=w.workspace_id and t.id=w.id returning w.*
  )
  insert into private.portal_notification_events(workspace_id,area,action,subject_id,resource_id,crm_occurrence,detail_code,event_day)
    select c.workspace_id,'crm',c.kind,c.owner_id,c.lead_id,c.id,c.code,(c.due at time zone (private.crm_routing_config(c.workspace_id)->>'zone'))::date
    from claimed c order by c.due,c.id;
  for wid in select w.id from public.workspaces w where exists(select from public.crm_lead_records l
    where l.workspace_id=w.id and l.connected is null and l.closed is null and l.deleted_at is null and not l.historical) loop
    cfg:=private.crm_routing_config(wid); rules:=private.crm_rules(wid);
    insert into private.portal_notification_events(workspace_id,area,action,subject_id,resource_id,detail_code)
      select wid,'crm','assigned',l.owner_id,l.id,step.code
      from (values ('attempt_due',rules->'attemptMinutes'),('contact_due',rules->'contactMinutes')) step(code,minutes)
        cross join lateral (select private.crm_due_cutoff(stamp-interval '6 hours',cfg||jsonb_build_object('minutes',step.minutes)) after,
          private.crm_due_cutoff(stamp,cfg||jsonb_build_object('minutes',step.minutes)) until offset 0) span
        join public.crm_lead_records l on l.workspace_id=wid and l.assigned_at>span.after and l.assigned_at<=span.until
          and l.connected is null and l.closed is null and l.deleted_at is null and not l.historical and (step.code='contact_due' or l.attempt is null)
        join private.crm_people p on p.workspace_id=wid and p.id=l.person_id and not p.opt_out
      where private.crm_inbox_eligible(wid,l.id,l.owner_id,'assigned')
      on conflict do nothing;
    insert into private.portal_notification_events(workspace_id,area,action,subject_id,resource_id,crm_occurrence,detail_code)
      select wid,'crm','approval',nullif(cfg->>'backup','')::uuid,q.lead_id,q.id,'backup' from private.crm_assignment_reviews q
      where q.workspace_id=wid and q.due<=stamp and q.due>stamp-interval '6 hours'
        and private.crm_inbox_eligible(wid,q.lead_id,nullif(cfg->>'backup','')::uuid,'approval')
      on conflict do nothing;
  end loop;
end $$;

-- Who may see which notice. A reminder leaves the inbox when its work is done.
do $$ declare fn regprocedure:='private.portal_notification_visible(private.portal_notification_events,uuid,text,boolean,boolean)'; begin
  perform pg_temp.patch('private.crm_inbox_eligible(uuid,uuid,uuid,text)',$q$          and private.crm_routing_config(wid)->>'primary' in ('',recipient::text)$q$,
    $q$          and (private.crm_routing_config(wid)->>'primary' in ('',recipient::text) or (private.crm_routing_config(wid)->>'backup'=recipient::text
            and exists(select from private.crm_assignment_reviews q where q.workspace_id=wid and q.lead_id=lead and q.due<=clock_timestamp())))$q$);
  perform pg_temp.patch(fn,$q$    if event.action in ('duplicate','capture') then
      return (private.crm_for_member(event.workspace_id,viewer)->>'administrator')::boolean is true; end if;$q$,
    $q$    if event.action='capture' then return (private.crm_for_member(event.workspace_id,viewer)->>'administrator')::boolean is true; end if;
    if event.action='duplicate' then return exists(select from private.crm_for_member(event.workspace_id,viewer) v join private.crm_disputes q
      on q.workspace_id=event.workspace_id and q.decision is null and private.crm_can_match(event.workspace_id,v,viewer,q.candidates,q.historical)); end if;$q$);
  perform pg_temp.patch(fn,$q$t.id=event.crm_occurrence and t.state='scheduled')$q$,
    $q$t.id=event.crm_occurrence and (t.state='scheduled' or (t.state='held' and event.detail_code='feedback')))$q$);
  perform pg_temp.patch(fn,$q$    if event.action in ('assigned','qualification') and exists($q$,
    $q$    if event.detail_code in ('attempt_due','contact_due') and exists(select from public.crm_lead_records l where l.workspace_id=event.workspace_id
      and l.id=event.resource_id and (l.closed is not null or case event.detail_code when 'attempt_due' then l.attempt else l.connected end is not null)) then return false; end if;
    if event.action in ('assigned','qualification') and exists($q$);
  -- Email and push follow the choices people already make for the rest of the portal.
  perform pg_temp.patch('private.queue_notification_deliveries()',$q$('account','permissions','invitation','crm')$q$,$q$('account','permissions','invitation')$q$);
  perform pg_temp.patch('private.notification_delivery_allowed(bigint,uuid)',$q$  if role_name is null then return false; end if;$q$,
    $q$  if role_name is null then return false; end if;
  if event.area='crm' then return private.portal_notification_visible(event,actor,null,true,platform); end if;$q$);
  -- A workspace that sorts notices into topics hides every notice that is not on this list.
  perform pg_temp.patch('private.portal_notification_topic_catalog()',$q$'approved','returned','meeting','followup']$q$,
    $q$'approved','returned','meeting','followup','repeat','transferred','target','duplicate','capture']$q$);
end $$;
update private.portal_notification_topics t set revision=t.revision+1,mappings=array(select distinct x from unnest(t.mappings
    ||case when 'crm:assigned'=any(t.mappings) then array['crm:repeat','crm:transferred','crm:target'] else '{}' end
    ||case when 'crm:approval'=any(t.mappings) then array['crm:duplicate','crm:capture'] else '{}' end) x)
  where t.archived_at is null and t.mappings && array['crm:assigned','crm:approval'];

-- A waiting match is news for everyone who can decide about it.
drop function private.notify_crm_admins(uuid,text);
create function private.notify_crm_admins(wid uuid,kind text,candidates uuid[] default '{}') returns void
language sql security definer set search_path='' as $$
  insert into private.portal_notification_events(workspace_id,area,action,actor_id,subject_id)
  select wid,'crm',kind,auth.uid(),m.user_id from public.workspace_members m
  where m.workspace_id=wid and m.user_id is distinct from auth.uid()
    and not exists(select from private.portal_notification_events e where e.subject_id=m.user_id and e.workspace_id=wid
      and e.area='crm' and e.action=kind and e.happened_at>now()-interval '30 days'
      and not exists(select from private.portal_notification_reads r where r.user_id=m.user_id and r.event_id=e.id))
    and private.crm_can_match(wid,private.crm_for_member(wid,m.user_id),m.user_id,candidates,false)
$$;
do $$ begin
  perform pg_temp.patch('private.capture_waiting_notice()',$q$private.notify_crm_admins(new.workspace_id,'duplicate')$q$,$q$private.notify_crm_admins(new.workspace_id,'duplicate',new.candidates)$q$);
end $$;

revoke all on function private.crm_find_match(uuid,text,text,text,timestamptz,uuid),private.crm_can_match(uuid,jsonb,uuid,uuid[],boolean),
  private.crm_waiting_matches(uuid,jsonb),private.crm_next_agent(uuid,text,uuid,uuid),private.crm_remind(timestamptz),private.notify_crm_admins(uuid,text,uuid[])
  from public,anon,authenticated,service_role;
drop function pg_temp.patch(regprocedure,text,text);
notify pgrst,'reload schema';
