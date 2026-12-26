-- Lead stages and phases follow the sales team's 8X list. The ids "new", "qualified" and "won" carry meaning:
-- entry, first qualified stage and closed deal. Any other id is only a label.
set local lock_timeout='4s';

-- modules/crm/stages.ts holds the same list for new pipelines. A unit test compares the two.
create function private.crm_lead_stages() returns jsonb language sql immutable set search_path='' as $$
  select '[
    {"id":"new","name":"Fresh Lead","phase":"new","color":"#667085"},
    {"id":"cold-call","name":"Cold Call","phase":"new","color":"#667085"},
    {"id":"working","name":"Follow Up","phase":"working","color":"#b54708"},
    {"id":"no-answer","name":"No Answer","phase":"contacted","color":"#175cd3"},
    {"id":"re-call","name":"Re-Call","phase":"contacted","color":"#175cd3"},
    {"id":"qualified","name":"Interested","phase":"qualified","color":"#067647"},
    {"id":"after-meeting","name":"Follow-up After Meeting","phase":"qualified","color":"#067647"},
    {"id":"not-interested","name":"Not Interested","phase":"unqualified","color":"#98a2b3"},
    {"id":"meeting","name":"Scheduled Meeting","phase":"qualified","color":"#067647"},
    {"id":"reservation","name":"Reservation","phase":"qualified","color":"#067647"},
    {"id":"won","name":"Done deal","phase":"qualified","color":"#067647"},
    {"id":"low-budget","name":"Low Budget","phase":"unqualified","color":"#98a2b3"},
    {"id":"switched-off","name":"Switched off","phase":"contacted","color":"#175cd3"},
    {"id":"re-sale","name":"Re-Sale","phase":"working","color":"#b54708"},
    {"id":"already-purchased","name":"Already purchased","phase":"unqualified","color":"#98a2b3"},
    {"id":"fake","name":"Fake Leads","phase":"unqualified","color":"#98a2b3"},
    {"id":"physical-meeting","name":"Physical Meeting Done","phase":"qualified","color":"#067647"},
    {"id":"online-meeting","name":"Online Meeting Done","phase":"qualified","color":"#067647"},
    {"id":"old","name":"Old Leads","phase":"contacted","color":"#175cd3"},
    {"id":"trash","name":"Trash","phase":"unqualified","color":"#98a2b3"},
    {"id":"qualified-lost","name":"Qualified Lost","phase":"unqualified","color":"#98a2b3"}]'::jsonb
$$;

-- Pipelines published before phases existed have none recorded.
create function private.crm_phase(st jsonb) returns text language sql immutable set search_path='' as $$
  select coalesce(st->>'phase',case when st->>'id'='new' then 'new' when st->>'id' in ('qualified','won') then 'qualified'
    when st is not null then 'working' end)
$$;
revoke all on function private.crm_lead_stages(),private.crm_phase(jsonb) from public,anon,authenticated,service_role;

create or replace function private.crm_rules(wid uuid) returns jsonb language sql stable set search_path='' as $$
  select coalesce((select config from private.crm_workflows where workspace_id=wid),'{
    "revision":"initial","method":"manual","selection":"automatic","conversion":"won",
    "attemptMinutes":15,"contactMinutes":60,"feedback":["Summary"],
    "outcomes":{"No answer":["due"],"Interested":["note","next"],"Not interested":["reason"],"Meeting scheduled":["due"],"Connected":[]},
    "fields":[]}'::jsonb||jsonb_build_object('pipelines',jsonb_build_array(jsonb_build_object(
      'name','Sales','id','sales','goal','both','stages',private.crm_lead_stages()))))
$$;

create function pg_temp.patch(fn regprocedure,before_text text,after_text text) returns void language plpgsql as $$
declare body text:=pg_get_functiondef(fn);
begin
  if strpos(body,before_text)=0 then raise exception '% changed near: %',fn,left(before_text,80); end if;
  execute replace(body,before_text,after_text);
end $$;

select pg_temp.patch('private.crm_publish(uuid,jsonb,jsonb)',$q$
      and pl#>>'{stages,-1,id}'='qualified' and$q$,$q$
      and pl->'stages' @> '[{"id":"qualified"}]' and jsonb_array_length(pl->'stages')<=60 and$q$);
