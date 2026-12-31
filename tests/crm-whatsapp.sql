begin;
do $$
declare
  a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); boss uuid:=gen_random_uuid();
  rep uuid:=gen_random_uuid(); peer uuid:=gen_random_uuid(); lid uuid; other uuid;
  cmd jsonb; event jsonb; settings jsonb; result jsonb; rid uuid; first_at text; token uuid:=gen_random_uuid();
begin
  insert into auth.users(id,email,email_confirmed_at)
    select id,id::text||'@wa.test',now() from unnest(array[boss,rep,peer]) id;
  update private.account_approvals set approved_at=now() where user_id in (boss,rep,peer);
  insert into public.organizations(id,name) values(a,'CRM');
  insert into public.workspaces(id,organization_id,name) values(a,a,'A'),(b,a,'B');
  insert into public.workspace_members(workspace_id,user_id,role) values
    (a,boss,'admin'),(b,boss,'admin'),(a,rep,'member'),(a,peer,'member');
  insert into tests.crm_access(workspace_id,user_id,role_code,teams) values
    (a,rep,'sales_agent','{East}'),(a,peer,'sales_agent','{East}');
  perform set_config('request.jwt.claim.sub',boss::text,true);
  set local role authenticated;
  cmd:='{"kind":"create","name":"Test","phone":"+201000000000","interest":"One","team":"East","source":"Manual"}';
  lid:=(public.crm_command(a,gen_random_uuid(),cmd||jsonb_build_object('owner',rep))->>'id')::uuid;
  settings:='{"kind":"settings","mode":"required","numbers":[]}';
  perform public.crm_wa(a,settings);
  if public.crm_desk(a)#>>'{whatsapp,mode}' is distinct from 'required' or
    public.crm_desk(b)#>>'{whatsapp,mode}' is distinct from 'manual' then raise exception 'mode isolation'; end if;
  perform set_config('request.jwt.claim.sub',rep::text,true);
  begin
    perform public.crm_wa(a,settings);
    raise exception 'rep enabled tracking';
  exception when insufficient_privilege then null; end;
  begin
    perform public.crm_wa_event(a,'123','{}');
    raise exception 'forged event';
  exception when insufficient_privilege then null; end;
  begin
    perform public.crm_wa(a,jsonb_build_object('kind','open','id',lid,'phone','+201000000001'));
    raise exception 'wrong recipient';
  exception when insufficient_privilege then null; end;
  perform public.crm_wa(a,jsonb_build_object('kind','open','id',lid,'phone',cmd->>'phone'));
  result:=public.crm_record(a,lid,'read');
  if result->>'whatsapp_pending_at' is null or result->>'attempt' is not null then raise exception 'false launch'; end if;
  perform public.crm_command(a,gen_random_uuid(),jsonb_build_object('kind','whatsapp-dismiss','id',lid));
  if public.crm_record(a,lid,'read')->>'whatsapp_pending_at' is not null then raise exception 'dismiss'; end if;
  begin
    perform public.crm_command(a,gen_random_uuid(),jsonb_build_object('kind','whatsapp','outcome','Sent','id',lid,'note','test'));
    raise exception 'missing next step';
  exception when check_violation then null; end;
  begin
    perform public.crm_command(a,gen_random_uuid(),jsonb_build_object('kind','whatsapp','outcome','Sent','id',lid,'next','Call'));
    raise exception 'missing note';
  exception when check_violation then null; end;
  begin
    perform public.crm_command(a,gen_random_uuid(),jsonb_build_object('kind','whatsapp','outcome','Follow-up scheduled',
      'id',lid,'next','Call','note','test'));
    raise exception 'missing due time';
  exception when check_violation then null; end;
  perform public.crm_command(a,gen_random_uuid(),jsonb_build_object('kind','whatsapp','outcome','Failed','id',lid,'next','Call','note','test'));
  perform set_config('request.jwt.claim.sub',boss::text,true);
  perform public.crm_wa(a,'{"kind":"settings","mode":"manual","numbers":[]}');
  perform set_config('request.jwt.claim.sub',rep::text,true);
  perform public.crm_command(a,gen_random_uuid(),jsonb_build_object('kind','whatsapp','outcome','No response','id',lid));
  result:=public.crm_record(a,lid,'read');
  if result->>'attempt' is not null or result->>'connected' is not null then raise exception 'false contact'; end if;
  perform set_config('request.jwt.claim.sub',boss::text,true);
  settings:='{"kind":"settings","mode":"automatic","numbers":[{"id":"123","sent":true,"reply":true},{"id":"456","sent":false,"reply":true}]}';
  perform public.crm_wa(a,settings);
  perform set_config('request.jwt.claim.sub',rep::text,true);
  event:=jsonb_build_object('id','message-1','outcome','Sent','phone',cmd->>'phone','at',clock_timestamp());
  for i in 1..2 loop
    perform public.crm_command(a,token,jsonb_build_object('kind','whatsapp','outcome','Sent',
      'id',lid,'note','keep this','next','Follow-up','due',now()+interval '1 day'));
  end loop;
  first_at:=public.crm_record(a,lid,'read')->>'attempt';
  set local role service_role;
  if public.crm_wa_event(a,'456',event)->>'status' is distinct from 'unsupported' or
    public.crm_wa_event(b,'123',event)->>'status' is distinct from 'unsupported' then raise exception 'capability'; end if;
  if public.crm_wa_event(a,'123',event)->>'status' is distinct from 'confirmed' then raise exception 'confirmation'; end if;
  if public.crm_wa_event(a,'123',event)->>'status' is distinct from 'duplicate' then raise exception 'repeat'; end if;
  set local role authenticated;
  result:=public.crm_record(a,lid,'read');
  if result->>'connected' is not null or first_at is null or result->>'attempt' is distinct from first_at
    or jsonb_array_length(result->'tasks')<>1 or (select count(*) from jsonb_array_elements(result->'timeline') e
      where e#>>'{event,outcome}'='Sent')<>1 or not result->'timeline' @> '[{"event":{"verified":true,"note":"keep this"}}]'
    then raise exception 'lost report %',result; end if;
  set local role service_role;
  event:=event||jsonb_build_object('id','reply-1','outcome','Reply','at',clock_timestamp());
  if public.crm_wa_event(a,'123',event)->>'status' is distinct from 'recorded' then raise exception 'reply'; end if;
  set local role authenticated;
  if public.crm_record(a,lid,'read')->>'connected' is null then raise exception 'contact'; end if;
  perform set_config('request.jwt.claim.sub',boss::text,true);
  other:=(public.crm_command(a,gen_random_uuid(),cmd||jsonb_build_object('interest','Two','owner',peer,'person',result->>'person'))->>'id')::uuid;
  set local role service_role;
  event:=event||jsonb_build_object('id','reply-2','at',clock_timestamp());
  if public.crm_wa_event(a,'123',event)->>'status' is distinct from 'review' then raise exception 'ambiguous'; end if;
  set local role authenticated;
  result:=public.crm_wa(a,'{"kind":"data"}');
  if result#>>'{health,123,pending}' is distinct from '1' or result#>>'{health,123,last}' is null
    then raise exception 'number status'; end if;
  rid:=(result#>>'{reviews,0,id}')::uuid;
  if rid is null or public.crm_record(a,other,'read')->>'connected' is not null then raise exception 'ambiguous timing'; end if;
  -- The time for the first call starts again when the number is typed. The reply from before still fits the owner of that time.
  set local role none;
  update public.crm_lead_records set assigned_at=clock_timestamp()+interval '1 minute' where id=other;
  set local role authenticated;
  if not public.crm_wa(a,'{"kind":"data"}')#>'{reviews,0,candidates}' @> jsonb_build_array(jsonb_build_object('id',other)) then raise exception 'reply before the number'; end if;
  perform public.crm_wa(a,jsonb_build_object('kind','apply','receipt',rid,'id',other));
  if public.crm_record(a,other,'read')->>'connected' is null then raise exception 'review apply'; end if;
  perform public.crm_command(a,gen_random_uuid(),jsonb_build_object('kind','transfer','id',lid,'owner',peer,'team','East'));
  perform set_config('request.jwt.claim.sub',rep::text,true);
  begin
    perform public.crm_wa(a,jsonb_build_object('kind','open','id',lid,'phone',cmd->>'phone'));
    raise exception 'stale access';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',peer::text,true);
  perform public.crm_command(a,gen_random_uuid(),cmd||jsonb_build_object('kind','profile','id',lid,'optOut',true));
  begin
    perform public.crm_wa(a,jsonb_build_object('kind','open','id',lid,'phone',cmd->>'phone'));
    raise exception 'opt out';
  exception when insufficient_privilege then null; end;
end $$;
rollback;
