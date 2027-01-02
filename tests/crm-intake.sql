begin;
do $$
declare
  w uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); archive uuid:=gen_random_uuid(); boss uuid:=gen_random_uuid(); rep uuid:=gen_random_uuid();
  payload jsonb; item jsonb; result jsonb; lid uuid; review_id uuid; secret text; cfg jsonb;
begin
  insert into auth.users(id,email,email_confirmed_at) select id,id::text||'@crm.test',now() from unnest(array[boss,rep]) id;
  update private.account_approvals set approved_at=now() where user_id in (boss,rep);
  insert into public.organizations(id,name) values(w,'Test');
  insert into public.workspaces(id,organization_id,name) values(w,w,'One'),(other,w,'Two'),(archive,w,'History');
  insert into private.teams(workspace_id,name) values(other,'East');
  insert into public.workspace_members(workspace_id,user_id,role) values(w,boss,'admin'),(other,boss,'admin'),(archive,boss,'admin'),(w,rep,'member');
  insert into tests.crm_access(workspace_id,user_id,role_code,teams) values(w,rep,'telesales','{East}');
  perform set_config('request.jwt.claim.sub',rep::text,true);
  set local role authenticated;
  if public.crm_context(w)->>'name' is distinct from 'Telesales' then raise exception 'role'; end if;
  begin
    perform public.crm_intake(w,'{"kind":"data","page":"crmBatches"}');
    raise exception 'agent read imports';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',boss::text,true);
  item:=jsonb_build_object('ref','A','platform','Meta','platformAccount','East','submission','123','name','Test',
    'phone','+12025550101','interest','Car','owner',rep,'team','East','campaign','Spring','optOut','true',
    'recordType','customer','followup',now()+interval '1 day','received','2024-02-01T09:00:00Z');
  payload:=jsonb_build_object('kind','preview','source','Legacy','account','One','historical',true,'batch',gen_random_uuid(),
    'rows',jsonb_build_array(item,item,item||'{"ref":"B","phone":"x","submission":"456"}'::jsonb));
  result:=public.crm_intake(w,payload);
  if result#>>'{rows,0,status}' is distinct from 'inserted' or result#>>'{rows,1,status}' is distinct from 'skipped'
    or result#>>'{rows,2,status}' is distinct from 'invalid' or exists(select from public.crm_leads)
    then raise exception 'preview %',result; end if;
  payload:=payload||'{"kind":"import"}';
  result:=public.crm_intake(w,payload);
  lid:=(result#>>'{rows,0,id}')::uuid;
  if lid is null or public.crm_intake(w,payload)<>result then raise exception 'batch replay %',result; end if;
  result:=public.crm_record(w,lid,'read');
  if result->>'historical'<>'true' or result#>>'{contact,optOut}'<>'true' or result->>'customerSince' is null
    or result->>'owner_id'<>rep::text or jsonb_array_length(result->'tasks')<>0 then raise exception 'historic %',result; end if;
  perform public.crm_intake(w,jsonb_build_object('kind','activate','id',lid));
  perform public.crm_intake(w,jsonb_build_object('kind','activate','id',lid));
  if jsonb_array_length(public.crm_record(w,lid,'read')->'tasks')<>1 then raise exception 'followup replay'; end if;
  payload:=payload||jsonb_build_object('source','Meta','account','East','batch',gen_random_uuid(),'historical',false,
    'rows',jsonb_build_array(jsonb_build_object('ref','123')));
  result:=public.crm_intake(w,payload);
  if result#>>'{rows,0,id}' is distinct from lid::text then raise exception 'overlap %',result; end if;
  item:=item-'submission'-'platformAccount'-'platform'-'owner'-'followup';
  payload:=payload||jsonb_build_object('batch',gen_random_uuid(),'rows',jsonb_build_array(item));
  result:=public.crm_intake(w,payload);
  if result#>>'{rows,0,status}' is distinct from 'disputed' then raise exception 'phone merge %',result; end if;
  review_id:=(public.crm_intake(w,'{"kind":"data","page":"crmDuplicates"}')#>>'{disputes,0,id}')::uuid;
  perform public.crm_intake(w,jsonb_build_object('kind','match','id',review_id,'decision','link','lead',lid));
  begin
    perform public.crm_intake(w,jsonb_build_object('kind','match','id',review_id,'decision','separate'));
    raise exception 'stale review';
  exception when sqlstate 'PT409' then null; end;
  if (select count(*) from public.crm_leads where workspace_id=w)<>1 then raise exception 'duplicate link'; end if;
  result:=public.crm_intake(other,payload);
  if result#>>'{rows,0,status}' is distinct from 'inserted' then raise exception 'tenant boundary %',result; end if;
  result:=public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','create','name','Other','phone',item->>'phone','interest','New'));
  if result->>'submitted' is distinct from 'true' or (select count(*) from public.crm_leads where workspace_id=w)<>1
    then raise exception 'manual repeat %',result; end if;
  result:=public.crm_intake(w,jsonb_build_object('kind','preview','source','Legacy','account','One','historical',false,'batch',gen_random_uuid(),
    'rows',jsonb_build_array(jsonb_build_object('ref','A','name','New','phone','+12025550109'))));
  if result#>>'{rows,0,status}' is distinct from 'inserted' then raise exception 'type isolation and incomplete intake %',result; end if;
  result:=public.crm_intake(w,jsonb_build_object('kind','preview','source','Past','account','One','historical',true,'batch',gen_random_uuid(),
    'rows',jsonb_build_array(jsonb_build_object('ref','past','name','Past','phone','+12025550110','received','2024-01-01',
      'qualified','2024-02-01','closed','won','closedAt','2024-03-01','value','4000','currency','EGP'))));
  if result#>>'{rows,0,status}' is distinct from 'inserted' then raise exception 'milestones %',result; end if;
  -- Both adapters produce this same row in crm-import.test.ts. Retry with a fresh batch ID.
  payload:='{"kind":"import","source":"History","account":"archive","historical":true,
    "rows":[{"ref":"L-01","recordType":"lead","name":"Example lead","phone":"+12025550101","interest":"Test drive",
    "campaign":"Spring","platform":"Facebook","platformAccount":"Sample ads","form":"Vehicles","submission":"F-01","received":"2026-03-10T10:00:00Z"}]}';
  result:=public.crm_intake(archive,payload||jsonb_build_object('batch',gen_random_uuid()));
  if result#>>'{rows,0,status}' is distinct from 'inserted' then raise exception 'File import %',result; end if;
  lid:=(result#>>'{rows,0,id}')::uuid;
  result:=public.crm_intake(archive,payload||jsonb_build_object('batch',gen_random_uuid()));
  if result#>>'{rows,0,status}' is distinct from 'skipped' or result#>>'{rows,0,id}' is distinct from lid::text
    or (select count(*) from public.crm_leads where workspace_id=archive)<>1
    or public.crm_intake(archive,'{"kind":"data","page":"summary"}')->'alerts' is distinct from '[]'::jsonb
    then raise exception 'API replay after file import %',result; end if;
  cfg:=public.crm_intake(w,'{"kind":"source","source":"Website","account":"One","form":"test","mapping":{"ref":"event"}}');
  secret:=cfg->>'secret';
  reset role;
  perform set_config('request.jwt.claim.sub','',true);
  set local role service_role;
  begin
    perform public.crm_receive('unauthorized','{}');
    raise exception 'unverified sender';
  exception when insufficient_privilege then null; end;
  item:='{"event":"id01","form":"test","name":"Web","phone":"+12025550103","interest":"Service"}';
  result:=public.crm_receive(secret,item);
  if result->>'status' is distinct from 'inserted' or public.crm_receive(secret,item)->>'status' is distinct from 'skipped'
    then raise exception 'webhook replay %',result; end if;
  reset role;
  if (select count(*) from public.crm_leads where workspace_id=w)<>2 then raise exception 'webhook count'; end if;
  -- A sender without a signed-in person is read month first and in UTC, and the session keeps its own settings.
  perform private.crm_ingest_row(w,'Website','One',false,'{"ref":"us","name":"Us","phone":"+12025550177","interest":"Service","received":"12/30/2026"}');
  if not exists(select from public.crm_leads where workspace_id=w and received_at='2026-12-30T00:00:00Z') or current_setting('datestyle')<>'ISO, MDY' then raise exception 'Date of a sender'; end if;
  -- So is a date in the profile, also when a person decides the row later.
  insert into private.crm_workflows(workspace_id,config) select w,jsonb_set(r,'{fields}',r->'fields'||'[{"id":"birthday","label":"Birthday","target":"inquiry","type":"date"}]')
    from private.crm_rules(w) r on conflict(workspace_id) do update set config=excluded.config;
  result:=private.crm_ingest_row(w,'Website','One',false,'{"ref":"us2","name":"Us","phone":"+12025550177","interest":"Interest pending","fields":{"birthday":"05/06/1990"}}');
  if (select input#>>'{fields,birthday}' from private.crm_disputes where id=(result->>'review')::uuid) is distinct from '1990-05-06' then raise exception 'Date of a waiting row %',result; end if;
end $$;
rollback;