select pg_temp.patch('private.crm_publish(uuid,jsonb,jsonb)',$q$and length(trim(st->>'name'))>0) is not true$q$,
  $q$and length(trim(st->>'name'))>0
          and private.crm_phase(st) in ('new','contacted','working','qualified','unqualified')
          and (st->>'id' not in ('qualified','won') or private.crm_phase(st)='qualified')
          and (st->>'id'<>'new' or private.crm_phase(st)='new')) is not true$q$);

select pg_temp.patch('private.crm_journey_command(uuid,uuid,jsonb)',$q$qualified_now boolean:=false;$q$,
  $q$qualified_now boolean:=false; st jsonb; phase text; lost_now boolean:=false;$q$);
select pg_temp.patch('private.crm_journey_command(uuid,uuid,jsonb)',
  $q$if j.closed is not null and op not in ('note','task','transfer','convert','profile') then$q$,
  $q$if j.closed is not null and op not in ('note','task','transfer','convert','profile')
      and not (j.closed='lost' and op='move') then$q$);
select pg_temp.patch('private.crm_journey_command(uuid,uuid,jsonb)',$q$
    if stage_arg is null or stage_arg='qualified' or not private.crm_requirements(cfg,pl,stage_arg,answers)
      or j.review='pending' or j.qualified_at is not null then raise check_violation using message='Check required stage fields or qualification'; end if;
    j.stage:=stage_arg; event_data:=jsonb_build_object('stage',stage_arg);$q$,$q$
    event_data:=jsonb_strip_nulls(jsonb_build_object('note',cmd->>'note'));$q$);
