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
  cfg:=private.crm_routing_config(w)||'{"zone":"UTC","fallback":"East","missedAttempt":"review"}';
  perform private.crm_routing_action(w,jsonb_build_object('kind','routing','routing',cfg));
  lead:=(private.crm_ingest_row(w,'Sample','Forms',false,'{"ref":"L1","name":"Case","phone":"+12025550104"}')->>'id')::uuid;
  update private.crm_journeys set assigned_at='2025-01-06 16:55+00' where workspace_id=w and lead_id=lead;
  if (public.crm_record(w,lead,'read')->>'attempt_due')::timestamptz is distinct from '2025-01-07 09:10+00'::timestamptz
    then raise exception 'Working time not applied'; end if;
  perform public.process_crm_deadlines();
  if exists(select from private.crm_assignment_reviews where workspace_id=w) then raise exception 'The owner has had the lead for a moment only'; end if;
  update private.crm_lead_owners set started_at='2025-01-06 16:55+00' where workspace_id=w and lead_id=lead;
  perform public.process_crm_deadlines();
  if not exists(select from private.crm_assignment_reviews where workspace_id=w and previous_owner=rep) then raise exception 'No review'; end if;
  update private.crm_journeys set attempt=now() where workspace_id=w and lead_id=lead;
  if exists(select from private.crm_assignment_reviews where workspace_id=w) then raise exception 'Stale review'; end if;
  insert into tests.crm_access(workspace_id,user_id,role_code,teams) values(w,peer,'sales_agent','{East}');
  cfg:=private.crm_routing_config(w)||'{"missedAttempt":"automatic"}';
  perform private.crm_routing_action(w,jsonb_build_object('kind','routing','routing',cfg));
  update private.crm_journeys set attempt=null, whatsapp_pending_at=now() where workspace_id=w and lead_id=lead;
  perform public.process_crm_deadlines();
  if exists(select from public.crm_leads where workspace_id=w and owner_id=peer) then raise exception 'Pending outcome bypass'; end if;
  delete from private.crm_assignment_reviews where workspace_id=w;
  update public.crm_leads set pending=false where workspace_id=w;
  update private.crm_journeys set whatsapp_pending_at=null,deadline_checked=false where workspace_id=w and lead_id=lead;
  perform public.process_crm_deadlines();
  perform public.process_crm_deadlines();
  if not exists(select from public.crm_leads where workspace_id=w and owner_id=peer) then raise exception 'No automatic transfer'; end if;
end $$;
rollback;
