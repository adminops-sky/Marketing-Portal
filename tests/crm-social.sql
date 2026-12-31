begin;
do $$
declare
  w uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); boss uuid:=gen_random_uuid(); rep uuid:=gen_random_uuid();
  payload jsonb; item jsonb; result jsonb; lid uuid; review_id uuid; secret text; cfg jsonb;
begin
  insert into auth.users(id,email,email_confirmed_at) select id,id::text||'@crm.test',now() from unnest(array[boss,rep]) id;
  update private.account_approvals set approved_at=now() where user_id in (boss,rep);
  insert into public.organizations(id,name) values(w,'Test');
  insert into public.workspaces(id,organization_id,name) values(w,w,'One'),(other,w,'Two');
  insert into public.workspace_members(workspace_id,user_id,role) values(w,boss,'admin'),(other,boss,'admin'),(w,rep,'member');
  insert into tests.crm_access(workspace_id,user_id,role_code,teams) values(w,rep,'telesales','{East}');
  perform set_config('request.jwt.claim.sub',rep::text,true);
  set local role authenticated;
  begin
    perform public.crm_social(w,'{"kind":"data"}');
    raise exception 'Sales staff saw cross-team reviews';
  exception when insufficient_privilege then null; end;
  begin
    perform public.crm_social_receive(w,'ig_comment','123','{}');
    raise exception 'Exposed service receiver';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',boss::text,true);
  cfg:='{"kind":"configure","channel":"ig_comment","account":"123","mode":"review"}';
  perform public.crm_social(w,cfg);
  perform public.crm_social(other,cfg||'{"mode":"auto"}');
  item:='{"ref":"555","name":"Test","phone":"+12025550101","interest":"Test drive","campaign":"Spring"}';
  reset role;
  perform set_config('request.jwt.claim.sub','',true);
  set local role service_role;
  if public.crm_social_receive(w,'ig_comment','123',item)->>'status'<>'review' then raise exception 'Expected review'; end if;
  if public.crm_social_receive(other,'ig_comment','123',item)->>'status'<>'inserted' then raise exception 'Expected lead'; end if;
  perform public.crm_social_receive(other,'ig_comment','123',item);
  perform public.crm_social_receive(w,'ig_comment','123',item);
  if public.crm_social_receive(other,'ig_comment','123','{"ref":"557","sender":"890"}')->>'status' is distinct from 'inserted'
    then raise exception 'Social-only contact failed'; end if;
  perform public.crm_social_receive(other,'ig_comment','123','{"ref":"556"}');
  reset role;
  if exists(select from public.crm_leads where workspace_id=w) or (select count(*) from public.crm_leads where workspace_id=other)<>2 then raise exception 'Leak or replay'; end if;
  perform set_config('request.jwt.claim.sub',boss::text,true);
  set local role authenticated;
  if public.crm_social(w,'{"kind":"data"}')#>>'{channels,0,pending}' is distinct from '1' then raise exception 'Wrong count'; end if;
  result:=public.crm_social(w,'{"kind":"review"}');
  if jsonb_array_length(result->'events')<>1 then raise exception 'Wrong backlog'; end if;
  payload:=jsonb_build_object('kind','accept','id',result#>>'{events,0,id}');
  -- A mistyped number is refused, and the received one stays for the next try with an empty field.
  if public.crm_social(w,payload||'{"phone":"0101 mobile"}')->>'status'<>'failed' then raise exception 'Wrong number accepted'; end if;
  if public.crm_social(w,payload)->>'status'<>'inserted' then raise exception 'Review failed'; end if;
  begin
    perform public.crm_social(w,payload);
    raise exception 'Stale decision accepted';
  exception when sqlstate 'PT409' then null; end;
  result:=public.crm_social(other,'{"kind":"review"}');
  if result#>>'{events,0,input,ref}' is distinct from '556' then raise exception 'Missing phone should be held'; end if;
  perform public.crm_social(other,jsonb_build_object('kind','dismiss','id',result#>>'{events,0,id}'));
  perform public.crm_social(w,cfg||'{"mode":"off"}');
  reset role;
  if public.crm_social_receive(w,'ig_comment','123',item||'{"ref":"999"}')->>'status'<>'off' then raise exception 'Disabled channel'; end if;
  if private.crm_ingest_row(w,'Instagram','123',true,item)->>'status'<>'skipped' then raise exception 'Historical overlap'; end if;
end $$;
rollback;