-- A call can move the lead in the same save, so an agent records the result once.
select pg_temp.patch('private.crm_journey_command(uuid,uuid,jsonb)',$q$
  if op in ('followup','meeting') or (op='call' and$q$,$q$
  if op='move' or (op='call' and nullif(stage_arg,'') is not null) then
    select x into st from jsonb_array_elements(pl->'stages') x where x->>'id'=stage_arg;
    phase:=private.crm_phase(st);
    if stage_arg='won' then raise check_violation using message='Enter the deal value to close this deal'; end if;
    if st is null or j.review='pending' or not private.crm_requirements(cfg,pl,stage_arg,answers) then
      raise check_violation using message='Check required stage fields or qualification'; end if;
    event_data:=event_data||jsonb_build_object('stage',st->>'name',
      'from',(select x->>'name' from jsonb_array_elements(pl->'stages') x where x->>'id'=j.stage));
    if phase='unqualified' then
      lost_now:=j.closed is null;
      j.closed:='lost'; j.stage:=stage_arg;
      j.deal:=coalesce(j.deal,'{}')||jsonb_build_object('reason',coalesce(nullif(btrim(cmd->>'reason'),''),st->>'name'),
        'actual',case when lost_now then to_jsonb(performed_at) else coalesce(j.deal->'actual',to_jsonb(performed_at)) end);
      if op='move' then event_data:=event_data||jsonb_build_object('reason',j.deal->'reason'); end if;
    else
      if phase='qualified' and j.qualified_at is null then
        if method='ai' then raise check_violation using message='Review the qualification with the assistant first'; end if;
        if not private.crm_requirements(cfg,pl,'qualified',answers) then
          raise check_violation using message='Check required fields and qualification criteria'; end if;
      end if;
      if j.closed is not null then
        j.closed:=null; j.deal:=nullif(jsonb_strip_nulls(j.deal-'reason'-'actual'),'{}');
      end if;
      if phase='qualified' and j.qualified_at is null and method='review' then
        j.review:='pending'; j.submitted_by:=actor;
        if op='move' then event_kind:='review requested'; end if;
      else
        qualified_now:=phase='qualified' and j.qualified_at is null;
        j.stage:=stage_arg;
      end if;
    end if;
  end if;
  if op='lost' then
    select x into st from jsonb_array_elements(pl->'stages') x where private.crm_phase(x)='unqualified'
      and x->>'id'=coalesce(nullif(stage_arg,''),case when j.qualified_at is null then 'not-interested' else 'qualified-lost' end);
    j.stage:=coalesce(st->>'id',j.stage);
  elsif op='won' then
    qualified_now:=j.qualified_at is null;
    j.stage:=case when pl->'stages' @> '[{"id":"won"}]' then 'won' when qualified_now then 'qualified' else j.stage end;
  end if;

  if op in ('followup','meeting') or (op='call' and$q$);
select pg_temp.patch('private.crm_journey_command(uuid,uuid,jsonb)',$q$
  if qualified_now then
    j.qualified_at:=performed_at; j.review:=null; j.stage:='qualified';$q$,$q$
  if lost_now then
    insert into private.crm_activity(workspace_id,lead_id,author_id,credited_to,kind,event)
      values(wid,lid,actor,actor,'lost',j.deal);
  end if;
  if qualified_now then
    j.qualified_at:=performed_at; j.review:=null;
    if op not in ('move','call','won') then j.stage:='qualified'; end if;$q$);
-- A deal can close straight from any stage, unless qualification needs a review.
select pg_temp.patch('private.crm_journey_command(uuid,uuid,jsonb)',$q$(op='won' and j.qualified_at is null)$q$,
  $q$(op='won' and j.qualified_at is null and (method in ('review','ai') or not private.crm_requirements(cfg,pl,'qualified',answers)))$q$);
select pg_temp.patch('private.crm_journey_command(uuid,uuid,jsonb)',
  $q$and (op in ('move','create','pipeline') or qualified_now) then$q$,
  $q$and (op in ('move','call','won','create','pipeline') or qualified_now) then$q$);

-- A closed lead leaves the assignment queue however it was closed.
select pg_temp.patch('private.crm_routed_command(uuid,uuid,jsonb)',$q$elsif op in ('won','lost','accept') then$q$,
  $q$elsif op in ('won','lost','accept','move','call') then$q$);

-- Imported history keeps the stage it had, and that stage decides whether the lead is closed.
select pg_temp.patch('private.crm_ingest_row(uuid,text,text,boolean,jsonb,text,uuid)',$q$pl jsonb;$q$,$q$pl jsonb; st jsonb;$q$);
select pg_temp.patch('private.crm_ingest_row(uuid,text,text,boolean,jsonb,text,uuid)',$q$
      if outcome not in ('won','lost','handoff') or$q$,$q$
      select x into st from jsonb_array_elements(cfg->'pipelines') p,jsonb_array_elements(p->'stages') x
        where p->>'id'=coalesce(pipeline_arg,cfg#>>'{pipelines,0,id}') and x->>'id'=stage_arg;
      if outcome is null and (stage_arg='won' or private.crm_phase(st)='unqualified') then
        outcome:=case when stage_arg='won' then 'won' else 'lost' end; closed_at:=coalesce(closed_at,received);
        deal_arg:=jsonb_build_object('actual',closed_at,'reason',case when outcome='lost' then st->>'name' end);
      end if;
      if outcome not in ('won','lost','handoff') or$q$);
select pg_temp.patch('private.crm_ingest_row(uuid,text,text,boolean,jsonb,text,uuid)',
  $q$if qualified is not null or handed is not null or outcome='won' then stage_arg:='qualified'; end if;$q$,
  $q$if stage_arg='new' and (qualified is not null or handed is not null or outcome='won') then stage_arg:='qualified'; end if;
      if qualified is null and (handed is not null or outcome='won' or private.crm_phase(st)='qualified') then qualified:=received; end if;$q$);
select pg_temp.patch('private.crm_ingest_row(uuid,text,text,boolean,jsonb,text,uuid)',
  $q$case when stage_arg='qualified' then coalesce(qualified,received) end$q$,$q$qualified$q$);

select pg_temp.patch(p.oid::regprocedure,$q$pl#>'{stages,-1,required}' ? (f->>'id')$q$,
  $q$jsonb_path_query_first(pl,'$.stages[*] ? (@.id=="qualified").required') ? (f->>'id')$q$)
  from pg_proc p where p.proname='crm_ai' and p.pronamespace='private'::regnamespace;

-- Exports named the stage by its id, which is unreadable for custom stages.
select pg_temp.patch('private.crm_export_leads(uuid,uuid[])',$q$coalesce(entry->>'closed',entry->>'stage')$q$,
  $q$coalesce((select st->>'name' from jsonb_array_elements(private.crm_rules(wid)->'pipelines') pl,
      jsonb_array_elements(pl->'stages') st where pl->>'id'=entry->>'pipeline' and st->>'id'=entry->>'stage'),
      entry->>'closed',entry->>'stage')$q$);

-- Lists filter by one stage or by a whole phase ("phase:working") and sort as 8X does.
select pg_temp.patch('private.crm_filter_valid(jsonb)',$q$'expected','closed']$q$,$q$'expected','closed','sort']$q$);
select pg_temp.patch('private.crm_find(uuid,text,jsonb,integer)',$q$f_stage text;$q$,$q$f_stage text; f_stages text[]; f_sort text;$q$);
select pg_temp.patch('private.crm_find(uuid,text,jsonb,integer)',$q$f_pipe:=filter->>'pipeline';$q$,$q$f_pipe:=filter->>'pipeline';
  f_sort:=filter->>'sort';
  if f_sort not in ('oldest','assigned','assigned_oldest') then raise check_violation; end if;
  if f_stage is not null then
    f_stages:=array(select concat_ws('/',pl->>'id',st->>'id') from jsonb_array_elements(rules->'pipelines') pl,
      jsonb_array_elements(pl->'stages') st where f_stage in (st->>'id','phase:'||private.crm_phase(st)));
  end if;$q$);
select pg_temp.patch('private.crm_find(uuid,text,jsonb,integer)',$q$b.follow_due,b.meet_due,
$q$,$q$b.follow_due,b.meet_due,b.assigned_at,
$q$);
select pg_temp.patch('private.crm_find(uuid,text,jsonb,integer)',$q$(f_stage is null or m.stage=f_stage)$q$,
  $q$(f_stages is null or m.pipeline||'/'||m.stage=any(f_stages))$q$);
-- View counts follow the chosen stage, so a tab opens exactly the number it shows.
select pg_temp.patch('private.crm_find(uuid,text,jsonb,integer)',$q$'feedback',count(*) filter(where feedback)) from matching m)$q$,
  $q$'feedback',count(*) filter(where feedback)) from matching m where f_stages is null or m.pipeline||'/'||m.stage=any(f_stages))$q$);
