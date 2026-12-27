-- Phase 3: isolation and privacy.
-- Every table gets row security. A phone number is hidden until its lead's owner reads it or someone else clicks, and each click is written down.
-- Export is for Super Admins, Owners and Admins only. The large command function becomes one function per change.
set local lock_timeout='4s';

create function pg_temp.patch(fn regprocedure,before_text text,after_text text) returns void language plpgsql as $$
declare body text:=pg_get_functiondef(fn);
begin
  if strpos(body,before_text)=0 then raise exception '% changed near: %',fn,left(before_text,80); end if;
  execute replace(body,before_text,after_text);
end $$;

-- 1. Row security on the 14 tables that had none. No browser role has rights on them, so this only closes the door twice.
do $$
declare t text;
begin
  foreach t in array array['crm_activity_log','crm_config','crm_history','crm_roles','agent_workspace_grants','api_rate_buckets','collection_checkpoints',
    'collection_credit_limits','collection_dispatch','collection_leases','workspace_asset_cleanup','workspace_asset_uploads','workspace_invites','workspace_provider_credentials'] loop
    execute format('alter table private.%I enable row level security',t);
  end loop;
end $$;
revoke execute on function private.reset_meta_page_only() from public,anon,authenticated;

-- 2. Which leads the signed-in person can see, in each workspace where they have a CRM role. A query asks this once, not once per lead.
create function private.crm_reach(needs text default null) returns table(workspace_id uuid,scope text,team_id uuid)
language sql stable security definer set search_path='' as $$
  select w.id,v->>'scope',t.id
  from (select m.workspace_id id from public.workspace_members m where m.user_id=(select auth.uid())
    union select id from public.workspaces where private.is_platform_admin()) w
  cross join lateral (select private.crm_context(w.id) v offset 0) viewer
  left join private.teams t on v->>'scope'='team' and t.workspace_id=w.id and v->'teams' ? t.name
  where v->>'scope' in ('workspace','team','assigned') and (needs is null or v->'permissions' ? needs)
$$;

drop policy crm_visible_records on public.crm_lead_records;
create policy crm_visible_records on public.crm_lead_records for select to authenticated using (
  workspace_id in (select r.workspace_id from private.crm_reach() r where r.scope='workspace')
  or (workspace_id,team_id) in (select r.workspace_id,r.team_id from private.crm_reach() r where r.scope='team')
  or (owner_id=(select auth.uid()) and workspace_id in (select r.workspace_id from private.crm_reach() r where r.scope='assigned')));

-- What belongs to a lead follows the lead. These rules are ready for the new list and record; no browser role can read these tables,
-- or the person of a lead, until a screen needs them.
do $$
declare t text; needs text;
begin
  for t,needs in values('crm_lead_sources',null),('crm_lead_owners',null),('crm_lead_tags',null),('crm_tasks',null),('crm_activity_log','history') loop
    execute format('create policy follows_the_lead on private.%1$I for select to authenticated using (
      exists(select from public.crm_lead_records l where l.workspace_id=%1$I.workspace_id and l.id=%1$I.lead_id)%2$s)',t,
      case when needs is not null then format(' and workspace_id in (select r.workspace_id from private.crm_reach(%L) r)',needs) end);
  end loop;
end $$;
create policy follows_the_lead on private.crm_people for select to authenticated using (
  exists(select from public.crm_lead_records l where l.workspace_id=crm_people.workspace_id and l.person_id=crm_people.id)
  and workspace_id in (select r.workspace_id from private.crm_reach('contacts') r));
create policy owner_of_the_lead on private.crm_phones for select to authenticated using (
  exists(select from public.crm_lead_records l where l.workspace_id=crm_phones.workspace_id and l.person_id=crm_phones.person_id and l.owner_id=(select auth.uid()))
  and workspace_id in (select r.workspace_id from private.crm_reach('contacts') r));
do $$
declare t text;
begin
  foreach t in array array['teams','team_members','tags'] loop
    execute format('create policy own_workspace on private.%I for select to authenticated using ((select private.current_account_is_approved())
      and (workspace_id in (select m.workspace_id from public.workspace_members m where m.user_id=(select auth.uid())) or (select private.is_platform_admin())))',t);
  end loop;
end $$;

-- 3. Phone numbers. The start and the last two digits stay readable, so people can tell numbers apart.
create function private.hide_phone(phone text) returns text language sql immutable set search_path='' as $$
  select case when length(phone)>=11 then left(phone,4) else left(phone,1) end||'••••••'||right(phone,2)
$$;
create function private.crm_contact(person private.crm_people,own boolean) returns jsonb language sql immutable set search_path='' as $$
  select jsonb_build_object('name',person.name,'optOut',person.opt_out)||case when own or person.phone='' then jsonb_build_object('phone',person.phone)
    else jsonb_build_object('hidden',private.hide_phone(person.phone)) end
