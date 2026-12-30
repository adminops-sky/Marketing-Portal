begin;
do $$
declare
  a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); boss uuid:=gen_random_uuid();
  superuser_id uuid:=gen_random_uuid(); rep uuid:=gen_random_uuid(); peer uuid:=gen_random_uuid();
  first_id uuid; second_id uuid; person uuid; request_id uuid:=gen_random_uuid();
  cfg jsonb; payload jsonb; result jsonb;
begin
  insert into auth.users(id,email,email_confirmed_at)
    select id,id::text||'@crm.test',now() from unnest(array[boss,rep,peer,superuser_id]) id;
  update private.account_approvals set approved_at=now() where user_id in (boss,rep,peer,superuser_id);
  insert into private.platform_administrators(user_id) values(superuser_id);
  insert into public.organizations(id,name) values(a,'CRM');
  insert into public.workspaces(id,organization_id,name) values(a,a,'One'),(b,a,'Two');
  insert into public.workspace_members(workspace_id,user_id,role) values
    (a,boss,'admin'),(b,boss,'member'),(a,rep,'member'),(a,peer,'member'),(b,rep,'member');
  insert into tests.crm_access(workspace_id,user_id,role_code,teams) values
    (a,rep,'sales_agent','{East}'),(a,peer,'sales_agent','{East}'),(b,rep,'sales_agent','{East}');
  insert into private.teams(workspace_id,name) values(a,'West');
  perform set_config('request.jwt.claim.sub',superuser_id::text,true);
  set local role authenticated;
  if public.crm_context(a)->>'scope' is distinct from 'workspace' then raise exception 'super admin'; end if;
  perform public.crm_update(a,(public.crm_settings(a)->>'revision')::uuid,
    jsonb_build_object('kind','member','id',superuser_id,'code','sales_agent','teams',array['West']));
  if public.crm_context(a)#>>'{teams,0}' is distinct from 'West' then raise exception 'super admin group'; end if;
  perform set_config('request.jwt.claim.sub',boss::text,true);
  if public.crm_context(b) is not null then raise exception 'workspace admin crossed tenant'; end if;
  perform public.crm_update(a,(public.crm_settings(a)->>'revision')::uuid,
    jsonb_build_object('kind','member','id',boss,'code','sales_agent','teams',array['East']));
  if public.crm_context(a)->>'scope' is distinct from 'workspace' then raise exception 'admin lost access'; end if;
  if exists(select from jsonb_array_elements(public.crm_settings(a)->'members') m where m->>'id'=superuser_id::text)
    then raise exception 'platform admin exposed'; end if;
  cfg:=public.crm_desk(a)->'config';
  cfg:=cfg||'{"method":"review"}'||jsonb_build_object('fields',cfg->'fields'||'[{"id":"budget","label":"Budget","section":"Details","target":"lead","type":"number","required":true},{"id":"language","label":"Language","section":"Contact","target":"contact","type":"text"}]');
  perform public.crm_command(a,gen_random_uuid(),jsonb_build_object('kind','configure','config',cfg));
  payload:=jsonb_build_object('kind','create','name','Test','phone','+201000000000','interest','One','owner',rep,'team','East','source','Manual');
  first_id:=(public.crm_command(a,request_id,payload)->>'id')::uuid;
  if first_id is null or (public.crm_command(a,request_id,payload)->>'id')::uuid<>first_id then raise exception 'create replay'; end if;
  perform public.crm_command(a,gen_random_uuid(),jsonb_build_object('kind','followup','id',first_id,'due',now()+interval '30 days'));
  person:=(public.crm_record(a,first_id,'read')->>'person')::uuid;
  second_id:=(public.crm_command(a,gen_random_uuid(),payload||jsonb_build_object('person',person,'owner',peer,'interest','Two'))->>'id')::uuid;
  perform set_config('request.jwt.claim.sub',rep::text,true);
  result:=public.portal_notification_feed('history',null,'all','crm',null,null);
  if jsonb_array_length(result->'items')<>2 or result#>>'{items,0,leadId}' is distinct from first_id::text
    or result#>>'{items,0,action}' is distinct from 'followup' or result#>>'{items,1,action}' is distinct from 'assigned' then raise exception 'Wrong assignment or duplicate %',result; end if;
  perform public.notification_preferences('{crm}');
  if public.portal_notification_feed('history',null,'all','crm',null,null)->'items'<>'[]'::jsonb then raise exception 'Muted CRM'; end if;
  perform public.notification_preferences('{}');
  if public.crm_record(a,second_id,'read') is not null or jsonb_array_length(public.crm_desk(a)->'leads')<>1 then raise exception 'assigned leads'; end if;
  begin
    perform public.crm_command(a,gen_random_uuid(),jsonb_build_object('kind','note','id',second_id,'note','private'));
    raise exception 'peer edit';
  exception when insufficient_privilege then null; end;
  begin
    perform public.crm_command(a,gen_random_uuid(),jsonb_build_object('kind','qualify','id',first_id));
    raise exception 'missing budget';
  exception when check_violation then null; end;
  perform public.crm_command(a,gen_random_uuid(),jsonb_build_object('kind','profile','id',first_id,'values','{"budget":900,"language":"Arabic"}'::jsonb));
  begin
    perform public.crm_command(a,gen_random_uuid(),jsonb_build_object('kind','call','id',first_id,'outcome','No answer'));
    raise exception 'missing retry';
  exception when check_violation then null; end;
  request_id:=gen_random_uuid();
  payload:=jsonb_build_object('kind','call','id',first_id,'outcome','No answer','due',now()+interval '1 day');
  perform public.crm_command(a,request_id,payload);
  perform public.crm_command(a,request_id,payload);
  result:=public.crm_record(a,first_id,'read');
  if result->>'attempt' is null or result->>'connected' is not null or jsonb_array_length(result->'tasks')<>2 then
    raise exception 'first attempt or duplicate callback %',result; end if;
  perform public.crm_command(a,gen_random_uuid(),jsonb_build_object('kind','call','id',first_id,'outcome','Connected'));
  perform public.crm_command(a,gen_random_uuid(),jsonb_build_object('kind','qualify','id',first_id));
  if public.crm_record(a,first_id,'read')->>'review' is distinct from 'pending' then raise exception 'review missing'; end if;
  begin
    perform public.crm_command(a,gen_random_uuid(),jsonb_build_object('kind','move','stage','low-budget','id',first_id));
    raise exception 'pending review closed';
  exception when check_violation then
    if sqlerrm not like '%waits for its qualification review%' then raise exception 'A waiting lead says: %',sqlerrm; end if; end;
  -- The sender cannot approve the own request, takes it back once, and asks again.
  begin
    perform public.crm_command(a,gen_random_uuid(),jsonb_build_object('kind','approve','id',first_id));
    raise exception 'own approval';
  exception when insufficient_privilege then null; end;
  perform public.crm_command(a,gen_random_uuid(),jsonb_build_object('kind','return','id',first_id,'reason','Withdrawn by the sender'));
  if public.crm_record(a,first_id,'read')->>'review' is not null then raise exception 'not withdrawn'; end if;
  begin
    perform public.crm_command(a,gen_random_uuid(),jsonb_build_object('kind','return','id',first_id,'reason','Again'));
    raise exception 'withdrawn twice';
  exception when insufficient_privilege then null; end;
  -- Somebody else asks for the owner and takes it back. The owner does not read that a manager returned the lead.
  perform set_config('request.jwt.claim.sub',boss::text,true);
  perform public.crm_command(a,gen_random_uuid(),jsonb_build_object('kind','qualify','id',first_id));
  perform public.crm_command(a,gen_random_uuid(),jsonb_build_object('kind','return','id',first_id,'reason','Withdrawn by the sender'));
  perform set_config('request.jwt.claim.sub',rep::text,true);
  if public.portal_notification_feed('history',null,'all','crm',null,null)->'items' @> '[{"action":"returned"}]' then raise exception 'The owner reads that the lead was returned'; end if;
  if public.crm_record(a,first_id,'read')->>'review' is not null or not public.crm_record(a,first_id,'read')->'timeline' @> '[{"kind":"review withdrawn"}]'
    then raise exception 'The history does not say that the request was withdrawn'; end if;
  perform public.crm_command(a,gen_random_uuid(),jsonb_build_object('kind','qualify','id',first_id));
  perform set_config('request.jwt.claim.sub',peer::text,true);
  result:=public.crm_record(a,second_id,'read');
  if result#>>'{fields,language}' is distinct from 'Arabic' or result->'fields' ? 'budget'
    or not exists(select from jsonb_array_elements(result->'timeline') e where e->>'kind'='call')
    then raise exception 'customer timeline %',result; end if;
  perform set_config('request.jwt.claim.sub',boss::text,true);
  if public.portal_notification_feed('history',null,'all','crm',null,null)#>>'{items,0,action}' is distinct from 'qualification'
    then raise exception 'No qualification request'; end if;
  perform public.crm_command(a,gen_random_uuid(),jsonb_build_object('kind','return','id',first_id,'reason','Confirm details'));
  perform set_config('request.jwt.claim.sub',rep::text,true);
  if public.portal_notification_feed('history',null,'all','crm',null,null)#>>'{items,0,action}' is distinct from 'returned'
    then raise exception 'No returned review'; end if;
  result:=public.crm_record(a,first_id,'read');
  if result->>'review' is distinct from 'returned' or result->>'owner_id' is distinct from rep::text
    then raise exception 'Returning a qualification must keep its owner'; end if;
  perform public.crm_command(a,gen_random_uuid(),jsonb_build_object('kind','qualify','id',first_id));
  perform set_config('request.jwt.claim.sub',boss::text,true);
  request_id:=gen_random_uuid();
  payload:=jsonb_build_object('kind','approve','id',first_id);
  perform public.crm_command(a,request_id,payload);
  perform public.crm_command(a,request_id,payload);
  perform public.crm_command(a,gen_random_uuid(),jsonb_build_object('kind','transfer','id',first_id,'owner',peer,'team','East'));
  perform set_config('request.jwt.claim.sub',rep::text,true);
  if public.crm_record(a,first_id,'read') is not null or public.crm_record(a,first_id,'search') is not null
    or public.crm_record(a,first_id,'ai') is not null or jsonb_array_length(public.crm_desk(a)->'leads')<>0 then raise exception 'old owner'; end if;
  payload:=jsonb_build_object('kind','create','name','Another','phone','+201000000000','interest','Different','team','East');
  result:=public.crm_record(b,(public.crm_command(b,gen_random_uuid(),payload)->>'id')::uuid,'read');
  if result->>'person'=person::text or jsonb_array_length(result->'timeline')<>1 then raise exception 'cross-company history'; end if;
  perform set_config('request.jwt.claim.sub',peer::text,true);
  request_id:=gen_random_uuid();
  payload:=jsonb_build_object('kind','deal','name','Deal','stage','won','id',first_id,'value',100,'currency','EGP');
  perform public.crm_command(a,request_id,payload);
  perform public.crm_command(a,request_id,payload);
  result:=public.crm_record(a,second_id,'read');
  if result->>'customerSince' is null or result->>'closed' is not null then raise exception 'conversion'; end if;
  if exists(select from jsonb_array_elements(result->'timeline') e where e->>'kind'='won' and e->'event' ? 'value')
    then raise exception 'related inquiry leaked amount'; end if;
  perform public.crm_command(a,gen_random_uuid(),jsonb_build_object('kind','meeting','id',second_id,'due',now()+interval '1 day'));
  request_id:=(public.crm_record(a,second_id,'read')#>>'{tasks,0,id}')::uuid;
  perform public.crm_command(a,gen_random_uuid(),jsonb_build_object('kind','task','id',second_id,'task',request_id,'state','held'));
  begin
    perform public.crm_command(a,gen_random_uuid(),jsonb_build_object('kind','task','id',second_id,'task',request_id,'state','done'));
    raise exception 'missing feedback';
  exception when check_violation then null; end;
  perform public.crm_command(a,gen_random_uuid(),jsonb_build_object('kind','task','id',second_id,'task',request_id,'state','done','feedback','{"Summary":"Met"}'::jsonb));
  perform set_config('request.jwt.claim.sub',boss::text,true);
  cfg:=public.crm_desk(a)->'config';
  cfg:=jsonb_set(cfg||'{"method":"criteria"}','{pipelines,0,criteria}','[{"field":"budget","op":"gte","value":"500"}]');
  perform public.crm_command(a,gen_random_uuid(),jsonb_build_object('kind','configure','config',cfg));
  perform set_config('request.jwt.claim.sub',peer::text,true);
  perform public.crm_command(a,gen_random_uuid(),jsonb_build_object('kind','profile','id',second_id,'values','{"budget":650}'::jsonb));
  if public.crm_record(a,second_id,'read')->>'stage' is distinct from 'qualified' then raise exception 'criteria missed'; end if;
  perform set_config('request.jwt.claim.sub',boss::text,true);
  perform public.crm_command(a,gen_random_uuid(),jsonb_build_object('kind','accept','id',second_id));
  if public.crm_desk(a)#>>'{totals,handoffs}' is distinct from '1' then raise exception 'handoff'; end if;
  reset role;
  if (select count(*) from private.crm_activity where workspace_id=a and kind='won' and author_id=peer)<>1
    or (select count(*) from private.crm_activity where workspace_id=a and lead_id=first_id and kind='qualified' and credited_to=rep)<>1
    then raise exception 'contributions'; end if;
  perform set_config('request.jwt.claim.sub','',true);
  delete from private.platform_administrators where user_id=superuser_id;
  update public.workspace_members set role='member' where workspace_id=a and user_id=boss;
  if exists(select from private.crm_admin_duties where workspace_id=a)
    or private.crm_for_member(a,boss) is not null or private.crm_for_member(a,superuser_id) is not null
    then raise exception 'administrative duties survived revocation'; end if;
end $$;
rollback;
