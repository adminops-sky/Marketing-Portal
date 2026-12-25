begin;
do $$
declare
  w uuid:=gen_random_uuid(); other_w uuid:=gen_random_uuid();
  boss uuid:=gen_random_uuid(); backup uuid:=gen_random_uuid(); rep uuid:=gen_random_uuid();
  session_key uuid:=gen_random_uuid(); endpoint text:='https://web.push.apple.com/fixture-crm-device';
  cfg jsonb; lead uuid; payload jsonb; pref jsonb; bindings jsonb; job jsonb; task uuid;
  choices jsonb:='["meeting.push","attendance.email","feedback.email","followup.email"]';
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
  perform set_config('request.jwt.claim.sub',rep::text,true);
  perform public.notification_channel_preferences('{}',true,true);
  perform public.crm_staff_alerts(w,jsonb_build_object('kind','preferences','choices',choices,'revision','initial'));
  reset role;
  perform public.portal_push_device(rep,session_key,endpoint,'bind');
  perform set_config('request.jwt.claim.sub',boss::text,true);
  payload:='{"kind":"create","name":"Customer","phone":"+20123456789","interest":"Car"}';
  lead:=(public.crm_command(w,gen_random_uuid(),payload)->>'id')::uuid;
  if public.crm_desk(w)->>'zone' is distinct from 'UTC' then raise exception 'Workspace clock'; end if;
  bindings:=jsonb_build_object(w,'["email","push"]'::jsonb);
  insert into private.crm_tasks(workspace_id,lead_id,kind,due,ends)
    values(w,lead,'meeting',now()+interval '5 minutes',now()+interval '1 hour') returning id into task;
  job:=public.claim_crm_staff_alert(bindings);
  if job->>'event' is distinct from 'meeting' or public.claim_crm_staff_alert(bindings) is not null
    then raise exception 'Meeting claim %',job; end if;
  update private.crm_tasks set due=due+interval '1 day', ends=ends+interval '1 day' where id=task;
  if public.crm_staff_push_target(rep,endpoint) is not null or public.claim_crm_staff_alert(bindings) is not null
    then raise exception 'Stale schedule'; end if;
  update private.crm_tasks set due=now()-interval '2 hours', ends=now()-interval '1 hour' where id=task;
  if public.claim_crm_staff_alert(bindings)->>'event' is distinct from 'attendance' then raise exception 'Attendance'; end if;
  update private.crm_tasks set state='held' where id=task;
  if public.claim_crm_staff_alert(bindings)->>'event' is distinct from 'feedback' then raise exception 'Feedback'; end if;
  update private.crm_tasks set state='done' where id=task;
  insert into private.crm_tasks(workspace_id,lead_id,kind,due) values(w,lead,'followup',now());
  if public.claim_crm_staff_alert(bindings)->>'event' is distinct from 'followup' then raise exception 'Follow-up'; end if;
  update public.crm_leads set owner_id=backup where workspace_id=w and id=lead;
  if exists(select from private.crm_live_alerts(w,rep) where event in ('meeting','attendance','feedback','followup'))
    then raise exception 'Former owner'; end if;
  update private.crm_tasks set state='cancelled' where workspace_id=w;
  if exists(select from private.crm_live_alerts(w,backup) where event in ('meeting','attendance','feedback','followup'))
    then raise exception 'Cancelled'; end if;
end $$;
rollback;
