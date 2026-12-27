begin;
do $$
declare
  w uuid:=gen_random_uuid(); old_w uuid:=gen_random_uuid(); boss uuid:=gen_random_uuid(); rep uuid:=gen_random_uuid();
  lead uuid; other uuid; cfg jsonb; r jsonb; stamp text;
begin
  insert into auth.users(id,email,email_confirmed_at) select id,id::text||'@stages.test',now() from unnest(array[boss,rep]) id;
  update private.account_approvals set approved_at=now() where user_id in (boss,rep);
  insert into public.organizations(id,name) values(w,'Stages');
  insert into public.workspaces(id,organization_id,name) values(w,w,'Stages');
  insert into public.workspace_members(workspace_id,user_id,role) values(w,boss,'admin'),(w,rep,'member');
  insert into tests.crm_access(workspace_id,user_id,role_code,teams) values(w,rep,'sales_agent','{East}');
  perform set_config('request.jwt.claim.sub',rep::text,true);
  set local role authenticated;
  cfg:=public.crm_desk(w)->'config';
  if jsonb_array_length(cfg#>'{pipelines,0,stages}')<>21 or cfg#>>'{pipelines,0,stages,0,name}'<>'Fresh Lead' then
    raise exception 'Default stages %',cfg; end if;
  lead:=(public.crm_command(w,gen_random_uuid(),'{"kind":"create","name":"Stage","phone":"+201000000001","interest":"One","team":"East"}')->>'id')::uuid;

  perform public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','call','id',lead,'outcome','No answer','due',now()+interval '1 day','stage','no-answer'));
  r:=public.crm_record(w,lead,'read');
  if r->>'stage'<>'no-answer' or r->>'attempt' is null then raise exception 'Call did not move the lead %',r; end if;
  -- Straight to a later qualified stage: qualifies once and keeps the chosen stage.
  perform public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','move','id',lead,'stage','meeting'));
  r:=public.crm_record(w,lead,'read'); stamp:=r->>'qualified_at';
  if r->>'stage'<>'meeting' or stamp is null then raise exception 'Not qualified %',r; end if;
  perform public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','move','id',lead,'stage','working'));
  perform public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','move','id',lead,'stage','reservation'));
  r:=public.crm_record(w,lead,'read');
  if r->>'stage'<>'reservation' or r->>'qualified_at'<>stamp then raise exception 'Backward move %',r; end if;
  perform public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','move','id',lead,'stage','low-budget'));
  r:=public.crm_record(w,lead,'read');
  if r->>'closed'<>'lost' or r->>'lost_reason'<>'Low Budget' then raise exception 'Not closed %',r; end if;
  begin
    perform public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','call','id',lead,'outcome','Connected','stage','working'));
    raise exception 'Called a closed lead';
  exception when check_violation then null; end;
  perform public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','move','id',lead,'stage','re-call'));
  r:=public.crm_record(w,lead,'read');
  if r->>'closed' is not null or r->>'lost_reason' is not null then raise exception 'Not reopened %',r; end if;
  begin
    perform public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','move','id',lead,'stage','won'));
    raise exception 'Deal closed without a value';
  exception when check_violation then null; end;
  perform public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','deal','name','Deal','stage','won','id',lead,'value',5,'currency','EGP'));
  if public.crm_record(w,lead,'read')->>'stage'<>'won' then raise exception 'Done deal'; end if;
  begin
    perform public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','move','id',lead,'stage','new'));
    raise exception 'Reopened a won deal';
  exception when check_violation then null; end;

  other:=(public.crm_command(w,gen_random_uuid(),'{"kind":"create","name":"Fast","phone":"+201000000009","interest":"Fast","team":"East"}')->>'id')::uuid;
  perform public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','deal','name','Deal','stage','won','id',other,'value',5,'currency','EGP'));
  if public.crm_record(w,other,'read')->>'qualified_at' is null then raise exception 'Won without a qualification'; end if;
  if public.crm_find(w,'crmLeads','{"stage":"phase:qualified"}',0)#>>'{listing,total}'<>'2'
    or public.crm_find(w,'crmLeads','{"stage":"phase:qualified"}',0)#>>'{listing,views,all}'<>'2'
    or public.crm_find(w,'crmLeads','{"stage":"phase:new"}',0)#>>'{listing,total}'<>'0'
    or public.crm_find(w,'crmLeads','{"stage":"won","sort":"assigned_oldest"}',0)#>>'{listing,total}'<>'2' then raise exception 'Phase filter'; end if;

  -- Manager approval still guards every qualified stage.
  perform set_config('request.jwt.claim.sub',boss::text,true);
  cfg:=public.crm_desk(w)->'config';
  perform public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','configure','config',cfg||'{"method":"review"}'));
  perform set_config('request.jwt.claim.sub',rep::text,true);
  other:=(public.crm_command(w,gen_random_uuid(),'{"kind":"create","name":"Two","phone":"+201000000002","interest":"Two","team":"East"}')->>'id')::uuid;
  perform public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','move','id',other,'stage','reservation'));
  r:=public.crm_record(w,other,'read');
  if r->>'review'<>'pending' or r->>'stage'<>'new' or r->>'qualified_at' is not null then raise exception 'Review skipped %',r; end if;
  perform set_config('request.jwt.claim.sub',boss::text,true);
  perform public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','approve','id',other));
  if public.crm_record(w,other,'read')->>'stage'<>'qualified' then raise exception 'Approval stage'; end if;

  cfg:=public.crm_desk(w)->'config';
  begin
    perform public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','configure','config',
      jsonb_set(cfg,'{pipelines,0,stages,5,phase}','"unqualified"')));
    raise exception 'Moved the qualified stage to another phase';
  exception when check_violation then null; end;

  -- A stage in imported history closes or qualifies the lead by its phase.
  r:=public.crm_intake(w,jsonb_build_object('kind','import','source','Old CRM','account','A','historical',true,'batch',gen_random_uuid(),'rows',jsonb_build_array(
    '{"ref":"1","name":"A","phone":"+201000000011","interest":"X","stage":"trash","received":"2025-01-01T00:00:00Z"}'::jsonb,
    '{"ref":"2","name":"B","phone":"+201000000012","interest":"X","stage":"meeting","received":"2025-01-01T00:00:00Z"}'::jsonb,
    '{"ref":"3","name":"C","phone":"+201000000013","interest":"X","stage":"won","received":"2025-01-01T00:00:00Z"}'::jsonb)));
  reset role;
  if (select array_agg(concat_ws('/',stage,closed,qualified_at is not null) order by stage) from private.crm_journeys
    where workspace_id=w and historical) is distinct from array['meeting/t','trash/lost/f','won/won/t'] then
    raise exception 'Imported stages % %',r,(select jsonb_agg(to_jsonb(j)) from private.crm_journeys j where workspace_id=w and historical); end if;
  if (select count(*) from private.crm_activity where workspace_id=w and lead_id=lead and kind='qualified')<>1
    or (select count(*) from private.crm_activity where workspace_id=w and lead_id=lead and kind='lost')<>1 then
    raise exception 'Milestones recorded twice'; end if;
end $$;
rollback;
