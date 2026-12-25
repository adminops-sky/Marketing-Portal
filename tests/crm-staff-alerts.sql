begin;
do $$
declare
  w uuid:=gen_random_uuid(); other_w uuid:=gen_random_uuid();
  boss uuid:=gen_random_uuid(); backup uuid:=gen_random_uuid(); rep uuid:=gen_random_uuid();
  session_key uuid:=gen_random_uuid(); endpoint text:='https://web.push.apple.com/fixture-crm-device';
  cfg jsonb; lead uuid; payload jsonb; pref jsonb; bindings jsonb; job jsonb; review uuid;
  choices jsonb:='["assignment.email","assignment.push","assignment.whatsapp","backup.email"]';
begin
  insert into auth.users(id,email,email_confirmed_at)
    select id,id::text||'@routing.test',now() from unnest(array[boss,backup,rep]) id;
  insert into auth.sessions(id,user_id) values(session_key,rep);
  update private.account_approvals set approved_at=now() where user_id in (boss,backup,rep);
  insert into public.organizations(id,name) values(w,'Alerts');
  insert into public.workspaces(id,organization_id,name) values(w,w,'One'),(other_w,w,'Two');
  insert into public.workspace_members(workspace_id,user_id,role) values
    (w,boss,'admin'),(other_w,boss,'admin'),(w,backup,'member'),(w,rep,'member');
  insert into public.crm_workspace_access(workspace_id,user_id,role_code,teams) values
    (w,rep,'sales_agent','{East}'),(w,backup,'sales_manager','{East}');
  perform set_config('request.jwt.claim.sub',boss::text,true);
  cfg:=private.crm_routing_config(w)||jsonb_build_object('primary',boss,'backup',backup,'zone','UTC','fallback','East');
  perform private.crm_routing_action(w,jsonb_build_object('kind','routing','routing',cfg));
  set local role authenticated;
  perform public.crm_staff_alerts(w,jsonb_build_object('kind','policy','choices',choices,'revision','initial'));
  if public.crm_staff_alerts(other_w,'{"kind":"read"}')->'policy'<>'[]' then raise exception 'Workspace leak'; end if;
  perform set_config('request.jwt.claim.sub',backup::text,true);
  perform public.notification_channel_preferences('{}',true,true);
  perform public.crm_staff_alerts(w,jsonb_build_object('kind','preferences','choices',choices,'revision','initial'));
  perform set_config('request.jwt.claim.sub',rep::text,true);
  begin
    perform public.claim_crm_staff_alert('{}'); raise exception 'Worker exposed';
  exception when insufficient_privilege then null; end;
  begin
    perform public.crm_staff_alerts(w,jsonb_build_object('kind','policy','choices',choices,'revision','initial'));
    raise exception 'Staff changed policy';
  exception when insufficient_privilege then null; end;
  pref:=public.crm_staff_alerts(w,'{"kind":"read"}');
  if pref->'preferences'<>'[]' or pref->'consent'<>'false' then raise exception 'Opted in by default'; end if;
  perform public.notification_channel_preferences('{}',true,true);
  pref:=public.crm_staff_alerts(w,jsonb_build_object('kind','preferences','choices',choices,'revision','initial','consent',true));
  pref:=public.crm_staff_alerts(w,jsonb_build_object('kind','preferences','choices',choices,'revision',pref->'personalRevision','consent',false));
  if pref->'preferences' ? 'assignment.whatsapp' then raise exception 'Opt-out ignored'; end if;
  reset role;
  perform public.portal_push_device(rep,session_key,endpoint,'bind');
  perform set_config('request.jwt.claim.sub',boss::text,true);
  payload:='{"kind":"create","name":"Customer","phone":"+20123456789","interest":"Car"}';
  lead:=(public.crm_command(w,gen_random_uuid(),payload)->>'id')::uuid;
  bindings:=jsonb_build_object(w,jsonb_build_array('email','push','whatsapp/'||rep));
  set local role service_role;
  if public.claim_crm_staff_alert('{}') is not null or public.claim_crm_staff_alert(jsonb_build_object(other_w,'["email"]'::jsonb)) is not null
    then raise exception 'Unbound sender'; end if;
  job:=public.claim_crm_staff_alert(jsonb_build_object(w,'["email"]'::jsonb));
  if job->>'actor' is distinct from rep::text or job::text like '%Customer%' then raise exception 'Assignment %',job; end if;
  if not public.complete_crm_staff_alert((job->>'id')::uuid,'failed') then raise exception 'Failed delivery'; end if;
  job:=public.claim_crm_staff_alert(bindings);
  if job->>'address' is distinct from endpoint or public.crm_staff_push_target(rep,endpoint) is distinct from w
    or public.crm_staff_push_target(rep,endpoint) is not null then raise exception 'Device'; end if;
  if public.claim_crm_staff_alert(bindings) is not null then raise exception 'Duplicate or opted out delivery'; end if;
  reset role;
  perform set_config('request.jwt.claim.sub',rep::text,true);
  pref:=public.crm_staff_alerts(w,'{"kind":"read"}');
  if pref#>>'{active,assignment}' is distinct from '1' or pref->>'failed'<>'1' then raise exception 'Missing fallback'; end if;
  perform public.crm_staff_alerts(w,'{"kind":"retry"}');
  job:=public.claim_crm_staff_alert(bindings);
  if job->>'channel' is distinct from 'email' then raise exception 'Missing retry'; end if;
  perform public.complete_crm_staff_alert((job->>'id')::uuid,'failed');
  perform public.crm_staff_alerts(w,'{"kind":"retry"}');
  update private.crm_journeys set assigned_at=clock_timestamp()-interval '8 days' where workspace_id=w and lead_id=lead;
  if (select count(*) from private.crm_live_alerts(w,rep) where event in ('attempt','contact'))<>2
    then raise exception 'Missing deadlines'; end if;
  update private.crm_journeys set attempt=clock_timestamp() where workspace_id=w and lead_id=lead;
  if exists(select from private.crm_live_alerts(w,rep) where event in ('attempt','assignment'))
    or not exists(select from private.crm_live_alerts(w,rep) where event='contact')
    then raise exception 'Attempt incorrectly resolved both deadlines'; end if;
  update private.crm_journeys set attempt=null where workspace_id=w and lead_id=lead;
  perform public.crm_staff_alerts(w,jsonb_build_object('kind','preferences','choices',choices,'revision',pref->'personalRevision','consent',true));
  update private.crm_routes set notified_at=clock_timestamp() where workspace_id=w and lead_id=lead;
  job:=public.claim_crm_staff_alert(jsonb_build_object(w,jsonb_build_array('whatsapp/'||rep)));
  if job->>'channel' is distinct from 'whatsapp' or job->>'address' is distinct from '' then raise exception 'Unsafe staff binding'; end if;
  delete from public.crm_workspace_access where workspace_id=w and user_id=rep;
  if public.claim_crm_staff_alert(bindings) is not null then raise exception 'Revoked access'; end if;
  insert into private.crm_assignment_reviews(workspace_id,lead_id,reason,destination,choose_pipeline,created,due)
    values(w,lead,'conflict','East',false,clock_timestamp(),clock_timestamp()+interval '1 hour') returning id into review;
  if public.claim_crm_staff_alert(bindings) is not null then raise exception 'Premature backup'; end if;
  update private.crm_assignment_reviews set due=clock_timestamp() where id=review;
  if not exists(select from private.crm_live_alerts(w,backup) where event='backup') then raise exception 'Missing backup'; end if;
  delete from private.crm_assignment_reviews where id=review;
  if public.claim_crm_staff_alert(bindings) is not null then raise exception 'Stale backup'; end if;
end $$;
rollback;
