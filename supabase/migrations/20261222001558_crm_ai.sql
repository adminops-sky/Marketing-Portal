set local lock_timeout='4s';

-- Preserve workflow validation while allowing a fourth qualification method.
create or replace function private.crm_publish(wid uuid,v jsonb,cfg jsonb) returns void
language plpgsql set search_path='' as $$
declare
  prev jsonb; f jsonb; pl jsonb; st jsonb; k text;
begin
  perform pg_advisory_xact_lock(hashtextextended(wid::text,310));
  prev:=private.crm_rules(wid);
  if prev->>'revision' is distinct from cfg->>'revision' then raise sqlstate 'PT409'; end if;
  if (not v->'permissions' ? 'settings' and cfg-'fields'<>prev-'fields')
    or (not v->'permissions' ? 'fields_manage' and cfg->'fields' is distinct from prev->'fields')
    or not v->'permissions' ?| array['settings','fields_manage'] then raise insufficient_privilege; end if;
  if (jsonb_typeof(cfg->'fields')='array' and jsonb_array_length(cfg->'pipelines') between 1 and 40
    and jsonb_array_length(cfg->'fields')<=200 and cfg->>'method' in ('manual','criteria','review','ai')
    and cfg->>'selection' in ('manual','default','automatic') and cfg->>'conversion' in ('won','manual','stage')
    and (cfg->>'attemptMinutes')::int between 1 and 525600 and (cfg->>'contactMinutes')::int between 1 and 525600
    and jsonb_typeof(cfg->'feedback')='array' and jsonb_typeof(cfg->'outcomes')='object'
    and cfg->'outcomes' ?& array['No answer','Connected','Interested','Not interested','Meeting scheduled']) is not true
    then raise check_violation using message='Check workflow settings'; end if;
  for k in select jsonb_object_keys(cfg->'outcomes') loop
    if k not in ('No answer','Connected','Interested','Not interested','Meeting scheduled')
      or exists(select from jsonb_array_elements_text(cfg->'outcomes'->k) q where q not in ('note','due','reason','next'))
      then raise check_violation; end if;
  end loop;
  for f in select * from jsonb_array_elements(cfg->'fields') loop
    if (f->>'id' ~ '^[A-Za-z0-9_-]{1,64}$' and length(btrim(f->>'label')) between 1 and 100
      and f->>'target' in ('contact','lead') and f->>'type' in ('text','number','date','checkbox','select','multi')
      and (f->>'type' not in ('select','multi') or jsonb_array_length(f->'choices')>0)) is not true
      or (select count(*) from jsonb_array_elements(cfg->'fields') other where other->>'id'=f->>'id')<>1
      or (f ? 'when' and not exists(select from jsonb_array_elements(cfg->'fields') parent
        where parent->>'id'=f#>>'{when,field}' and not parent ? 'when' and
          (parent->>'target'='contact' or f->>'target'='lead')))
      then raise check_violation using message='Check profile fields and visibility rules'; end if;
  end loop;
  if exists(select from jsonb_array_elements(prev->'fields') old where not exists(
    select from jsonb_array_elements(cfg->'fields') f2 where f2->>'id'=old->>'id'
      and f2->>'type'=old->>'type' and f2->>'target'=old->>'target')) then
    raise check_violation using message='Archive published fields instead of deleting them'; end if;
  for pl in select * from jsonb_array_elements(cfg->'pipelines') loop
    if (pl->>'id' ~ '^[A-Za-z0-9_-]{1,64}$' and length(trim(pl->>'name'))>0
      and pl->>'goal' in ('handoff','sale','both') and pl#>>'{stages,0,id}'='new'
      and pl#>>'{stages,-1,id}'='qualified' and coalesce(pl->>'method',cfg->>'method') in ('manual','review','criteria','ai'))
      is not true or (select count(*) from jsonb_array_elements(cfg->'pipelines') x where x->>'id'=pl->>'id')<>1
      then raise check_violation using message='Check pipeline and qualification settings'; end if;
    for st in select * from jsonb_array_elements(pl->'stages') loop
      if (st->>'id' ~ '^[A-Za-z0-9_-]{1,64}$' and length(trim(st->>'name'))>0) is not true
        or (select count(*) from jsonb_array_elements(pl->'stages') x where x->>'id'=st->>'id')<>1
        then raise check_violation; end if;
    end loop;
  end loop;
  if exists(select from private.crm_journeys j where j.workspace_id=wid and not exists(
    select from jsonb_array_elements(cfg->'pipelines') x,jsonb_array_elements(x->'stages') y
    where x->>'id'=j.pipeline and y->>'id'=j.stage))
    then raise check_violation using message='Move active leads before removing a stage'; end if;
  if cfg->>'conversion'='stage' and not exists(select from jsonb_array_elements(cfg->'pipelines') x,
    jsonb_array_elements(x->'stages') y where x->>'id'=cfg->>'conversionPipeline' and y->>'id'=cfg->>'conversionStage')
    then raise check_violation; end if;
  insert into private.crm_workflows values(wid,cfg||jsonb_build_object('revision',gen_random_uuid()))
    on conflict(workspace_id) do update set config=excluded.config;
  insert into private.crm_history(workspace_id,actor,kind,subject,before_value,after_value)
    values(wid,auth.uid(),'workflow','workflow',prev->'revision',to_jsonb('Published'::text));
end $$;

create table private.crm_ai_policy (
  workspace_id uuid primary key references public.workspaces on delete cascade,
  revision uuid not null default gen_random_uuid(), policy jsonb not null
);
create table private.crm_ai_runs (
  id uuid primary key default gen_random_uuid(), workspace_id uuid not null references public.workspaces on delete cascade,
  actor uuid not null references auth.users on delete cascade, lead_id uuid, feature text not null,
  revision uuid not null, fingerprint text not null, provider text not null,
  status text not null default 'running', created timestamptz not null default clock_timestamp(),
  finished timestamptz, decision_at timestamptz, reserved_cents integer not null,
  foreign key(workspace_id,lead_id) references public.crm_leads on delete cascade
);
create index crm_ai_month on private.crm_ai_runs(workspace_id,created);
alter table private.crm_ai_policy enable row level security;
alter table private.crm_ai_runs enable row level security;
revoke all on private.crm_ai_policy,private.crm_ai_runs from public,anon,authenticated,service_role;

-- Do not persist prompts, contact fields or generated text. Recompute the scoped snapshot
-- for every completion and decision, including after an owner, role or policy change.
create function private.crm_ai(wid uuid,cmd jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  uid uuid:=auth.uid(); v jsonb; perms jsonb; op text:=cmd->>'kind'; purpose text:=cmd->>'feature';
  lid uuid:=(cmd->>'lead')::uuid; ticket uuid:=(cmd->>'run')::uuid;
  policy_arg jsonb; rev uuid; started timestamptz; used int; cost int; amount int;
  features jsonb:='["search","summary","qualification","draft","next","duplicates","campaign","manager"]';
  data jsonb:='{}'; raw jsonb; cfg jsonb; pl jsonb; matching jsonb; allowed boolean;
  stamp text; previous private.crm_ai_runs; record_out jsonb; counts jsonb;
begin
  if uid is null or op is null or octet_length(cmd::text)>8192 then raise insufficient_privilege; end if;
  if op<>'read' then perform pg_advisory_xact_lock(hashtextextended(wid::text,42)); end if;
  v:=private.crm_context(wid); perms:=v->'permissions';
  if (perms ?| array['ai','ai_budget']) is not true then raise insufficient_privilege; end if;
  select p.policy,p.revision into policy_arg,rev from private.crm_ai_policy p where workspace_id=wid;
  policy_arg:=coalesce(policy_arg,jsonb_build_object('mode','off','features',features,'limit',100,
    'budget',0,'reserve',0,'activity',false,'reports',true,'criteria',true));
  if op='save' then
    if not perms ? 'ai_budget' then raise insufficient_privilege; end if;
    if cmd->>'revision' is distinct from coalesce(rev::text,'initial') then raise sqlstate 'PT409'; end if;
    policy_arg:=cmd->'policy';
    if (jsonb_typeof(policy_arg)='object' and policy_arg->>'mode' in ('off','local','openai')
      and policy_arg-array['mode','limit','budget','reserve','activity','reports','criteria','features']='{}'::jsonb
      and jsonb_typeof(policy_arg->'features')='array' and features @> (policy_arg->'features')
      and not exists(select from unnest(array['activity','reports','criteria']) k where jsonb_typeof(policy_arg->k) is distinct from 'boolean')
      and not exists(select from unnest(array['limit','budget','reserve']) k where jsonb_typeof(policy_arg->k) is distinct from 'number'
        or policy_arg->>k !~ '^[0-9]{1,7}$')
      and (policy_arg->>'limit')::int between 1 and 100000
      and (policy_arg->>'mode'<>'openai' or (policy_arg->>'reserve')::int between 1 and (policy_arg->>'budget')::int))
      is not true then raise check_violation; end if;
    insert into private.crm_ai_policy(workspace_id,policy) values(wid,policy_arg)
      on conflict(workspace_id) do update set policy=excluded.policy,revision=excluded.revision returning revision into rev;
    update private.crm_ai_runs set status='expired' where workspace_id=wid and status in ('running','ready');
    insert into private.crm_history(workspace_id,actor,kind,subject,after_value)
      values(wid,uid,'workflow','assistant',to_jsonb('Assistant mode · '||(policy_arg->>'mode')));
  end if;
  started:=date_trunc('month',now(),'UTC');
  select count(*),coalesce(sum(reserved_cents),0) into used,cost from private.crm_ai_runs
    where workspace_id=wid and created>=started;
  if op in ('read','save') then
    return jsonb_build_object('revision',coalesce(rev::text,'initial'),'policy',policy_arg,'used',used,'reserved',cost);
  end if;
  if not perms ? 'ai' or policy_arg->>'mode'='off' or (policy_arg->'features' ? purpose) is not true
    or not features ? purpose then raise insufficient_privilege; end if;
  if purpose in ('manager','campaign') then
    if not perms ? 'reports' or policy_arg->'reports'<>'true' then raise insufficient_privilege; end if;
    raw:=private.crm_reports(wid,'',false);
    data:=case when purpose='manager' then jsonb_build_object('agents',raw->'agents')
      else jsonb_build_object('campaigns',raw->'campaigns') end;
    lid:=null;
  elsif purpose='search' then
    if v->>'scope'='none' then raise insufficient_privilege; end if;
    lid:=null;
  else
    raw:=private.crm_project(wid,uid,lid,'ai');
    if raw is null or raw ? 'legacy' or not perms ? 'contacts' or raw#>>'{contact,optOut}' is distinct from 'false'
      then raise insufficient_privilege; end if;
    if purpose='draft' and (not perms ? 'whatsapp' or raw->>'owner_id' is distinct from uid::text or raw->>'closed' is not null)
      then raise insufficient_privilege; end if;
    cfg:=private.crm_rules(wid);
    select x into pl from jsonb_array_elements(cfg->'pipelines') x where x->>'id'=raw->>'pipeline';
    data:=jsonb_build_object('interest',raw->'interest','source',raw->'source','closed',raw->'closed',
      'attempted',raw->>'attempt' is not null,'connected',raw->>'connected' is not null,
      'stage',(select x->'name' from jsonb_array_elements(pl->'stages') x where x->>'id'=raw->>'stage'),
      'pipeline',pl->'name','method',coalesce(pl->>'method',cfg->>'method'));
    if policy_arg->'activity'='true' and perms ? 'history' then
      data:=data||jsonb_build_object('activity',(select jsonb_agg(jsonb_build_object('kind',e->'kind','at',e->'at') order by n)
        from jsonb_array_elements(raw->'timeline') with ordinality a(e,n) where n<=5 and e->>'related'='false'));
    end if;
    if purpose='qualification' then
      if policy_arg->'criteria'<>'true' or raw->>'closed' is not null or raw->>'qualified_at' is not null then raise insufficient_privilege; end if;
      select coalesce(jsonb_agg(f->>'label'),'[]') into counts from jsonb_array_elements(cfg->'fields') f
        where not coalesce((f->>'archived')::boolean,false) and perms ? 'fields_view'
        and private.crm_field_allowed(f,v,false) and private.crm_applies(f,coalesce(raw->'fields','{}'))
        and (coalesce((f->>'required')::boolean,false) or pl#>'{stages,-1,required}' ? (f->>'id'))
        and coalesce(raw->'fields'->>(f->>'id'),'') in ('','[]');
      allowed:=private.crm_requirements(cfg,case when jsonb_array_length(coalesce(pl->'criteria','[]'))>0
        then pl||'{"method":"criteria"}' else pl end,'qualified',coalesce(raw->'fields','{}'))
        and raw->>'interest'<>'Interest pending' and raw->>'review' is distinct from 'pending';
      data:=data||jsonb_build_object('missing',counts,'eligible',coalesce(allowed,false));
    elsif purpose='duplicates' then
      matching:=private.crm_policy(wid);
      select coalesce(jsonb_agg(x),'[]') into record_out from (
        select l.id,l.interest from public.crm_leads l join private.crm_journeys j on j.workspace_id=wid and j.lead_id=l.id
        join private.crm_people p on p.workspace_id=wid and p.id=j.person_id
        where l.workspace_id=wid and l.id<>lid and private.crm_visible(v,uid,l.owner_id,l.team)
          and not p.opt_out and (p.phone=raw#>>'{contact,phone}' or ((matching->>'names')::boolean and lower(p.name)=lower(raw#>>'{contact,name}')))
          and j.closed is null and l.received_at>=now()-make_interval(days=>(matching->>'days')::int)
          and (matching->>'mode'='active' or (matching->>'mode'='interest' and lower(l.interest)=lower(raw->>'interest')))
        order by l.received_at desc limit 5) x;
      data:=data||jsonb_build_object('matches',record_out);
    end if;
  end if;
  stamp:=md5(jsonb_build_array(rev,v,raw,cfg->'revision',data)::text);
  if op='start' then
    amount:=case when policy_arg->>'mode'='openai' and purpose not in ('search','duplicates') and coalesce(data->>'source','') not like 'Demo · %' then (policy_arg->>'reserve')::int else 0 end;
    if used>=(policy_arg->>'limit')::int or (amount>0 and cost+amount>(policy_arg->>'budget')::int) then raise sqlstate 'PT429'; end if;
    if exists(select from private.crm_ai_runs r where r.workspace_id=wid and r.actor=uid and r.feature=purpose
      and r.fingerprint=stamp and r.status='running' and r.created>now()-interval '45 seconds') then raise sqlstate 'PT409'; end if;
    insert into private.crm_ai_runs(workspace_id,actor,lead_id,feature,revision,fingerprint,provider,reserved_cents)
      values(wid,uid,lid,purpose,rev,stamp,case when amount>0 then 'openai' else 'local' end,amount) returning id into ticket;
    return jsonb_build_object('run',ticket,'reserve',amount,'external',amount>0,'data',data);
  end if;
  select * into previous from private.crm_ai_runs where workspace_id=wid and actor=uid and id=ticket and feature=purpose
    and lead_id is not distinct from lid and revision=rev and fingerprint=stamp and created>now()-interval '15 minutes' for update;
  if not found then raise sqlstate 'PT409'; end if;
  if op in ('finish','failed') and previous.status='running' then
    update private.crm_ai_runs set finished=clock_timestamp(),status=case when op='finish' then 'ready' else 'failed' end where id=ticket;
  elsif op in ('dismiss','accept','edited','confirm') and previous.status='ready' then
    if op='confirm' and (purpose<>'qualification' or data->'eligible' is distinct from 'true'::jsonb) then raise insufficient_privilege; end if;
    update private.crm_ai_runs set decision_at=clock_timestamp(),status=op where id=ticket;
  else raise insufficient_privilege; end if;
  return jsonb_build_object('run',ticket);
end $$;
create function public.crm_ai(wid uuid,cmd jsonb) returns jsonb
language sql security invoker set search_path='' as $$ select private.crm_ai(wid,cmd) $$;
revoke all on function public.crm_ai(uuid,jsonb),private.crm_ai(uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.crm_ai(uuid,jsonb),private.crm_ai(uuid,jsonb) to authenticated;


-- All stage changes still pass through the sales command and its normal authorization.
alter function private.crm_command(uuid,uuid,jsonb) rename to crm_before_assistant;
create function private.crm_command(wid uuid,token uuid,cmd jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  lid uuid; viewer jsonb; cfg jsonb; pl jsonb; answers jsonb; result jsonb; review jsonb;
begin
  if cmd->>'kind' in ('qualify','approve') then
    perform pg_advisory_xact_lock(hashtextextended(wid::text,42));
    perform pg_advisory_xact_lock_shared(hashtextextended(wid::text,310));
    viewer:=private.crm_context(wid);
    if viewer is null then raise insufficient_privilege; end if;
    if not exists(select from private.crm_requests r where r.workspace_id=wid and actor=auth.uid() and r.token=$2) then
      lid:=(cmd->>'id')::uuid;
      cfg:=private.crm_rules(wid);
      select x,d.fields||p.answers into pl,answers from private.crm_journeys j
        join private.crm_people p on p.workspace_id=wid and p.id=j.person_id
        join private.crm_details d on d.workspace_id=wid and d.lead_id=j.lead_id
        cross join jsonb_array_elements(cfg->'pipelines') x
        where j.workspace_id=wid and j.lead_id=lid and x->>'id'=j.pipeline;
      if (cmd ? 'run' or cmd ? 'manualReview') and coalesce(pl->>'method',cfg->>'method') is distinct from 'ai'
        then raise sqlstate 'PT409'; end if;
      if coalesce(pl->>'method',cfg->>'method')='ai' then
        if (cmd->'manualReview'='true' or cmd->>'kind'='approve') and viewer->'permissions' ? 'approve' then
          review:='{"decision":"Manual review"}';
        elsif cmd->>'run' is not null then
          perform private.crm_ai(wid,jsonb_build_object('kind','confirm','feature','qualification','lead',lid,'run',cmd->'run'));
          review:=jsonb_build_object('decision','Confirmed suggestion','run',cmd->'run');
        else raise insufficient_privilege; end if;
        if jsonb_array_length(coalesce(pl->'criteria','[]'))>0 and
          not private.crm_requirements(cfg,pl||'{"method":"criteria"}','qualified',answers)
          then raise check_violation using message='Review the pipeline criteria before confirming'; end if;
      end if;
    end if;
  end if;
  result:=private.crm_before_assistant(wid,token,cmd);
  if review is not null then
    update private.crm_activity set event=event||review||jsonb_build_object('workflow',cfg->'revision')
      where workspace_id=wid and lead_id=lid and kind='qualified' and author_id=auth.uid();
  end if;
  return result;
end $$;
revoke all on function private.crm_before_assistant(uuid,uuid,jsonb),private.crm_command(uuid,uuid,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function private.crm_command(uuid,uuid,jsonb) to authenticated;
