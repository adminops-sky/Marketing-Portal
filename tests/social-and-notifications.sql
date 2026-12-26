begin;
do $$
declare
  w uuid:=gen_random_uuid(); boss uuid:=gen_random_uuid(); rep uuid:=gen_random_uuid(); other uuid:=gen_random_uuid();
  lead uuid; task uuid; feed jsonb; result jsonb; meeting timestamptz:=date_trunc('day',now()+interval '3 days')+interval '12 hours'; n int;
begin
  insert into auth.users(id,email,email_confirmed_at) select id,id::text||'@notice.test',now() from unnest(array[boss,rep,other]) id;
  update private.account_approvals set approved_at=now() where user_id in (boss,rep,other);
  insert into public.organizations(id,name) values(w,'Notices');
  insert into public.workspaces(id,organization_id,name) values(w,w,'Notices');
  insert into public.workspace_members(workspace_id,user_id,role) values(w,boss,'admin'),(w,rep,'member'),(w,other,'member');
  insert into public.crm_workspace_access(workspace_id,user_id,role_code,teams) values(w,rep,'sales_agent','{East}'),(w,other,'sales_agent','{East}');
  perform set_config('request.jwt.claim.sub',boss::text,true);
  perform public.crm_social(w,'{"kind":"configure","channel":"messenger","account":"123","mode":"auto"}');
  perform public.crm_social(w,'{"kind":"configure","channel":"fb_form","account":"123","mode":"auto"}');
  perform set_config('request.jwt.claim.sub','',true);

  -- Two messages from one sender are one open lead. After it closes, the next message is a new one.
  perform public.crm_social_receive(w,'messenger','123','{"ref":"m1","sender":"77"}');
  result:=public.crm_social_receive(w,'messenger','123','{"ref":"m2","sender":"77"}');
  if result->>'status'<>'updated' or (select count(*) from public.crm_leads where workspace_id=w)<>1 then raise exception 'Repeat message made a lead %',result; end if;
  perform public.crm_social_receive(w,'messenger','123','{"ref":"m3","sender":"78"}');
  if (select count(*) from public.crm_leads where workspace_id=w)<>2 then raise exception 'Senders merged'; end if;
  update private.crm_journeys j set closed='lost' from private.crm_receipts r where r.workspace_id=w and r.ref='77' and r.record_type='sender'
    and j.workspace_id=w and j.lead_id=r.lead_id;
  perform public.crm_social_receive(w,'messenger','123','{"ref":"m4","sender":"77"}');
  if (select count(*) from public.crm_leads where workspace_id=w)<>3 then raise exception 'Closed lead reused'; end if;
  set constraints all immediate; set constraints all deferred;
  if exists(select from private.portal_notification_events where workspace_id=w and action='capture') then raise exception 'Captured lead reported as waiting'; end if;

  -- A form Facebook did not hand over is reported once and asked for again later.
  perform public.crm_social_receive(w,'fb_form','123','{"ref":"901","form":"5","fetchFailed":"true"}');
  perform public.crm_social_receive(w,'fb_form','123','{"ref":"902","form":"5","fetchFailed":"true"}');
  set constraints all immediate; set constraints all deferred;
  if (select count(*) from private.portal_notification_events where workspace_id=w and action='capture' and subject_id=boss)<>1
    then raise exception 'Expected one capture notice'; end if;
  if exists(select from public.claim_crm_form_retries()) then raise exception 'Retried too early'; end if;
  update private.crm_submissions set arrived=now()-interval '10 minutes' where workspace_id=w and ref='901';
  select count(*) into n from public.claim_crm_form_retries();
  if n<>1 or exists(select from public.claim_crm_form_retries()) then raise exception 'Expected one retry, got %',n; end if;
  if public.crm_social_receive(w,'fb_form','123','{"ref":"901","form":"5","name":"Retry","phone":"+201000000009"}')->>'status'<>'inserted'
    then raise exception 'Retry did not make a lead'; end if;

  -- A moved meeting replaces its earlier notification, and the previous owner hears about a transfer.
  perform set_config('request.jwt.claim.sub',rep::text,true);
  lead:=(public.crm_command(w,gen_random_uuid(),'{"kind":"create","name":"Meet","phone":"+201000000001","interest":"Villa","team":"East"}')->>'id')::uuid;
  perform set_config('request.jwt.claim.sub',boss::text,true);
  insert into private.crm_tasks(workspace_id,lead_id,kind,due) values(w,lead,'meeting',meeting) returning id into task;
  update private.crm_tasks set due=due+interval '1 day' where id=task;
  insert into private.crm_targets(workspace_id,month,measure,owner,amount) values(w,date_trunc('month',now())::date,'won',rep,5);
  perform set_config('request.jwt.claim.sub',rep::text,true);
  feed:=public.portal_notification_feed('history',null,'all','crm',null,null)->'items';
  if (select count(*) from jsonb_array_elements(feed) e where e->>'action' like 'meeting%')<>1
    or not feed @> '[{"action":"meeting_moved","interest":"Villa"}]' or not feed @> '[{"action":"target"}]' then raise exception 'Schedule notices %',feed; end if;
  perform set_config('request.jwt.claim.sub',boss::text,true);
  update public.crm_leads set owner_id=other where id=lead;
  perform set_config('request.jwt.claim.sub',rep::text,true);
  feed:=public.portal_notification_feed('history',null,'all','crm',null,null)->'items';
  if not feed @> '[{"action":"transferred"}]' or feed @> '[{"action":"meeting_moved"}]' then raise exception 'Transfer notices %',feed; end if;

  -- Named record and person, and a lost connection reaches administrators only.
  insert into private.social_accounts(workspace_id,provider,external_id,display_name,sponsor,secret_id)
    values(w,'facebook','55','Main Page',boss,gen_random_uuid());
  update private.social_accounts set status='access' where workspace_id=w;
  perform set_config('request.jwt.claim.sub',rep::text,true);
  update auth.users set raw_user_meta_data='{"display_name":"Rep Name"}' where id=rep;
  insert into public.projects(workspace_id,name) values(w,'Launch');
  perform set_config('request.jwt.claim.sub',boss::text,true);
  feed:=public.portal_notification_feed('history',null,'all',null,null,null)->'items';
  if not feed @> '[{"action":"social_failed","record":"Main Page"}]' or not feed @> '[{"area":"project","record":"Launch","actor":"Rep Name"}]'
    then raise exception 'Names missing %',feed; end if;
  perform set_config('request.jwt.claim.sub',rep::text,true);
  if public.portal_notification_feed('history',null,'all','integration',null,null)->'items' @> '[{"action":"social_failed"}]' then raise exception 'Leaked connection notice'; end if;
end $$;
rollback;
