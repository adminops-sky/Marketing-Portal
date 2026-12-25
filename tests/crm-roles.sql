begin;
do $$
declare
  a uuid := gen_random_uuid(); b uuid := gen_random_uuid();
  boss uuid := gen_random_uuid(); rep uuid := gen_random_uuid(); peer uuid := gen_random_uuid();
  mgr uuid := gen_random_uuid(); customer uuid := gen_random_uuid();
  mine uuid := gen_random_uuid(); other uuid := gen_random_uuid(); remote_id uuid := gen_random_uuid();
  free_id uuid := gen_random_uuid(); pending_id uuid := gen_random_uuid();
  settings jsonb; custom text; result jsonb;
begin
  insert into auth.users(id,email,email_confirmed_at)
    select id,id::text||'@crm.test',now() from unnest(array[boss,rep,peer,mgr]) id;
  update private.account_approvals set approved_at=now() where user_id in (boss,rep,peer,mgr);
  insert into public.organizations(id,name) values(a,'CRM');
  insert into public.workspaces(id,organization_id,name) values(a,a,'Strada'),(b,a,'Bauto');
  insert into public.workspace_members(workspace_id,user_id,role) values
    (a,boss,'member'),(a,rep,'owner'),(a,peer,'member'),(a,mgr,'member'),(b,rep,'member');
  insert into public.crm_workspace_access(workspace_id,user_id,role_code,teams) values
    (a,boss,'crm_admin','{}'),(a,rep,'sales_agent','{East}'),(a,peer,'sales_agent','{East}'),
    (a,mgr,'sales_manager','{East,South}'),(b,rep,'sales_agent','{East}');
  insert into public.crm_leads(workspace_id,id,team,owner_id,source,interest) values
    (a,mine,'East',rep,'Meta','A'),(a,other,'East',peer,'Web','B'),(a,remote_id,'West',peer,'Web','C'),
    (a,free_id,'East',null,'Web','D'),(a,pending_id,'East',null,'Web','E'),(b,mine,'East',rep,'Bauto','F');
  update public.crm_leads set pending=true where id=pending_id;
  insert into private.crm_details(workspace_id,lead_id,customer_id,contact,fields) values
    (a,mine,customer,'{"phone":"111"}','{"budget":1}'),(a,other,customer,'{"phone":"222"}','{}'),
    (b,mine,customer,'{"phone":"333"}','{}');
  insert into private.crm_activity(workspace_id,lead_id,author_id,kind,field_values) values
    (a,other,peer,'call','{"budget":2}'),(b,mine,rep,'meeting','{}');
  perform set_config('request.jwt.claim.sub',boss::text,true);
  set local role authenticated;
  settings := public.crm_settings(a);
  if jsonb_array_length(settings->'roles')<>7 or exists(select from public.crm_leads)
    or public.crm_record(a,mine,'read') is not null or public.crm_context(b) is not null then
    raise exception 'admin data boundary'; end if;
  perform public.crm_update(a,(settings->>'revision')::uuid,
    '{"kind":"role","name":"Campaign analyst","scope":"none","permissions":["reports"]}');
  begin
    perform public.crm_update(a,(settings->>'revision')::uuid,'{"kind":"visibility","mode":"team"}');
    raise exception 'stale write accepted';
  exception when sqlstate 'PT409' then null; end;
  settings := public.crm_settings(a);
  select r->>'code' into strict custom from jsonb_array_elements(settings->'roles') r where r->>'name'='Campaign analyst';
  perform set_config('request.jwt.claim.sub',rep::text,true);
  if (select count(*) from public.crm_leads)<>2 or public.crm_record(a,other,'read') is not null
    or public.crm_record(a,mine,'export') is not null then raise exception 'assigned scope'; end if;
  result := public.crm_record(a,mine,'read');
  if result#>>'{contact,phone}' is distinct from '111' or result#>>'{timeline,0,kind}' is distinct from 'call'
    or jsonb_array_length(result->'timeline')<>1 then raise exception 'linked history %',result; end if;
  begin
    perform public.crm_update(a,(settings->>'revision')::uuid,'{"kind":"visibility","mode":"team"}');
    raise exception 'portal owner bypass';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',boss::text,true);
  perform public.crm_update(a,(settings->>'revision')::uuid,'{"kind":"visibility","mode":"team"}');
  perform set_config('request.jwt.claim.sub',rep::text,true);
  if (select count(*) from public.crm_leads where workspace_id=a)<>2 or public.crm_record(a,other,'whatsapp') is not null
    or public.crm_record(a,other,'edit') is not null or public.crm_record(a,other,'fields_edit') is not null
    then raise exception 'team visibility'; end if;
  perform set_config('request.jwt.claim.sub',boss::text,true);
  perform public.crm_update(a,(public.crm_settings(a)->>'revision')::uuid,'{"kind":"visibility","mode":"queue"}');
  perform set_config('request.jwt.claim.sub',mgr::text,true);
  if exists(select from public.crm_leads where id=remote_id) or public.crm_record(a,other,'edit') is null
    or not public.crm_queue_action(a,free_id,'release')
    or public.crm_queue_action(a,pending_id,'release') then raise exception 'release'; end if;
  perform set_config('request.jwt.claim.sub',rep::text,true);
  if jsonb_array_length(public.crm_queue(a))<>1 or public.crm_record(a,free_id,'read') is not null
    or not public.crm_queue_action(a,free_id,'claim') then raise exception 'queue'; end if;
  perform set_config('request.jwt.claim.sub',peer::text,true);
  if public.crm_queue_action(a,free_id,'claim') or public.crm_record(a,free_id,'read') is not null then
    raise exception 'double claim'; end if;
  perform set_config('request.jwt.claim.sub',boss::text,true);
  perform public.crm_update(a,(public.crm_settings(a)->>'revision')::uuid,
    jsonb_build_object('kind','member','id',rep,'code',custom,'teams','[]'::jsonb));
  perform set_config('request.jwt.claim.sub',rep::text,true);
  if public.crm_context(a)->>'name' is distinct from 'Campaign analyst' or exists(select from public.crm_leads where workspace_id=a)
    or public.crm_record(a,mine,'ai') is not null or public.crm_record(a,mine,'read') is not null then
    raise exception 'custom aggregate scope'; end if;
  if public.crm_record(a,mine,'search') is not null or public.crm_record(a,mine,'export') is not null
    or public.crm_record(a,mine,'whatsapp') is not null then raise exception 'aggregate access leaked'; end if;
  perform set_config('request.jwt.claim.sub',boss::text,true);
  begin
    perform public.crm_update(a,(public.crm_settings(a)->>'revision')::uuid,
      jsonb_build_object('kind','member','id',boss,'code','sales_agent'));
    raise exception 'self assignment';
  exception when insufficient_privilege then null; end;
  begin
    perform public.crm_update(a,(public.crm_settings(a)->>'revision')::uuid,
      '{"kind":"role","name":"Unsafe","scope":"workspace","permissions":["roles"]}');
    raise exception 'unknown permission';
  exception when check_violation then null; end;
  perform public.crm_update(a,(public.crm_settings(a)->>'revision')::uuid,
    jsonb_build_object('kind','role','id',custom,'name','Masked reviewer','scope','assigned',
      'permissions','["history","export","ai","fields_manage"]'::jsonb));
  perform set_config('request.jwt.claim.sub',rep::text,true);
  foreach custom in array array['read','search','export','ai'] loop
    result := public.crm_record(a,mine,custom);
    if result is null or result ?| array['fields','contact'] or (result#>'{timeline,0}') ? 'fields' then
      raise exception 'masked projection % %',custom,result; end if;
  end loop;
  if public.crm_record(a,mine,'fields_edit') is not null or public.crm_record(a,mine,'delete') is not null then
    raise exception 'builder cannot edit values or delete'; end if;
  perform set_config('request.jwt.claims','{"client_id":"fixture"}',true);
  if public.crm_context(a) is not null or public.crm_record(a,mine,'export') is not null or exists(select from public.crm_leads)
    then raise exception 'connector bypass'; end if;
  perform set_config('request.jwt.claims','{}',true);
  reset role;
  if private.crm_project(a,rep,mine,'notification')->>'id' is distinct from mine::text or
    private.crm_project(a,peer,mine,'notification') is not null then raise exception 'wrong notification recipient'; end if;
  update public.crm_leads set owner_id=peer where workspace_id=a and id=mine;
  set local role authenticated;
  if public.crm_record(a,mine,'read') is not null then raise exception 'former owner retained timeline'; end if;
  perform set_config('request.jwt.claim.sub',boss::text,true);
  perform public.crm_update(a,(public.crm_settings(a)->>'revision')::uuid,
    jsonb_build_object('kind','member','id',rep,'code',null));
  if jsonb_array_length(public.crm_settings(a)->'history')<5 then raise exception 'history'; end if;
  perform set_config('request.jwt.claim.sub',rep::text,true);
  if public.crm_record(a,free_id,'read') is not null or public.crm_context(a) is not null or public.crm_context(b)->>'code' is distinct from 'sales_agent'
    or public.crm_record(b,mine,'read')#>>'{contact,phone}' is distinct from '333' then raise exception 'revocation'; end if;
  reset role;
  if private.crm_project(a,rep,free_id,'notification') is not null or private.crm_project(a,rep,free_id,'background') is not null
    or not exists(select from public.workspace_members where workspace_id=a and user_id=rep and role='owner')
    then raise exception 'worker/portal isolation'; end if;
end $$;
rollback;