select pg_temp.patch('private.crm_find(uuid,text,jsonb,integer)',$q$row_number() over(order by
        case when section in ('crmToday'$q$,$q$row_number() over(order by
        case f_sort when 'oldest' then received_at when 'assigned_oldest' then assigned_at end,
        case f_sort when 'assigned' then assigned_at end desc nulls last,
        case when section in ('crmToday'$q$);

-- Only pipelines still using the original three stages move to the new list. Edited pipelines stay as they are.
create temp table moved(workspace_id uuid,pipeline text) on commit drop;
insert into moved select workspace_id,pl->>'id' from private.crm_workflows,jsonb_array_elements(config->'pipelines') pl
  where jsonb_path_query_array(pl,'$.stages[*].id')='["new","working","qualified"]'
    and jsonb_path_query_array(pl,'$.stages[*].name')='["New","In progress","Qualified"]';
update private.crm_workflows w set config=w.config||jsonb_build_object('revision',gen_random_uuid(),'pipelines',(
    select jsonb_agg(case when exists(select from moved m where m.workspace_id=w.workspace_id and m.pipeline=pl->>'id')
      then pl||jsonb_build_object('stages',(select jsonb_agg(st||coalesce((
        select jsonb_build_object('required',old->'required') from jsonb_array_elements(pl->'stages') old
          where old->>'id'=st->>'id' and old ? 'required'),'{}') order by pos)
        from jsonb_array_elements(private.crm_lead_stages()) with ordinality as list(st,pos)))
      else pl end order by n) from jsonb_array_elements(w.config->'pipelines') with ordinality as pipes(pl,n)))
  where exists(select from moved m where m.workspace_id=w.workspace_id);
insert into moved select id,'sales' from public.workspaces w
  where not exists(select from private.crm_workflows c where c.workspace_id=w.id);
update private.crm_journeys j set stage=case when closed='won' then 'won' when qualified_at is null then 'not-interested' else 'qualified-lost' end
  from moved m where m.workspace_id=j.workspace_id and m.pipeline=j.pipeline and j.closed in ('won','lost');

drop function pg_temp.patch(regprocedure,text,text);
