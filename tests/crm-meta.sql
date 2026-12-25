begin;
do $$
declare
  w uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); boss uuid:=gen_random_uuid(); rep uuid:=gen_random_uuid();
  cfg jsonb:='{"kind":"save","account":"123","forms":["444"],"page":"page-encrypted","dataset":"999","secret":"dataset-encrypted"}';
  event jsonb:='{"ref":"12345678901234567","name":"Example","phone":"+12025550101","form":"444"}';
  job jsonb; again jsonb; lid uuid; state jsonb;
begin
  insert into auth.users(id,email,email_confirmed_at) select id,id::text||'@crm.test',now() from unnest(array[boss,rep]) id;
  update private.account_approvals set approved_at=now() where user_id in (boss,rep);
  insert into public.organizations(id,name) values(w,'Test');
  insert into public.workspaces(id,organization_id,name) values(w,w,'One'),(other,w,'Two');
  insert into public.workspace_members(workspace_id,user_id,role) values(w,boss,'admin'),(other,boss,'admin'),(w,rep,'member');
  perform set_config('request.jwt.claim.sub',rep::text,true);
  set local role authenticated;
  begin perform public.crm_meta_status(w); raise exception 'Not admin';
    exception when insufficient_privilege then null; end;
  begin perform public.crm_meta_bindings(array['123']); raise exception 'Secret exposed';
    exception when insufficient_privilege then null; end;
  reset role;
  set local role service_role;
  begin perform public.crm_meta_manage(w,rep,cfg); raise exception 'Only admins';
    exception when insufficient_privilege then null; end;
  perform public.crm_meta_manage(w,boss,cfg);
  if public.crm_meta_manage(other,boss,cfg) then raise exception 'Page shared'; end if;
  if public.crm_meta_bindings(array['123'])#>>'{0,page}' is distinct from 'page-encrypted' then raise exception 'Page missing'; end if;
  reset role;
  perform set_config('request.jwt.claim.sub',boss::text,true);
  set local role authenticated;
  state:=public.crm_meta_status(w);
  if state::text like '%encrypted%' or state#>>'{pages,0,account}' is distinct from '123' then raise exception 'Mask'; end if;
  perform public.crm_social(w,'{"kind":"configure","channel":"fb_form","account":"123","mode":"auto"}');
  reset role;
  if public.crm_social_receive(w,'fb_form','123',event)->>'status' is distinct from 'inserted' then raise exception 'Not inserted'; end if;
  perform public.crm_social_receive(w,'fb_form','123',event);
  select id into strict lid from public.crm_leads where workspace_id=w;
  perform public.crm_recycle(w,jsonb_build_object('kind','delete','id',lid));
  if public.claim_crm_conversion() is not null then raise exception 'Deleted lead sent to Meta';end if;
  perform public.crm_recycle(w,jsonb_build_object('kind','restore','id',lid,
    'deletedAt',public.crm_recycle(w,'{"kind":"deleted"}')#>>'{rows,0,deletedAt}'));
  job:=public.claim_crm_conversion();
  if job->>'event' is distinct from 'Lead' or job->>'ref' is distinct from event->>'ref' or job::text like '%Example%'
    or public.claim_crm_conversion() is not null then raise exception 'Replay %',job; end if;
  perform public.complete_crm_conversion((job->>'id')::uuid,(job->>'lease')::uuid,'retry');
  update private.crm_conversions set ready=now()-interval '1 minute' where id=(job->>'id')::uuid;
  again:=public.claim_crm_conversion();
  if again->>'id' is distinct from job->>'id' or again->>'lease'=job->>'lease'
    or public.complete_crm_conversion((job->>'id')::uuid,(job->>'lease')::uuid,'failed') then raise exception 'Retry'; end if;
  perform public.complete_crm_conversion((again->>'id')::uuid,(again->>'lease')::uuid,'sent');
  insert into private.crm_activity(workspace_id,lead_id,author_id,kind,event)
    select w,lid,boss,'qualified','{}' from generate_series(1,2);
  job:=public.claim_crm_conversion();
  if job->>'event' is distinct from 'QualifiedLead' or public.claim_crm_conversion() is not null then raise exception 'Duplicate milestone'; end if;
  insert into private.crm_activity(workspace_id,lead_id,author_id,kind,event) values(w,lid,boss,'won','{}');
  update private.crm_people set opt_out=true where workspace_id=w;
  if public.claim_crm_conversion() is not null then raise exception 'Opt-out'; end if;
  if not public.crm_meta_manage(w,boss,jsonb_build_object('kind','remove','account','123','revision',state#>>'{pages,0,revision}'))
    then raise exception 'Disconnect rejected'; end if;
  if public.crm_meta_bindings(array['123'])<>'[]' then raise exception 'Disconnect'; end if;
end $$;
rollback;