$$;
-- An answer that carries the raw inquiry: its number is swapped for the hidden form.
create function private.hide_input(input jsonb) returns jsonb language sql immutable set search_path='' as $$
  select case when coalesce(input->>'phone','')='' then input else (input-'phone')||jsonb_build_object('hidden',private.hide_phone(input->>'phone')) end
$$;

create table private.crm_phone_views(
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  kind text not null check(kind in ('lead','review','form')),
  record_id uuid not null,
  phone text not null,
  viewed_by uuid not null,
  viewed_at timestamptz not null default clock_timestamp()
);
comment on column private.crm_phone_views.phone is 'The hidden form of the number that was opened';
create index crm_phone_views_recent on private.crm_phone_views(workspace_id,viewed_at desc);
alter table private.crm_phone_views enable row level security;

create function private.crm_phone(wid uuid,kind text,record uuid) returns text language plpgsql security definer set search_path='' as $$
declare v jsonb:=private.crm_context(wid); number text;
begin
  if (v->'permissions' ? 'contacts') is not true then raise insufficient_privilege; end if;
  if kind='lead' then
    select coalesce(p.phone,l.contact->>'phone') into number from public.crm_lead_records l
      left join private.crm_people p on p.workspace_id=wid and p.id=l.person_id
      where l.workspace_id=wid and l.id=record and case when l.deleted_at is null
        then private.crm_visible(v,auth.uid(),l.owner_id,private.team_name(wid,l.team_id))
        else private.crm_can_recycle(v,auth.uid(),l.owner_id,private.team_name(wid,l.team_id)) end;
  -- Inquiries in review are no leads yet. Only administrators decide about them.
  elsif kind='review' and v ? 'administrator' then
    select input->>'phone' into number from private.crm_disputes where workspace_id=wid and id=record and decision is null;
  elsif kind='form' and v ? 'administrator' then
    select input->>'phone' into number from private.crm_submissions where workspace_id=wid and id=record and state in ('review','failed');
  end if;
  if coalesce(number,'')='' then raise insufficient_privilege; end if;
  insert into private.crm_phone_views(workspace_id,kind,record_id,phone,viewed_by) values(wid,kind,record,private.hide_phone(number),auth.uid());
  return number;
end $$;
create function public.crm_phone(wid uuid,kind text,record uuid) returns text language sql set search_path='' as $$ select private.crm_phone(wid,kind,record) $$;

-- Every answer that held a number. The lists and the record all go through the first one.
select pg_temp.patch('private.crm_project_record(uuid,uuid,uuid,text)',$q$jsonb_build_object('name',person.name,'phone',person.phone,'optOut',person.opt_out)$q$,
  $q$private.crm_contact(person,actor=(base->>'owner_id')::uuid)$q$);
select pg_temp.patch('private.crm_base_projection(uuid,uuid,uuid,text)',$q$jsonb_build_object('contact',details.contact)$q$,
  $q$jsonb_build_object('contact',case when item.owner_id=actor then details.contact else private.hide_input(details.contact) end)$q$);
select pg_temp.patch('private.crm_recycle(uuid,jsonb)','p.name,p.phone,l.closed',
  $q$p.name,case when l.owner_id=actor_id or p.phone='' then p.phone end phone,case when l.owner_id is distinct from actor_id and p.phone<>'' then private.hide_phone(p.phone) end hidden,l.closed$q$);
select pg_temp.patch('private.crm_intake_current(uuid,jsonb)',$q$'name',p.name,'phone',p.phone,'interest'$q$,
  $q$'name',p.name,'hidden',private.hide_phone(p.phone),'same',p.phone=regexp_replace(r.number,'[ ()-]','','g'),'interest'$q$);
