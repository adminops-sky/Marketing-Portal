begin;
do $$
declare
  w uuid:=gen_random_uuid(); other_w uuid:=gen_random_uuid();
  boss uuid:=gen_random_uuid(); backup uuid:=gen_random_uuid(); rep uuid:=gen_random_uuid(); peer uuid:=gen_random_uuid();
  cfg jsonb; workflow jsonb; payload jsonb; routing jsonb;
  lead uuid; token uuid:=gen_random_uuid(); chosen_due timestamptz:=now()+interval '2 hours';
  conflict_lead uuid; first_pick uuid; second_pick uuid; inquiry uuid;
begin
  insert into auth.users(id,email,email_confirmed_at)
    select id,id::text||'@routing.test',now() from unnest(array[boss,backup,rep,peer]) id;
  update private.account_approvals set approved_at=now() where user_id in (boss,backup,rep,peer);
  insert into public.organizations(id,name) values(w,'Routing');
  insert into public.workspaces(id,organization_id,name) values(w,w,'One'),(other_w,w,'Two');
  insert into public.workspace_members(workspace_id,user_id,role) values
    (w,boss,'admin'),(other_w,boss,'admin'),(w,backup,'member'),(w,rep,'member'),(w,peer,'member');
  insert into tests.crm_access(workspace_id,user_id,role_code,teams) values
    (w,rep,'sales_agent','{East}'),(w,peer,'sales_agent','{East}'),(w,backup,'sales_manager','{East,West}');
  perform set_config('request.jwt.claim.sub',boss::text,true);
  cfg:=public.crm_automation(w,'{"kind":"read"}')->'config'||'{"enabled":true,"start":"either"}';
  payload:=jsonb_build_object('kind','preview','version',0,'config',cfg);
  if jsonb_array_length(public.crm_automation(w,payload)->'preview')<>4
    or exists(select from private.crm_automation_rules where workspace_id=w) then raise exception 'Preview changed state'; end if;
  perform public.crm_automation(w,payload||'{"kind":"save"}');
  if public.crm_automation(other_w,'{"kind":"read"}')#>>'{config,enabled}' is distinct from 'false'
    then raise exception 'Rule leaked across workspaces'; end if;
  begin
    perform public.crm_automation(w,payload||'{"kind":"save"}');
    raise exception 'Stale policy accepted';
  exception when sqlstate 'PT409' then null; end;
  if has_function_privilege('authenticated','public.process_crm_automation()','execute') then raise exception 'Worker exposed'; end if;
  workflow:=jsonb_set(private.crm_rules(w),'{outcomes,No answer}','[]');
  perform public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','configure','config',workflow));
  payload:=jsonb_build_object('kind','create','name','Test','phone','+12025550105','owner',rep,'team','East','source','Manual','interest','One');
  lead:=(public.crm_command(w,gen_random_uuid(),payload)->>'id')::uuid;
  inquiry:=(public.crm_command(w,gen_random_uuid(),payload||'{"phone":"+12025550106"}')->>'id')::uuid;
  first_pick:=(public.crm_command(w,gen_random_uuid(),payload||'{"phone":"+12025550107"}')->>'id')::uuid;
  second_pick:=(public.crm_command(w,gen_random_uuid(),payload||'{"phone":"+12025550108"}')->>'id')::uuid;
  conflict_lead:=(public.crm_command(w,gen_random_uuid(),payload||'{"phone":"+12025550109"}')->>'id')::uuid;
  perform set_config('request.jwt.claim.sub',rep::text,true);
  begin
    perform public.crm_automation(w,'{"kind":"read"}');
    raise exception 'Agent read settings';
  exception when insufficient_privilege then null; end;
  payload:=jsonb_build_object('kind','call','id',lead,'outcome','No answer');
  perform public.crm_command(w,token,payload);
  perform public.crm_command(w,token,payload);
  perform public.crm_command(w,gen_random_uuid(),payload||jsonb_build_object('id',inquiry,'due',chosen_due));
  perform public.process_crm_automation();
  perform public.process_crm_automation();
  if (select count(*) from private.crm_tasks where workspace_id=w)<>2 or
    not exists(select from private.crm_tasks where workspace_id=w and lead_id=inquiry and crm_tasks.due=chosen_due)
    then raise exception 'Retry duplicated or agent time ignored'; end if;
  for i in 1..2 loop
    perform public.crm_command(w,gen_random_uuid(),payload);
    perform public.crm_command(w,gen_random_uuid(),payload||jsonb_build_object('id',inquiry));
  end loop;
  perform public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','whatsapp','outcome','Reply','id',inquiry));
  perform public.process_crm_automation();
  perform public.process_crm_automation();
  if (select count(*) from private.crm_activity where workspace_id=w and kind='transfer')<>1
    or public.crm_record(w,lead,'read') is not null or public.crm_record(w,inquiry,'read') is null
    or exists(select from private.crm_tasks where workspace_id=w and lead_id=lead and state='scheduled')
    then raise exception 'Transfer or stop failed'; end if;
  perform set_config('request.jwt.claim.sub',peer::text,true);
  perform public.crm_command(w,gen_random_uuid(),payload||'{"kind":"whatsapp","outcome":"No response"}');
  perform public.process_crm_automation();
  perform public.process_crm_automation();
  if not exists(select from private.crm_assignment_reviews where workspace_id=w and lead_id=lead and previous_owner=peer)
    then raise exception 'Expected manager review'; end if;
  perform public.crm_command(w,gen_random_uuid(),payload||'{"outcome":"Connected"}');
  if exists(select from private.crm_assignment_reviews where workspace_id=w and lead_id=lead)
    then raise exception 'Stale review'; end if;
  perform set_config('request.jwt.claim.sub',boss::text,true);
  perform public.crm_command(w,gen_random_uuid(),payload||jsonb_build_object('id',first_pick));
  perform public.process_crm_automation();
  perform public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','profile','id',first_pick,
    'name','Test','phone','+12025550107','optOut',true));
  if exists(select from private.crm_tasks where workspace_id=w and lead_id=first_pick and state='scheduled')
    then raise exception 'Opt-out left a pending reminder'; end if;
  insert into tests.crm_access(workspace_id,user_id,role_code,teams) values(w,peer,'sales_agent','{West}');
  for i in 1..3 loop
    perform public.crm_command(w,gen_random_uuid(),payload||jsonb_build_object('id',second_pick));
  end loop;
  perform public.process_crm_automation();
  if not exists(select from private.crm_assignment_reviews where workspace_id=w and lead_id=second_pick
    and previous_owner=rep and reason='No eligible follow-up replacement') then raise exception 'No fallback review'; end if;
  insert into tests.crm_access(workspace_id,user_id,role_code,teams) values(w,peer,'sales_agent','{East}');
  routing:=private.crm_routing_config(w)||'{"rules":[
    {"field":"interest","value":"One","team":"East","name":"By interest","active":true},
    {"field":"source","value":"Manual","team":"East","name":"By source","active":true}]}';
  perform private.crm_routing_action(w,jsonb_build_object('kind','routing','routing',routing));
  for i in 1..3 loop
    perform public.crm_command(w,gen_random_uuid(),payload||jsonb_build_object('id',conflict_lead));
  end loop;
  perform public.process_crm_automation();
  perform public.crm_automation(w,jsonb_build_object('kind','save','version',1,'config',cfg));
  if not exists(select from private.crm_assignment_reviews where workspace_id=w and lead_id=conflict_lead
    and previous_owner=rep and reason='Follow-up transfer conflicts with assignment rules')
    then raise exception 'Conflicting rules bypassed or unchanged settings cleared review'; end if;
  perform public.crm_automation(w,jsonb_build_object('kind','save','version',1,'config',cfg||'{"enabled":false}'));
  if exists(select from public.crm_leads where workspace_id=w and id=conflict_lead and pending)
    or not exists(select from public.crm_leads where workspace_id=w and id=second_pick and pending)
    then raise exception 'Pausing automation mishandled a distinct routing decision'; end if;
end $$;
rollback;
