set local lock_timeout='4s';

-- Only newly recorded, explicit failures count. One run per inquiry tracks both
-- owners, so polling twice or replaying a command cannot repeat a handoff.
create table private.crm_automation_rules (
  workspace_id uuid primary key references public.workspaces on delete cascade,
  version integer not null, config jsonb not null
);
create table private.crm_automation_runs (
  workspace_id uuid, lead_id uuid, owner_id uuid not null,
  failures integer not null default 1, transferred boolean not null default false,
  first_failure timestamptz not null, manual_retry boolean not null,
  retry_id uuid, review_id uuid, ready boolean not null default true, stopped boolean not null default false,
  primary key(workspace_id,lead_id),
  foreign key(workspace_id,lead_id) references private.crm_journeys on delete cascade
);
create index crm_automation_ready on private.crm_automation_runs(workspace_id,first_failure) where ready;
alter table private.crm_automation_rules enable row level security;
alter table private.crm_automation_runs enable row level security;
revoke all on private.crm_automation_rules,private.crm_automation_runs from public,anon,authenticated,service_role;

-- Cancel only work owned by this sequence. A changed review token means
-- routing has replaced the decision and it must remain in the approval queue.
create function private.crm_stop_automation(wid uuid,lid uuid) returns void
language plpgsql set search_path='' as $$
declare item private.crm_automation_runs;
begin
  update private.crm_automation_runs set ready=false,stopped=true
    where workspace_id=wid and lead_id=lid returning * into item;
  if not found then return; end if;
  update private.crm_tasks set state='cancelled' where workspace_id=wid and lead_id=lid
    and id=item.retry_id and state='scheduled';
  delete from private.crm_assignment_reviews where workspace_id=wid and lead_id=lid and id=item.review_id;
  if found then
    update public.crm_leads set pending=false where workspace_id=wid and id=lid;
  end if;
end $$;

create function private.crm_automation_guard() returns trigger language plpgsql set search_path='' as $$
declare lid uuid;
begin
  if tg_table_name='crm_people' then
    for lid in select lead_id from private.crm_journeys where workspace_id=new.workspace_id and person_id=new.id loop
      perform private.crm_stop_automation(new.workspace_id,lid);
    end loop;
  elsif tg_table_name='crm_leads' then
    if exists(select from private.crm_automation_runs where workspace_id=new.workspace_id and lead_id=new.id
      and owner_id is distinct from new.owner_id) then
      perform private.crm_stop_automation(new.workspace_id,new.id);
    end if;
  elsif new.connected is not null or new.closed is not null or new.historical or
    (new.qualified_at is not null and exists(select from private.crm_automation_rules
      where workspace_id=new.workspace_id and config->'stopQualified'='true')) then
    perform private.crm_stop_automation(new.workspace_id,new.lead_id);
  end if;
  return new;
end $$;
create trigger crm_stop_optout after update of opt_out on private.crm_people
  for each row when (new.opt_out and not old.opt_out) execute function private.crm_automation_guard();
create trigger crm_stop_owner after update of owner_id on public.crm_leads
  for each row when (new.owner_id is distinct from old.owner_id) execute function private.crm_automation_guard();
create trigger crm_stop_connected after update of connected,closed,historical,qualified_at on private.crm_journeys
  for each row when (new.connected is distinct from old.connected or new.closed is distinct from old.closed or
    new.historical is distinct from old.historical or new.qualified_at is distinct from old.qualified_at)
  execute function private.crm_automation_guard();

create function private.crm_automation_attempt() returns trigger language plpgsql set search_path='' as $$
begin
  insert into private.crm_automation_runs as run(workspace_id,lead_id,owner_id,first_failure,manual_retry)
    select l.workspace_id,l.id,l.owner_id,new.occurred_at,new.event->>'due' is not null
    from public.crm_leads l join private.crm_journeys j on j.workspace_id=l.workspace_id and j.lead_id=l.id
    join private.crm_people p on p.workspace_id=l.workspace_id and p.id=j.person_id
    join private.crm_automation_rules r on r.workspace_id=l.workspace_id
    where l.workspace_id=new.workspace_id and l.id=new.lead_id and l.owner_id is not null
      and not l.released and not j.historical and j.closed is null and j.connected is null and not p.opt_out
      and (j.qualified_at is null or r.config->'stopQualified' is distinct from 'true'::jsonb)
      and r.config->'enabled'='true' and r.config->>'start' in (new.kind,'either')
    on conflict(workspace_id,lead_id) do update set failures=run.failures+1,ready=true
      where run.owner_id=excluded.owner_id and not run.stopped;
  return new;
