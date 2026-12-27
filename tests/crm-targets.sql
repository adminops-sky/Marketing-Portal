begin;
do $$
declare w uuid:=gen_random_uuid(); boss uuid:=gen_random_uuid(); sara uuid:=gen_random_uuid(); omar uuid:=gen_random_uuid();
  analyst uuid:=gen_random_uuid(); lead uuid; other uuid; r jsonb; m text:=to_char(now() at time zone 'Africa/Cairo','YYYY-MM');
begin
  insert into auth.users(id,email,email_confirmed_at) select id,id||'@targets.test',now() from unnest(array[boss,sara,omar,analyst]) id;
  update private.account_approvals set approved_at=now() where user_id in (boss,sara,omar,analyst);
  insert into public.organizations(id,name) values(w,'CRM');
  insert into public.workspaces(id,organization_id,name) values(w,w,'One');
  insert into public.workspace_members(workspace_id,user_id,role,display_name) values
    (w,boss,'admin','Manager'),(w,sara,'member','Sara'),(w,omar,'member','Omar'),(w,analyst,'member','Analyst');
  insert into tests.crm_access(workspace_id,user_id,role_code,teams) values
    (w,sara,'sales_agent','{East}'),(w,omar,'sales_agent','{West}'),(w,analyst,'marketing','{}');
  perform set_config('request.jwt.claim.sub',boss::text,true);
  set local role authenticated;
  lead:=(public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','create','name','Hidden','phone','+201000000001',
    'interest','Villa','owner',sara,'team','East','source','Meta','campaign','Spring'))->>'id')::uuid;
  other:=(public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','create','name','Second','phone','+201000000002',
    'interest','Villa','owner',omar,'team','West','source','Website'))->>'id')::uuid;
  perform public.crm_targets(w,jsonb_build_object('kind','save','month',m,'measure','won','owner',sara,'amount',2));
  perform public.crm_targets(w,jsonb_build_object('kind','save','month',m,'measure','won','owner',sara,'amount',4));
  perform public.crm_targets(w,jsonb_build_object('kind','save','month',m,'measure','revenue','team','East','amount',1000,'currency','EGP'));
  perform public.crm_targets(w,jsonb_build_object('kind','save','month',m,'measure','qualified','owner',omar,'amount',1));
  perform set_config('request.jwt.claim.sub',sara::text,true);
  perform public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','qualify','id',lead));
  perform public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','deal','name','Deal','stage','won','id',lead,'value',250,'currency','EGP'));
  r:=public.crm_targets(w,'{"kind":"data"}');
  -- An agent sees personal and own-group targets, and cannot change them.
  if jsonb_path_query_array(r,'$.rows[*].measure') ? 'qualified' or not r @> '{"canManage":false,"rows":[{"measure":"won","amount":4,"actual":1,"mine":true}]}'
    then raise exception 'Agent targets %',r; end if;
  begin perform public.crm_targets(w,jsonb_build_object('kind','save','month',m,'measure','won','owner',sara,'amount',1)); raise exception 'Agent changed a target';
    exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',boss::text,true);
  r:=public.crm_targets(w,'{"kind":"data"}');
  if jsonb_array_length(r->'rows')<>3 or not r @> '{"rows":[{"team":"East","measure":"revenue","amount":1000,"actual":250},{"measure":"qualified","actual":0}]}'
    then raise exception 'Manager targets %',r; end if;
  if jsonb_array_length(public.crm_targets(w,'{"kind":"data","month":"2020-01"}')->'rows')<>0 then raise exception 'Month'; end if;
  begin perform public.crm_targets(w,jsonb_build_object('kind','save','month',m,'measure','won','team','Nowhere','amount',1)); raise exception 'Unknown group';
    exception when insufficient_privilege then null; end;
  begin perform public.crm_targets(w,jsonb_build_object('kind','save','month',m,'measure','won','team','East','amount',0)); raise exception 'Zero target';
    exception when check_violation then null; end;

  r:=public.crm_report(w,'{"period":"month","by":"campaign"}',true);
  if not r @> '{"totals":{"inquiries":2,"qualified":1,"won":1},"before":{"inquiries":0},"revenue":[{"currency":"EGP","amount":250}],
    "rows":[{"label":"Spring","inquiries":1,"won":1,"revenue":[{"amount":250}]},{"label":"No campaign","inquiries":1,"won":0}]}'
    or (select sum((x->>'inquiries')::int) from jsonb_array_elements(r->'trend') x)<>2 then raise exception 'Report %',r; end if;
  if (r->'totals') is distinct from (public.crm_reports(w,m)->'totals') then raise exception 'Reports disagree'; end if;
  r:=public.crm_report(w,'{}',false);
  if r->>'unit'<>'day' or not r#>'{work,rows}' @> '[{"label":"Sara","won":1,"open":0},{"label":"Omar","open":1}]' then raise exception 'People %',r->'work'; end if;
  if (select jsonb_agg(x-array['id','calls','answered'] order by x->>'label') from jsonb_array_elements(r#>'{work,rows}') x) is distinct from
    (select jsonb_agg(x order by x->>'label') from jsonb_array_elements(public.crm_reports(w)->'agents') x) then raise exception 'People disagree % %',r->'work',public.crm_reports(w)->'agents'; end if;
  r:=public.crm_report(w,'{"source":"website","team":"West","by":"stage"}',false);
  if not r @> '{"totals":{"inquiries":1,"won":0}}' then raise exception 'Report filter %',r; end if;
  if jsonb_array_length(public.crm_report(w,'{"period":"2020-01-01..2020-01-31"}',false)->'trend')<>31 then raise exception 'Empty period'; end if;
  begin perform public.crm_report(w,'{"by":"phone"}',false); raise exception 'Unknown breakdown';
    exception when check_violation then null; end;
  perform set_config('request.jwt.claim.sub',analyst::text,true);
  r:=public.crm_report(w,'{"by":"campaign"}',false);
  if r::text ~ 'EGP|250|Hidden|20100000000|@targets' or not r @> '{"totals":{"won":1},"money":false}' then raise exception 'Masked report %',r; end if;
  begin perform public.crm_report(w,'{}',true); raise exception 'Export without permission'; exception when insufficient_privilege then null; end;
  -- Marketing reads the targets of teams without money. East only has a money target.
  if public.crm_targets(w,'{"kind":"data"}')->'rows'<>'[]' then raise exception 'Targets without lead access'; end if;
  perform set_config('request.jwt.claim.sub',omar::text,true);
  if public.crm_report(w,'{}',false)#>>'{totals,inquiries}'<>'1' then raise exception 'Own report'; end if;

  -- A returning contact can be linked and handed to another agent in one step.
  perform set_config('request.jwt.claim.sub',boss::text,true);
  perform public.crm_intake(w,jsonb_build_object('kind','import','source','Form','account','Main','historical',false,'batch',gen_random_uuid(),
    'rows','[{"ref":"r1","name":"Second","phone":"+201000000002"}]'::jsonb));
  r:=public.crm_intake(w,'{"kind":"data","page":"crmDuplicates"}');
  if not r->'staff' @> jsonb_build_array(jsonb_build_object('id',sara)) then raise exception 'Agents to choose from %',r->'staff'; end if;
  r:=r#>'{disputes,0}';
  begin
    perform public.crm_intake(w,jsonb_build_object('kind','match','id',r->>'id','decision','link','lead',other,'owner',analyst,'team','East'));
    raise exception 'Assigned to an ineligible person'; exception when insufficient_privilege then null; end;
  perform public.crm_intake(w,jsonb_build_object('kind','match','id',r->>'id','decision','link','lead',other,'owner',sara,'team','East'));
  if not public.crm_record(w,other,'read') @> jsonb_build_object('owner_id',sara,'team','East') then raise exception 'Re-assign'; end if;

  -- Without this setting, calls after the fifth on one connection switch to a much slower shared plan.
  if exists(select from pg_proc where oid in ('private.crm_find(uuid,text,jsonb,int)'::regprocedure,
    'private.crm_report(uuid,jsonb,boolean)'::regprocedure,'private.crm_targets(uuid,jsonb)'::regprocedure)
    and not coalesce('plan_cache_mode=force_custom_plan'=any(proconfig),false)) then raise exception 'Cached plans allowed'; end if;
end $$;
rollback;