select pg_temp.patch('private.crm_intake_current(uuid,jsonb)',$q$jsonb_agg(to_jsonb(r)||jsonb_build_object('candidates'$q$,$q$jsonb_agg(to_jsonb(r)-'number'||jsonb_build_object('candidates'$q$);
select pg_temp.patch('private.crm_intake_current(uuid,jsonb)','select id,source,account,historical,input,created_at,reason,candidates from private.crm_disputes',
  $q$select id,source,account,historical,private.hide_input(input) input,input->>'phone' number,created_at,reason,candidates from private.crm_disputes$q$);
select pg_temp.patch('private.crm_social(uuid,jsonb)','select id,channel,account,input,reason,arrived','select id,channel,account,private.hide_input(input) input,reason,arrived');
-- An empty number in a reviewed form means "keep the one we received".
select pg_temp.patch('private.crm_social(uuid,jsonb)',$q$and jsonb_typeof(value)='string';$q$,$q$and jsonb_typeof(value)='string' and (key<>'phone' or value<>'""');$q$);
select pg_temp.patch('private.crm_ai(uuid,jsonb)',$q$p.phone=raw#>>'{contact,phone}'$q$,
  $q$p.phone=(select nullif(o.phone,'') from public.crm_lead_records x join private.crm_people o on o.workspace_id=wid and o.id=x.person_id where x.workspace_id=wid and x.id=lid)$q$);

-- A search must not be a way to guess a hidden number digit by digit. For other people's leads it needs at least 9 digits.
select pg_temp.patch('private.crm_find(uuid,text,jsonb,integer)','strpos(c.phone,f_phone)>0',$q$(strpos(c.phone,f_phone)>0 and (l.owner_id=actor or length(ltrim(f_phone,'+'))>=9))$q$);
select pg_temp.patch('private.crm_recycle(uuid,jsonb)',$q$t.name,p.name,p.phone)),query)>0)$q$,
  $q$t.name,p.name)),query)>0 or (query ~ '^[+0-9 ()-]+$' and strpos(p.phone,regexp_replace(query,'[ ()-]','','g'))>0
          and (l.owner_id=actor_id or length(regexp_replace(query,'[+ ()-]','','g'))>=9)))$q$);
select pg_temp.patch('private.crm_list_desk(uuid,text,text,text,integer)','strpos(p.phone,query)>0',$q$(strpos(p.phone,query)>0 and (l.owner_id=actor or length(ltrim(query,'+'))>=9))$q$);
select pg_temp.patch('private.crm_list_desk(uuid,text,text,text,integer)','select l.id,l.received_at,l.team,l.interest,l.source
    from','select l.id,l.received_at,l.team,l.interest,l.source,l.owner_id
    from');

-- The people who manage CRM roles see who opened which number. The lead is named by its number, not by the person.
select pg_temp.patch('private.crm_settings(uuid)',$q$limit 100) h),'[]')
  );$q$,$q$limit 100) h),'[]'),
    'phones',coalesce((select jsonb_agg(h order by at desc) from (
      select x.viewed_at at,x.viewed_by actor,x.kind,x.phone,l.number lead from private.crm_phone_views x
      left join public.crm_lead_records l on x.kind='lead' and l.workspace_id=wid and l.id=x.record_id
      where x.workspace_id=wid order by x.viewed_at desc limit 100) h),'[]')
  );$q$);

-- 4. Export. The administrators have the right by themselves, so no custom role may hold it.
update private.crm_roles set permissions=array_remove(permissions,'export') where 'export'=any(permissions);
alter table private.crm_roles add constraint export_is_for_administrators check(not 'export'=any(permissions));
select pg_temp.patch('private.crm_export_leads(uuid,uuid[])',$q$'phone',entry#>>'{contact,phone}',$q$,$q$'phone',case when entry ? 'contact' then (select p.phone from public.crm_lead_records x
      join private.crm_people p on p.workspace_id=wid and p.id=x.person_id where x.workspace_id=wid and x.id=(entry->>'id')::uuid) end,$q$);

-- 5. One function per change. Each takes the opened change, does one thing and hands it on. crm_journey_command only puts them in order.
create type private.crm_change as (
  wid uuid,actor uuid,viewer jsonb,rules jsonb,pipe jsonb,at timestamptz,
  lead public.crm_lead_records,person private.crm_people,answers jsonb,
  kind text,event jsonb,filled jsonb,credit uuid,qualified boolean,lost boolean
);

-- Opens a lead for one kind of change, or refuses it.
create function private.crm_open_lead(w private.crm_change,lid uuid,op text) returns private.crm_change language plpgsql set search_path='' as $$
declare perms jsonb:=w.viewer->'permissions';
begin
  select l into w.lead from public.crm_lead_records l where l.workspace_id=w.wid and l.id=lid and l.deleted_at is null for update;
  if not found or not private.crm_visible(w.viewer,w.actor,(w.lead).owner_id,private.team_name(w.wid,(w.lead).team_id)) then raise insufficient_privilege; end if;
  if (w.lead).pipeline is null then raise no_data_found; end if;
  if op in ('approve','return') then
    if not perms ? 'approve' or (w.lead).review is distinct from 'pending' or w.actor=(w.lead).submitted_by then raise insufficient_privilege; end if;
  elsif op in ('transfer','pipeline','accept') then
    if not perms ? 'assign' then raise insufficient_privilege; end if;
  elsif (perms ? 'edit' and (w.actor=(w.lead).owner_id or perms ? 'edit_team')) is not true then raise insufficient_privilege; end if;
  if (w.lead).closed is not null and op not in ('note','task','transfer','convert','profile') and not ((w.lead).closed='lost' and op='move') then
    raise check_violation using message='This inquiry is closed'; end if;
  return w;
