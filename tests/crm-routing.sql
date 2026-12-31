begin;
do $$
declare
  w uuid:=gen_random_uuid(); other_w uuid:=gen_random_uuid();
  boss uuid:=gen_random_uuid(); backup uuid:=gen_random_uuid(); rep uuid:=gen_random_uuid(); peer uuid:=gen_random_uuid();
  cfg jsonb; workflow jsonb; response jsonb; review jsonb; payload jsonb; decision jsonb;
  lead uuid; token uuid:=gen_random_uuid(); assigned timestamptz; due timestamptz:=now()+interval '2 hours';
  customer uuid; first_pick uuid; second_pick uuid; inquiry uuid;
begin
  insert into auth.users(id,email,email_confirmed_at)
    select id,id::text||'@routing.test',now() from unnest(array[boss,backup,rep,peer]) id;
  update private.account_approvals set approved_at=now() where user_id in (boss,backup,rep,peer);
  insert into public.organizations(id,name) values(w,'Routing');
  insert into public.workspaces(id,organization_id,name) values(w,w,'One'),(other_w,w,'Two');
  insert into public.workspace_members(workspace_id,user_id,role) values
    (w,boss,'admin'),(other_w,boss,'admin'),(w,backup,'member'),(w,rep,'member'),(w,peer,'member');
  insert into tests.crm_access(workspace_id,user_id,role_code,teams) values
    (w,rep,'sales_agent','{East}'),(w,peer,'telesales','{West}'),(w,backup,'sales_manager','{East,West}');
  perform set_config('request.jwt.claim.sub',boss::text,true);
  workflow:=private.crm_rules(w);
  workflow:=workflow||jsonb_build_object('fields',workflow->'fields'||'[{"id":"location","label":"Location","target":"lead","type":"text"},
    {"id":"budget","label":"Budget","target":"lead","type":"number","required":true}]'::jsonb);
  perform public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','configure','config',workflow));
  cfg:=private.crm_routing_config(w)||jsonb_build_object('primary',boss,'backup',backup,'zone','UTC','fallback','East',
    'rules','[{"field":"field:location","value":"West","team":"West","name":"West region","active":true},
    {"field":"campaign","value":"Summer","team":"East","name":"Seasonal","active":true}]'::jsonb);
  if private.crm_review_due('2026-12-21 16:55+00',cfg)<>'2026-12-22 09:10+00'
    or private.crm_review_due('2026-12-21 16:55+00',cfg||'{"holidays":["2026-12-22"]}')<>'2026-12-23 09:10+00'
    then raise exception 'Closing time or holiday'; end if;
  perform private.crm_routing_action(w,jsonb_build_object('kind','routing','routing',cfg));
  payload:='{"kind":"create","name":"Customer","phone":"+20123456789","interest":"Car","campaign":"Summer","values":{"location":"West"}}';
  lead:=(public.crm_command(w,token,payload)->>'id')::uuid;
  perform public.crm_command(w,token,payload);
  response:=private.crm_routing_data(w);
  review:=response#>'{reviews,0}';
  if jsonb_array_length(response->'reviews')<>1 or jsonb_array_length(review->'rules')<>2
    or response#>>'{alerts,0,kind}' is distinct from 'review' or public.crm_record(w,lead,'read')->>'assigned_at' is not null
    or public.crm_record(w,lead,'read')->>'owner_id' is not null then raise exception 'Conflict %',response; end if;
  decision:=jsonb_build_object('kind','resolve','id',review->>'id','decision','approve','owner',rep,'team','East','reason','Expert');
  begin
    perform private.crm_routing_action(other_w,decision); raise exception 'Cross workspace approval';
  exception when sqlstate 'PT409' then null; end;
  perform set_config('request.jwt.claim.sub',backup::text,true);
  if private.crm_routing_data(w)->'alerts'<>'[]'::jsonb then raise exception 'Early escalation'; end if;
  update private.crm_assignment_reviews set due=now()-interval '1 minute' where workspace_id=w;
  if private.crm_routing_data(w)#>>'{alerts,0,kind}' is distinct from 'escalated' then raise exception 'No escalation'; end if;
  perform private.crm_routing_action(w,decision);
  if private.crm_routing_data(w)->'alerts'<>'[]'::jsonb then raise exception 'Uncancelled escalation'; end if;
  perform set_config('request.jwt.claim.sub',boss::text,true);
  begin
    perform private.crm_routing_action(w,decision); raise exception 'Stale approval';
  exception when sqlstate 'PT409' then null; end;
  lead:=(public.crm_command(w,gen_random_uuid(),(payload-'campaign'-'values')||'{"phone":"+12025550128"}'::jsonb)->>'id')::uuid;
  perform set_config('request.jwt.claim.sub',rep::text,true);
  assigned:=(public.crm_record(w,lead,'read')->>'assigned_at')::timestamptz;
  if assigned is null or private.crm_routing_data(w)->'routing'<>'null'::jsonb then raise exception 'Fallback owner'; end if;
  perform public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','followup','id',lead,'due',due));
  payload:=jsonb_build_object('kind','profile','id',lead,'values','{"location":"West"}'::jsonb);
  perform public.crm_command(w,gen_random_uuid(),payload);
  perform public.crm_command(w,gen_random_uuid(),payload);
  perform set_config('request.jwt.claim.sub',peer::text,true);
  if public.crm_record(w,lead,'read') is not null then raise exception 'Premature access'; end if;
  perform set_config('request.jwt.claim.sub',boss::text,true);
  response:=private.crm_routing_data(w);
  if public.portal_notification_feed('history',null,'all','crm',null,null)#>>'{items,0,action}' is distinct from 'approval'
    then raise exception 'Missing approval alert'; end if;
  if jsonb_array_length(response->'reviews')<>1 or response#>>'{reviews,0,changed,location}' is distinct from 'West'
    or (response#>>'{reviews,0,commitments,0,due}')::timestamptz is distinct from due
    then raise exception 'Transfer preview %',response; end if;
  decision:=decision||jsonb_build_object('id',response#>>'{reviews,0,id}','owner',peer,'team','West');
  begin
    perform public.crm_command(w,gen_random_uuid(),decision||jsonb_build_object('id',lead,'kind','transfer'));
    raise exception 'Transfer bypassed review';
  exception when insufficient_privilege then null; end;
  perform private.crm_routing_action(w,decision);
  perform set_config('request.jwt.claim.sub',peer::text,true);
  if public.portal_notification_feed('history',null,'all','crm',null,null)#>>'{items,0,leadId}' is distinct from lead::text
    then raise exception 'Future follow-up blocked assignment'; end if;
  perform set_config('request.jwt.claim.sub',rep::text,true);
  if exists(select from jsonb_array_elements(public.portal_notification_feed('history',null,'all','crm',null,null)->'items') item
    where item->>'leadId'=lead::text) then raise exception 'Old owner retained transfer'; end if;
  perform set_config('request.jwt.claim.sub',peer::text,true);
  response:=public.crm_record(w,lead,'read');
  if (response->>'assigned_at')::timestamptz<=assigned or (response#>>'{tasks,0,due}')::timestamptz is distinct from due
    or jsonb_array_length(response->'tasks')<>1 or private.crm_routing_data(w)#>>'{alerts,0,kind}' is distinct from 'assigned'
    then raise exception 'Transfer kept the old clock or lost the callback %',response; end if;
  perform set_config('request.jwt.claim.sub',boss::text,true);
  customer:=(response->>'person')::uuid;
  update private.crm_people set customer_since=now() where workspace_id=w and id=customer;
  perform private.crm_routing_action(w,jsonb_build_object('kind','designate','id',lead,'owner',peer));
  cfg:=private.crm_routing_config(w)||'{"returning":"designated"}';
  perform private.crm_routing_action(w,jsonb_build_object('kind','routing','routing',cfg));
  payload:=jsonb_build_object('kind','create','person',customer,'interest','Follow-on sale');
  inquiry:=(public.crm_command(w,gen_random_uuid(),payload)->>'id')::uuid;
  if public.crm_record(w,inquiry,'read')->>'owner_id' is distinct from peer::text then
    raise exception 'Designated owner'; end if;
  perform private.crm_routing_action(w,jsonb_build_object('kind','designate','id',lead,'owner',rep));
  if public.crm_record(w,inquiry,'read')->>'owner_id' is distinct from peer::text then
    raise exception 'Retroactive reassignment'; end if;
  cfg:=private.crm_routing_config(w)||'{"returning":"normal"}';
  perform private.crm_routing_action(w,jsonb_build_object('kind','routing','routing',cfg));
  -- Exercise routing on distinct inquiries, independently of duplicate review.
  insert into private.crm_capture values(w,'separate',90,false);
  insert into tests.crm_access(workspace_id,user_id,role_code,teams) values(w,peer,'sales_agent','{East,West}');
  -- A returning customer goes to the person of the latest win, also when a lead was won twice.
  inquiry:=(public.crm_command(w,gen_random_uuid(),payload||jsonb_build_object('owner',rep,'team','East'))->>'id')::uuid;
  update public.crm_lead_records set closed='won' where workspace_id=w and id in (lead,inquiry);
  insert into private.crm_deals(workspace_id,lead_id,name,stage,closed_at)
    values(w,lead,'First','won','2026-01-01Z'),(w,inquiry,'Second','won','2026-01-05Z'),(w,lead,'Third','won','2026-01-10Z');
  cfg:=private.crm_routing_config(w)||'{"returning":"won"}';
  perform private.crm_routing_action(w,jsonb_build_object('kind','routing','routing',cfg));
  inquiry:=(public.crm_command(w,gen_random_uuid(),payload)->>'id')::uuid;
  if public.crm_record(w,inquiry,'read')->>'owner_id' is distinct from peer::text then raise exception 'Latest win'; end if;
  perform private.crm_routing_action(w,jsonb_build_object('kind','routing','routing',private.crm_routing_config(w)||'{"returning":"normal"}'));
  inquiry:=(public.crm_command(w,gen_random_uuid(),payload)->>'id')::uuid;
  first_pick:=(public.crm_record(w,inquiry,'read')->>'owner_id')::uuid;
  inquiry:=(public.crm_command(w,gen_random_uuid(),payload)->>'id')::uuid;
  second_pick:=(public.crm_record(w,inquiry,'read')->>'owner_id')::uuid;
  if first_pick is null or second_pick is null or first_pick=second_pick then raise exception 'Round robin'; end if;
  cfg:=private.crm_routing_config(w)||'{"method":"workload"}';
  perform private.crm_routing_action(w,jsonb_build_object('kind','routing','routing',cfg));
  inquiry:=(public.crm_command(w,gen_random_uuid(),payload)->>'id')::uuid;
  if public.crm_record(w,inquiry,'read')->>'owner_id' is distinct from rep::text then raise exception 'Workload'; end if;
  perform public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','profile','id',inquiry,'values','{"location":"West"}'::jsonb));
  review:=private.crm_routing_data(w)#>'{reviews,0}';
  cfg:=private.crm_routing_config(w)||'{"rules":[]}';
  perform private.crm_routing_action(w,jsonb_build_object('kind','routing','routing',cfg));
  begin
    perform private.crm_routing_action(w,decision||jsonb_build_object('id',review->>'id'));
    raise exception 'Rule change should invalidate the decision token';
  exception when sqlstate 'PT409' then null; end;
  review:=private.crm_routing_data(w)#>'{reviews,0}';
  perform private.crm_routing_action(w,jsonb_build_object('kind','resolve','decision','decline','reason','Keep','id',review->>'id'));
  if public.crm_record(w,inquiry,'read')->>'owner_id' is distinct from rep::text then raise exception 'Declined transfer'; end if;

  -- Workspace with just one administrator can resolve an unassigned inquiry explicitly.
  cfg:=private.crm_routing_config(other_w);
  if cfg->>'revision'<>'initial' then raise exception 'Routing crossed workspaces'; end if;
  perform private.crm_routing_action(other_w,jsonb_build_object('kind','routing','routing',cfg));
  inquiry:=(public.crm_command(other_w,gen_random_uuid(),
    '{"kind":"create","name":"New","phone":"12345678","interest":"Other"}')->>'id')::uuid;
  response:=private.crm_routing_data(other_w);
  if response#>>'{staff,0,manual}' is distinct from 'true' or response#>>'{reviews,0,reason}' is distinct from 'No fallback team'
    then raise exception 'Admin fallback %',response; end if;
  perform private.crm_routing_action(other_w,decision||jsonb_build_object('id',response#>>'{reviews,0,id}','owner',boss,'team','General'));
  if public.crm_record(other_w,inquiry,'read')->>'owner_id' is distinct from boss::text then raise exception 'Manual approval'; end if;
end $$;
rollback;