end $$;
create trigger crm_count_failure after insert on private.crm_activity for each row
  when ((new.kind='call' and new.event->>'outcome'='No answer') or
        (new.kind='whatsapp' and new.event->>'outcome'='No response'))
  execute function private.crm_automation_attempt();

create function private.crm_automation(wid uuid,cmd jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  op text:=cmd->>'kind'; cfg jsonb; rev integer;
  calendar jsonb; sample timestamptz; steps jsonb:='[]'; count_to_reach integer;
begin
  if (private.crm_context(wid)->'permissions' ? 'settings') is not true then raise insufficient_privilege; end if;
  if op='save' then
    perform pg_advisory_xact_lock(hashtextextended(wid::text,42));
    if (private.crm_context(wid)->'permissions' ? 'settings') is not true then raise insufficient_privilege; end if;
  end if;
  select version,config into rev,cfg from private.crm_automation_rules where workspace_id=wid;
  rev:=coalesce(rev,0);
  calendar:=private.crm_routing_config(wid);
  if op='read' then
    cfg:=coalesce(cfg,'{"enabled":false,"start":"call","retry":true,"minutes":480,"transfer":true,
      "attempts":3,"review":true,"reviewAttempts":1,"stopQualified":false}');
  elsif op in ('preview','save') then
    if cmd->'version' is distinct from to_jsonb(rev) then raise sqlstate 'PT409'; end if;
    cfg:=cmd->'config';
    if (jsonb_typeof(cfg)='object' and cfg->>'start' in ('call','whatsapp','either')
      and cfg-array['start','enabled','retry','transfer','review','minutes','attempts','reviewAttempts','stopQualified']='{}'::jsonb
      and not exists(select from unnest(array['enabled','retry','transfer','review','stopQualified']) k
        where jsonb_typeof(cfg->k) is distinct from 'boolean')
      and (cfg->'retry'='true' or cfg->'transfer'='true' or cfg->'review'='true')
      and not exists(select from unnest(array['minutes','attempts','reviewAttempts']) k
        where jsonb_typeof(cfg->k) is distinct from 'number' or cfg->>k !~ '^[1-9][0-9]{0,3}$')
      and (cfg->>'minutes')::int<=2400 and (cfg->>'attempts')::int between 2 and 20
      and (cfg->>'reviewAttempts')::int<=20) is not true then raise check_violation; end if;
    if op='save' and not exists(select from private.crm_automation_rules where workspace_id=wid and config=cfg) then
      -- A new rule applies to future outcomes. Retire older work before replacing it.
      update private.crm_tasks t set state='cancelled' from private.crm_automation_runs a
        where a.workspace_id=wid and t.workspace_id=wid and t.id=a.retry_id and t.state='scheduled';
      with removed as (
        delete from private.crm_assignment_reviews q using private.crm_automation_runs a
          where a.workspace_id=wid and q.workspace_id=wid and q.id=a.review_id returning q.lead_id
      )
      update public.crm_leads l set pending=false from removed where l.workspace_id=wid and l.id=removed.lead_id;
      delete from private.crm_automation_runs where workspace_id=wid;
      rev:=rev+1;
      insert into private.crm_automation_rules values(wid,rev,cfg)
        on conflict(workspace_id) do update set config=excluded.config,version=excluded.version;
      insert into private.crm_history(workspace_id,actor,kind,subject,after_value)
        values(wid,auth.uid(),'workflow','automation',to_jsonb(case when cfg->'enabled'='true'
          then 'Follow-up automation enabled'::text else 'Follow-up automation paused' end));
    end if;
  else raise check_violation;
  end if;

  -- Sample one failure per retry interval using the real workspace calendar.
  calendar:=calendar||jsonb_build_object('minutes',cfg->'minutes');
  sample:=private.crm_review_due(now(),calendar||'{"minutes":0}');
  steps:=jsonb_build_array(jsonb_build_object('label','First unsuccessful attempt','recipient','Current owner','at',sample));
  if cfg->'retry'='true' then
    steps:=steps||jsonb_build_object('label','Follow-up due','recipient','Current owner','at',private.crm_review_due(sample,calendar));
  end if;
  if cfg->'transfer'='true' then
    count_to_reach:=(cfg->>'attempts')::int-1;
    sample:=private.crm_review_due(sample,calendar||jsonb_build_object('minutes',count_to_reach*(cfg->>'minutes')::int));
    steps:=steps||jsonb_build_object('label','Reassign once','recipient','Eligible teammate','at',sample);
  end if;
  if cfg->'review'='true' then
    count_to_reach:=(cfg->>'reviewAttempts')::int-case when cfg->'transfer'='true' then 0 else 1 end;
    sample:=private.crm_review_due(sample,calendar||jsonb_build_object('minutes',count_to_reach*(cfg->>'minutes')::int));
    steps:=steps||jsonb_build_object('label','Request review','recipient','Approving manager','at',sample);
  end if;
  select jsonb_agg(step order by (step->>'at')::timestamptz,position)
    into steps from jsonb_array_elements(steps) with ordinality e(step,position);
  return jsonb_build_object('version',rev,'config',cfg,'zone',calendar->>'zone','preview',steps);
end $$;
create function public.crm_automation(wid uuid,cmd jsonb) returns jsonb
language sql security invoker set search_path='' as $$ select private.crm_automation(wid,cmd) $$;

-- Drain the recorded failures under the same locks as manual assignment.
-- Missing WhatsApp outcomes and unresolved routing decisions pause intervention.
create function public.process_crm_automation() returns integer
language plpgsql security definer set search_path='' as $$
declare
  wid uuid; cfg jsonb; calendar jsonb; item record; n integer:=0; eligible boolean;
  target uuid; matches jsonb; cause text; due_at timestamptz; task_id uuid;
begin
  for wid in select distinct workspace_id from private.crm_automation_runs where ready order by workspace_id loop
    if not pg_try_advisory_xact_lock(hashtextextended(wid::text,42)) then continue; end if;
    perform pg_advisory_xact_lock_shared(hashtextextended(wid::text,310));
    select config into cfg from private.crm_automation_rules where workspace_id=wid;
    if cfg->'enabled' is distinct from 'true'::jsonb then continue; end if;
    calendar:=private.crm_routing_config(wid)||jsonb_build_object('minutes',cfg->'minutes');
    for item in
      select a.*,l.team,r.attribution from private.crm_automation_runs a
      join public.crm_leads l on l.workspace_id=a.workspace_id and l.id=a.lead_id
      join private.crm_journeys j on j.workspace_id=a.workspace_id and j.lead_id=a.lead_id
      join private.crm_people p on p.workspace_id=a.workspace_id and p.id=j.person_id
      left join private.crm_routes r on r.workspace_id=a.workspace_id and r.lead_id=a.lead_id
      where a.workspace_id=wid and a.ready and not a.stopped and a.owner_id=l.owner_id
        and not l.pending and not l.released and not j.historical and not p.opt_out
        and j.closed is null and j.connected is null and j.whatsapp_pending_at is null
        and (j.qualified_at is null or cfg->'stopQualified'='false')
        and not exists(select from private.crm_assignment_reviews q where q.workspace_id=wid and q.lead_id=a.lead_id)
      order by a.first_failure limit 50 for update of a,l,j,p skip locked
    loop
      update private.crm_automation_runs set ready=false where workspace_id=wid and lead_id=item.lead_id;
      n:=n+1;
      cause:=null;
      target:=null;
      eligible:=exists(select from private.crm_agents(wid) where id=item.owner_id and agent and item.team=any(teams));
      if not eligible then
        cause:='Follow-up owner unavailable';
      elsif cfg->'transfer'='true' and not item.transferred and item.failures>=(cfg->>'attempts')::int then
        matches:=private.crm_match_rules(wid,item.lead_id,coalesce(item.attribution,'{}'));
        select id into target from private.crm_agents(wid)
          where agent and id<>item.owner_id and item.team=any(teams)
          order by (id=nullif(matches#>>'{0,owner}','')::uuid) desc,workload,id limit 1;
        if jsonb_array_length(matches)>1 or matches#>>'{0,team}'<>item.team
          or nullif(matches#>>'{0,owner}','')::uuid<>target then
          cause:='Follow-up transfer conflicts with assignment rules';
        elsif target is null then
          cause:='No eligible follow-up replacement';
        end if;
      elsif cfg->'review'='true' and (cfg->'transfer'='false' or item.transferred)
        and item.failures>=(cfg->>'reviewAttempts')::int then
        cause:='Unsuccessful contact attempts';
      end if;

      -- A review-only escalation can start with the very first failure.
      -- Keep the agent's retry independent while that owner remains assigned.
      if eligible and cfg->'retry'='true' and not item.transferred and not item.manual_retry
        and item.retry_id is null and (cfg->'transfer'='false' or item.failures<(cfg->>'attempts')::int) then
        due_at:=private.crm_review_due(item.first_failure,calendar);
        insert into private.crm_tasks(workspace_id,lead_id,kind,due,note)
          values(wid,item.lead_id,'followup',due_at,'Try to reach the customer again') returning id into task_id;
        update private.crm_automation_runs set retry_id=task_id where workspace_id=wid and lead_id=item.lead_id;
        insert into private.crm_activity(workspace_id,lead_id,author_id,kind,event)
          values(wid,item.lead_id,wid,'followup',jsonb_build_object('due',due_at,'automated',true));
      end if;
      if cause is not null or target is not null then
        insert into private.crm_routes(workspace_id,lead_id,matches)
          values(wid,item.lead_id,private.crm_match_rules(wid,item.lead_id,coalesce(item.attribution,'{}')))
          on conflict(workspace_id,lead_id) do update set matches=excluded.matches;
        if cause is not null then
          perform private.crm_open_review(wid,item.lead_id,cause,item.owner_id,item.team,null,false);
          update private.crm_automation_runs a set stopped=true,review_id=q.id
            from private.crm_assignment_reviews q where a.workspace_id=wid and a.lead_id=item.lead_id
              and q.workspace_id=wid and q.lead_id=a.lead_id;
        else
          update private.crm_tasks set state='cancelled' where workspace_id=wid and lead_id=item.lead_id
            and id=item.retry_id and state='scheduled';
          update private.crm_automation_runs set owner_id=target,transferred=true,failures=0,
            stopped=cfg->'review'='false',retry_id=null where workspace_id=wid and lead_id=item.lead_id;
          update public.crm_leads set owner_id=target where workspace_id=wid and id=item.lead_id;
          update private.crm_routes set notified_at=clock_timestamp() where workspace_id=wid and lead_id=item.lead_id;
          insert into private.crm_activity(workspace_id,lead_id,author_id,kind,event)
            values(wid,item.lead_id,wid,'transfer',jsonb_build_object('previous',item.owner_id,'owner',target,
              'reason','Unsuccessful contact attempts','automated',true));
        end if;
      end if;
    end loop;
  end loop;
  return n;
end $$;
revoke all on function private.crm_automation_guard(),private.crm_automation_attempt(),
  private.crm_stop_automation(uuid,uuid),private.crm_automation(uuid,jsonb),public.crm_automation(uuid,jsonb),
  public.process_crm_automation() from public,anon,authenticated,service_role;
grant execute on function private.crm_automation(uuid,jsonb),public.crm_automation(uuid,jsonb) to authenticated;
grant execute on function public.process_crm_automation() to service_role;