end $$;

create function private.crm_add_lead(w private.crm_change,cmd jsonb) returns private.crm_change language plpgsql set search_path='' as $$
declare perms jsonb:=w.viewer->'permissions'; pipe_id text:=nullif(cmd->>'pipeline',''); owner_arg uuid:=coalesce(nullif(cmd->>'owner','')::uuid,w.actor);
  person uuid:=nullif(cmd->>'person','')::uuid; matches text[]; lid uuid; source_arg text:=coalesce(nullif(trim(cmd->>'source'),''),'Manual');
begin
  if not perms ? 'create' or not perms ? 'contacts' or w.viewer->>'scope'='none' or (owner_arg<>w.actor and not perms ? 'assign')
    then raise insufficient_privilege; end if;
  if nullif(btrim(cmd->>'interest'),'') is null then raise check_violation using message='Enter the inquiry interest'; end if;
  if w.rules->>'selection'='manual' and (pipe_id is null or not perms ? 'assign') then
    raise check_violation using message='A manager must select the pipeline'; end if;
  if not perms ? 'assign' then pipe_id:=null; end if;
  if pipe_id is null and w.rules->>'selection'='automatic' then
    select array_agg(distinct x->>'id') into matches from jsonb_array_elements(w.rules->'pipelines') x,jsonb_array_elements_text(x->'matches') term
      where lower(term) in (lower(cmd->>'source'),lower(cmd->>'interest'),lower(cmd->>'campaign'),lower(cmd->>'form'));
    if cardinality(matches)>1 then raise check_violation using message='Multiple pipelines match. Ask a manager to select one.'; end if;
    pipe_id:=matches[1];
  end if;
  if person is null then
    if nullif(btrim(cmd->>'name'),'') is null or coalesce(cmd->>'phone','') !~ '^[+]?[0-9]{6,15}$'
      then raise check_violation using message='Enter a name and valid phone number'; end if;
    insert into private.crm_people(workspace_id,name,phone) values(w.wid,btrim(cmd->>'name'),cmd->>'phone') returning id into person;
  elsif not exists(select from public.crm_lead_records l where l.workspace_id=w.wid and l.person_id=person and l.pipeline is not null and l.deleted_at is null
    and private.crm_visible(w.viewer,w.actor,l.owner_id,private.team_name(w.wid,l.team_id))) then raise insufficient_privilege; end if;
  insert into public.crm_leads(workspace_id,owner_id,team,interest,source) values(w.wid,owner_arg,
    coalesce(nullif(btrim(cmd->>'team'),''),w.viewer#>>'{teams,0}','General'),btrim(cmd->>'interest'),source_arg) returning id into lid;
  insert into private.crm_details(workspace_id,lead_id,customer_id) values(w.wid,lid,person);
  insert into private.crm_journeys(workspace_id,lead_id,person_id,pipeline,stage) values(w.wid,lid,person,coalesce(pipe_id,w.rules#>>'{pipelines,0,id}'),'new');
  select l into strict w.lead from public.crm_lead_records l where l.workspace_id=w.wid and l.id=lid;
  w.event:=jsonb_build_object('owner',owner_arg,'source',source_arg,'campaign',cmd->>'campaign','form',cmd->>'form','ad',cmd->>'ad');
  return w;
end $$;

-- Checks that a person can own leads in a team, and that the signed-in person may give them to that team.
create function private.crm_check_owner(w private.crm_change,cmd jsonb) returns void language plpgsql set search_path='' as $$
declare owner_arg uuid:=coalesce(nullif(cmd->>'owner','')::uuid,w.actor); team_arg text:=coalesce(nullif(btrim(cmd->>'team'),''),w.viewer#>>'{teams,0}','General');
  other jsonb:=private.crm_for_member(w.wid,owner_arg);
begin
  if (owner_arg<>w.actor and private.is_platform_admin_actor(owner_arg) and not private.is_platform_admin())
    or other is null or other->>'scope'='none' or length(team_arg)>50 or (w.viewer->>'scope'='team' and not w.viewer->'teams' ? team_arg)
    or (not (other ? 'administrator') and not other->'teams' ? team_arg
      and (jsonb_array_length(other->'teams')>0 or team_arg<>'General' or other->>'scope'='team'))
    then raise insufficient_privilege; end if;
end $$;

create function private.crm_assign_lead(w private.crm_change,cmd jsonb) returns private.crm_change language plpgsql set search_path='' as $$
declare owner_arg uuid:=coalesce(nullif(cmd->>'owner','')::uuid,w.actor); team_arg text:=coalesce(nullif(btrim(cmd->>'team'),''),w.viewer#>>'{teams,0}','General');
begin
  update public.crm_lead_records set owner_id=owner_arg,team_id=private.team_id(w.wid,team_arg),released=false
    where workspace_id=w.wid and id=(w.lead).id and not pending;
  if not found then raise check_violation; end if;
  w.event:=jsonb_build_object('previous',(w.lead).owner_id,'owner',owner_arg,'team',team_arg);
  if (w.lead).attempt is null then w.lead.assigned_at:=now(); end if;
  return w;
end $$;

create function private.crm_change_pipeline(w private.crm_change,cmd jsonb) returns private.crm_change language plpgsql set search_path='' as $$
begin
  if (w.lead).qualified_at is not null or (w.lead).review='pending' then raise check_violation; end if;
  w.event:=jsonb_build_object('previous',(w.lead).pipeline,'pipeline',nullif(cmd->>'pipeline',''));
  w.lead.pipeline:=nullif(cmd->>'pipeline',''); w.lead.stage:='new';
  return w;
end $$;

-- Name, number and answers. A lead that then meets the criteria becomes qualified by itself.
create function private.crm_save_profile(w private.crm_change,cmd jsonb) returns private.crm_change language plpgsql set search_path='' as $$
begin
  w.filled:=coalesce(cmd->'values','{}');
  if cmd->>'kind'='profile' and cmd ? 'name' then
    -- Without a number the saved one stays, because the person may never have seen it.
    if not w.viewer->'permissions' ? 'contacts' or nullif(trim(cmd->>'name'),'') is null or (cmd ? 'phone' and coalesce(cmd->>'phone','') !~ '^[+]?[0-9]{6,15}$')
      then raise check_violation; end if;
    update private.crm_people set name=trim(cmd->>'name'),phone=coalesce(cmd->>'phone',phone),opt_out=coalesce((cmd->>'optOut')::boolean,opt_out)
      where workspace_id=w.wid and id=(w.lead).person_id;
  end if;
  w.answers:=private.crm_profile(w.wid,(w.lead).id,w.viewer,w.rules,w.filled);
  if coalesce(w.pipe->>'method',w.rules->>'method')='criteria' and (w.lead).qualified_at is null and (w.lead).closed is null
    and (w.lead).review is distinct from 'pending' and private.crm_requirements(w.rules,w.pipe,'qualified',w.answers) then
    w.qualified:=true; w.credit:=(w.lead).owner_id;
  end if;
  return w;
end $$;

create function private.crm_log_call(w private.crm_change,cmd jsonb) returns private.crm_change language plpgsql set search_path='' as $$
declare outcome text:=cmd->>'outcome'; detail text;
begin
  if not w.viewer->'permissions' ? 'contacts' or (w.person).opt_out or (w.actor is distinct from (w.lead).owner_id and not w.viewer ? 'administrator')
    then raise insufficient_privilege; end if;
  if outcome is null or not (w.rules->'outcomes' ? outcome) then raise check_violation; end if;
  for detail in select jsonb_array_elements_text(w.rules->'outcomes'->outcome) loop
    if nullif(btrim(cmd->>detail),'') is null then raise check_violation using message='Complete all required call details'; end if;
  end loop;
  if outcome not in ('Failed','Reply') then w.lead.attempt:=coalesce((w.lead).attempt,w.at); end if;
  if outcome not in ('Failed','Sent','No answer') then w.lead.connected:=coalesce((w.lead).connected,w.at); end if;
  w.event:=jsonb_build_object('outcome',outcome,'note',cmd->>'note','reason',cmd->>'reason','next',cmd->>'next','due',nullif(cmd->>'due','')::timestamptz);
  return w;
end $$;

-- Plans a follow-up or a meeting, by itself or as the next step of a call.
create function private.crm_plan_next(w private.crm_change,cmd jsonb) returns void language plpgsql set search_path='' as $$
declare due_at timestamptz:=nullif(cmd->>'due','')::timestamptz;
begin
  if due_at is null or not isfinite(due_at) then raise check_violation; end if;
  insert into private.crm_tasks(workspace_id,lead_id,kind,due,note)
    values(w.wid,(w.lead).id,case when cmd->>'kind'='meeting' or cmd->>'outcome'='Meeting scheduled' then 'meeting' else 'followup' end,
      due_at,coalesce(nullif(cmd->>'next',''),cmd->>'note'));
end $$;

create function private.crm_finish_task(w private.crm_change,cmd jsonb) returns private.crm_change language plpgsql set search_path='' as $$
declare task private.crm_tasks; state_arg text:=cmd->>'state'; due_at timestamptz:=nullif(cmd->>'due','')::timestamptz;
begin
  select * into task from private.crm_tasks where workspace_id=w.wid and lead_id=(w.lead).id and id=(cmd->>'task')::uuid for update;
  if not found or (task.state<>'scheduled' and not (task.state='held' and task.feedback is null and state_arg='done'))
    or (task.kind='followup' and state_arg not in ('done','cancelled','scheduled'))
    or (task.kind='meeting' and state_arg='done' and task.state<>'held') then raise check_violation; end if;
  if state_arg='scheduled' and due_at is null then raise check_violation; end if;
  if task.kind='meeting' and state_arg='done' and exists(select from jsonb_array_elements_text(w.rules->'feedback') q
    where nullif(trim(cmd->'feedback'->>q),'') is null) then raise check_violation using message='Complete meeting feedback'; end if;
  update private.crm_tasks set state=state_arg,due=coalesce(due_at,due),
    feedback=case when task.kind='meeting' and state_arg='done' then cmd->'feedback' end where workspace_id=w.wid and id=task.id;
  w.kind:=task.kind||' '||state_arg;
  w.event:=jsonb_build_object('due',coalesce(due_at,task.due),'feedback',cmd->'feedback');
  return w;
end $$;

create function private.crm_change_stage(w private.crm_change,cmd jsonb) returns private.crm_change language plpgsql set search_path='' as $$
declare goal text:=cmd->>'stage'; method text:=coalesce(w.pipe->>'method',w.rules->>'method'); st jsonb; phase text;
begin
  select x into st from jsonb_array_elements(w.pipe->'stages') x where x->>'id'=goal;
  phase:=private.crm_phase(st);
  if goal='won' then raise check_violation using message='Enter the deal value to close this deal'; end if;
  if st is null or (w.lead).review='pending' or not private.crm_requirements(w.rules,w.pipe,goal,w.answers) then
    raise check_violation using message='Check required stage fields or qualification'; end if;
  w.event:=w.event||jsonb_build_object('stage',st->>'name','from',(select x->>'name' from jsonb_array_elements(w.pipe->'stages') x where x->>'id'=(w.lead).stage));
  if phase='unqualified' then
    w.lost:=(w.lead).closed is null;
    w.lead.closed:='lost'; w.lead.stage:=goal;
    w.lead.deal:=coalesce((w.lead).deal,'{}')||jsonb_build_object('reason',coalesce(nullif(btrim(cmd->>'reason'),''),st->>'name'),
      'actual',case when w.lost then to_jsonb(w.at) else coalesce((w.lead).deal->'actual',to_jsonb(w.at)) end);
    if cmd->>'kind'='move' then w.event:=w.event||jsonb_build_object('reason',(w.lead).deal->'reason'); end if;
    return w;
  end if;
  if phase='qualified' and (w.lead).qualified_at is null then
    if method='ai' then raise check_violation using message='Review the qualification with the assistant first'; end if;
    if not private.crm_requirements(w.rules,w.pipe,'qualified',w.answers) then
      raise check_violation using message='Check required fields and qualification criteria'; end if;
  end if;
  if (w.lead).closed is not null then
    w.lead.closed:=null; w.lead.deal:=nullif(jsonb_strip_nulls((w.lead).deal-'reason'-'actual'),'{}');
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

-- Asks for a qualification, or approves or returns one that waits.
create function private.crm_review_lead(w private.crm_change,cmd jsonb) returns private.crm_change language plpgsql set search_path='' as $$
declare op text:=cmd->>'kind';
begin
  if op='return' then
    if nullif(trim(cmd->>'reason'),'') is null then raise check_violation; end if;
    w.lead.review:='returned'; w.event:=jsonb_build_object('reason',cmd->>'reason');
    return w;
  end if;
  if (w.lead).qualified_at is not null or (op='qualify' and (w.lead).review='pending') or not private.crm_requirements(w.rules,w.pipe,'qualified',w.answers)
    then raise check_violation using message='Check required fields and qualification criteria'; end if;
  if coalesce(w.pipe->>'method',w.rules->>'method')='review' and op='qualify' then
    w.lead.review:='pending'; w.lead.submitted_by:=w.actor; w.kind:='review requested';
  else
    w.qualified:=true;
    if op='approve' then w.credit:=(w.lead).submitted_by; end if;
  end if;
  return w;
end $$;

create function private.crm_accept_handoff(w private.crm_change) returns private.crm_change language plpgsql set search_path='' as $$
begin
  if w.pipe->>'goal'='sale' or (w.lead).handoff_at is not null or (w.lead).qualified_at is null then raise check_violation; end if;
  w.lead.handoff_at:=w.at;
  if w.pipe->>'goal'='handoff' then w.lead.closed:='handoff'; end if;
  return w;
end $$;

create function private.crm_save_deal(w private.crm_change,cmd jsonb) returns private.crm_change language plpgsql set search_path='' as $$
declare op text:=cmd->>'kind'; st jsonb;
begin
  if (op='lost' and (w.lead).review='pending') or w.pipe->>'goal'='handoff' or (op='won' and (w.lead).qualified_at is null
      and (coalesce(w.pipe->>'method',w.rules->>'method') in ('review','ai') or not private.crm_requirements(w.rules,w.pipe,'qualified',w.answers)))
    or (op='lost' and nullif(trim(cmd->>'reason'),'') is null) then raise check_violation; end if;
  if op<>'lost' and (coalesce(cmd->>'value','') !~ '^[0-9]{1,14}([.][0-9]{1,2})?$' or coalesce(cmd->>'currency','') !~ '^[A-Z]{3}$')
    then raise check_violation using message='Enter a valid amount and three-letter currency'; end if;
  w.lead.deal:=jsonb_build_object('value',nullif(cmd->>'value','')::numeric,'currency',cmd->>'currency','expected',nullif(cmd->>'expected','')::date,'reason',cmd->>'reason');
  if op<>'deal' then w.lead.closed:=op; w.lead.deal:=(w.lead).deal||jsonb_build_object('actual',w.at); end if;
  w.event:=(w.lead).deal;
  if op='lost' then
    select x into st from jsonb_array_elements(w.pipe->'stages') x where private.crm_phase(x)='unqualified'
      and x->>'id'=coalesce(nullif(cmd->>'stage',''),case when (w.lead).qualified_at is null then 'not-interested' else 'qualified-lost' end);
    w.lead.stage:=coalesce(st->>'id',(w.lead).stage);
  elsif op='won' then
    w.qualified:=(w.lead).qualified_at is null;
    w.lead.stage:=case when w.pipe->'stages' @> '[{"id":"won"}]' then 'won' when w.qualified then 'qualified' else (w.lead).stage end;
  end if;
  return w;
end $$;

-- Writes the history, a new customer if the rules say so, and the lead itself.
create function private.crm_save_change(w private.crm_change,op text) returns void language plpgsql set search_path='' as $$
declare why text;
begin
  if op not in ('approve','qualify') or not w.qualified then
    insert into private.crm_activity(workspace_id,lead_id,author_id,credited_to,kind,event,field_values)
      values(w.wid,(w.lead).id,w.actor,w.actor,w.kind,jsonb_strip_nulls(w.event),w.filled);
  end if;
  if w.lost then
    insert into private.crm_activity(workspace_id,lead_id,author_id,credited_to,kind,event) values(w.wid,(w.lead).id,w.actor,w.actor,'lost',(w.lead).deal);
  end if;
  if w.qualified then
    w.lead.qualified_at:=w.at; w.lead.review:=null;
    if op not in ('move','call','won') then w.lead.stage:='qualified'; end if;
    insert into private.crm_activity(workspace_id,lead_id,author_id,credited_to,kind,event,field_values)
      values(w.wid,(w.lead).id,w.actor,w.credit,'qualified',jsonb_build_object('method',coalesce(w.pipe->>'method',w.rules->>'method'),
        'automated',op in ('profile','create'),'submittedBy',(w.lead).submitted_by),w.answers);
  end if;
  why:=case when op='convert' then 'manual' when w.rules->>'conversion'='won' and op='won' then 'won'
    when w.rules->>'conversion'='stage' and (w.lead).pipeline=w.rules->>'conversionPipeline' and (w.lead).stage=w.rules->>'conversionStage'
      and (op in ('move','call','won','create','pipeline') or w.qualified) then 'stage' end;
  if why is not null and (w.person).customer_since is null then
    update private.crm_people set customer_since=w.at,converted_by=why where workspace_id=w.wid and id=(w.lead).person_id;
    if op<>'convert' then
      insert into private.crm_activity(workspace_id,lead_id,author_id,kind,event)
        values(w.wid,(w.lead).id,w.actor,'converted',jsonb_build_object('method',why,'automated',true));
    end if;
  end if;
  update public.crm_lead_records set pipeline=(w.lead).pipeline,stage=(w.lead).stage,review=(w.lead).review,submitted_by=(w.lead).submitted_by,
    assigned_at=(w.lead).assigned_at,attempt=(w.lead).attempt,connected=(w.lead).connected,qualified_at=(w.lead).qualified_at,
    handoff_at=(w.lead).handoff_at,closed=(w.lead).closed,deal=(w.lead).deal where workspace_id=w.wid and id=(w.lead).id;
end $$;

create or replace function private.crm_journey_command(wid uuid,token uuid,cmd jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare w private.crm_change; op text:=cmd->>'kind'; result jsonb;
begin
  w.wid:=wid; w.actor:=auth.uid(); w.viewer:=private.crm_context(wid); w.at:=clock_timestamp();
  w.kind:=op; w.event:='{}'; w.filled:='{}'; w.credit:=w.actor; w.qualified:=false; w.lost:=false;
  if w.viewer is null or op is null or token is null or octet_length(cmd::text)>262144 then raise insufficient_privilege; end if;
  -- The same request sent twice gives the first answer again.
  insert into private.crm_requests(workspace_id,actor,token) values(wid,w.actor,token) on conflict do nothing;
  if not found then
    select r.result into result from private.crm_requests r where r.workspace_id=wid and r.actor=w.actor and r.token=$2;
    if result->>'id' is not null and private.crm_project(wid,w.actor,(result->>'id')::uuid,'search') is null then raise insufficient_privilege; end if;
    return result;
  end if;
  if op='configure' then
    perform private.crm_publish(wid,w.viewer,cmd->'config');
    update private.crm_requests r set result='{}' where r.workspace_id=wid and r.actor=w.actor and r.token=$2;
    return '{}'::jsonb;
  end if;
  perform pg_advisory_xact_lock_shared(hashtextextended(wid::text,310));
  w.rules:=private.crm_rules(wid);
  w:=case when op='create' then private.crm_add_lead(w,cmd) else private.crm_open_lead(w,nullif(cmd->>'id','')::uuid,op) end;
  if op='pipeline' then w:=private.crm_change_pipeline(w,cmd); end if;
  if op in ('create','transfer') then perform private.crm_check_owner(w,cmd); end if;
  if op='transfer' then w:=private.crm_assign_lead(w,cmd); end if;

  select x into w.pipe from jsonb_array_elements(w.rules->'pipelines') x where x->>'id'=(w.lead).pipeline;
  if not found then raise check_violation using message='Select an active pipeline'; end if;
  select p into strict w.person from private.crm_people p where p.workspace_id=wid and p.id=(w.lead).person_id for update;
  w.answers:=(w.lead).fields||(w.person).answers;
  case
    when op in ('create','profile') then w:=private.crm_save_profile(w,cmd);
    when op='call' then w:=private.crm_log_call(w,cmd);
    when op='note' then
      if nullif(trim(cmd->>'note'),'') is null then raise check_violation; end if;
      w.event:=jsonb_build_object('note',cmd->>'note');
    when op in ('meeting','followup') then w.event:=jsonb_build_object('note',cmd->>'note','due',nullif(cmd->>'due','')::timestamptz);
    when op='task' then w:=private.crm_finish_task(w,cmd);
    when op='move' then w.event:=jsonb_strip_nulls(jsonb_build_object('note',cmd->>'note'));
    when op in ('qualify','approve','return') then w:=private.crm_review_lead(w,cmd);
    when op='accept' then w:=private.crm_accept_handoff(w);
    when op in ('won','lost','deal') then w:=private.crm_save_deal(w,cmd);
    when op='convert' then
      if w.rules->>'conversion'<>'manual' or not w.viewer->'permissions' ? 'contacts' or (w.person).customer_since is not null then raise check_violation; end if;
    when op in ('transfer','pipeline') then null;
    else raise check_violation;
  end case;
  if op='move' or (op='call' and nullif(cmd->>'stage','') is not null) then w:=private.crm_change_stage(w,cmd); end if;
  if op in ('followup','meeting') or (op='call' and (nullif(cmd->>'due','') is not null or cmd->>'outcome'='Meeting scheduled')) then perform private.crm_plan_next(w,cmd); end if;
  perform private.crm_save_change(w,op);
  result:=jsonb_build_object('id',(w.lead).id);
  update private.crm_requests r set result=jsonb_build_object('id',(w.lead).id) where r.workspace_id=wid and r.actor=w.actor and r.token=$2;
  return result;
end $$;

revoke all on private.crm_phone_views from public,anon,authenticated,service_role;
do $$
declare fn oid;
begin
  for fn in select oid from pg_proc where pronamespace='private'::regnamespace and proname in ('crm_reach','hide_phone','crm_contact','hide_input','crm_phone','crm_open_lead','crm_add_lead',
    'crm_check_owner','crm_assign_lead','crm_change_pipeline','crm_save_profile','crm_log_call','crm_plan_next','crm_finish_task','crm_change_stage','crm_review_lead',
    'crm_accept_handoff','crm_save_deal','crm_save_change') loop
    execute format('revoke all on function %s from public,anon,authenticated,service_role',fn::regprocedure);
  end loop;
end $$;
revoke all on function public.crm_phone(uuid,text,uuid) from public,anon,service_role;
grant execute on function private.crm_reach(text),private.crm_phone(uuid,text,uuid),public.crm_phone(uuid,text,uuid) to authenticated;
drop function pg_temp.patch(regprocedure,text,text);
notify pgrst,'reload schema';
