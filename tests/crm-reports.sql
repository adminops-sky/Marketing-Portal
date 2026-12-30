begin;
do $$
declare
  w uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); boss uuid:=gen_random_uuid();
  sara uuid:=gen_random_uuid(); ahmed uuid:=gen_random_uuid(); marketing uuid:=gen_random_uuid();
  role_id uuid:=gen_random_uuid(); lead uuid; token uuid:=gen_random_uuid(); report jsonb; win jsonb; shut boolean;
begin
  if private.crm_response_minutes('2026-03-05 14:55+00','2026-03-08 07:30+00',private.crm_routing_config(w))
      is distinct from 35 then raise exception 'Working hours and weekend'; end if;
  insert into auth.users(id,email,email_confirmed_at)
    select id,id::text||'@reports.test',now() from unnest(array[boss,sara,ahmed,marketing]) id;
  update private.account_approvals set approved_at=now() where user_id in (boss,sara,ahmed,marketing);
  insert into public.organizations(id,name) values(w,'CRM');
  insert into public.workspaces(id,organization_id,name) values(w,w,'One'),(other,w,'Two');
  insert into public.workspace_members(workspace_id,user_id,role,display_name) values
    (w,boss,'admin','Manager'),(w,sara,'member','Sara'),(w,ahmed,'member','Ahmed'),(w,marketing,'member','Analyst');
  insert into private.crm_roles(workspace_id,id,name,scope,permissions)
    values(w,role_id,'Agent reports','assigned','{reports,edit,contacts}');
  insert into tests.crm_access(workspace_id,user_id,role_code,teams,custom_role_id) values
    (w,sara,'custom','{East}',role_id),(w,ahmed,'sales_agent','{East}',null),(w,marketing,'marketing','{}',null);
  perform set_config('request.jwt.claim.sub',boss::text,true);
  set local role authenticated;
  if public.crm_reports(w)#>>'{totals,inquiries}' is distinct from '0' then raise exception 'empty'; end if;
  lead:=(public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','create','name','Hidden',
    'phone','+201000000000','interest','One','owner',sara,'team','East','source','Meta','campaign','April')) ->>'id')::uuid;
  if (public.crm_reports(w)->'totals') is distinct from ((public.crm_desk(w)->'totals')-'revenue')
    then raise exception 'unqualified mismatch % %',public.crm_reports(w)->'totals',public.crm_desk(w)->'totals'; end if;
  if not public.crm_export_leads(w,array[lead,gen_random_uuid()]) @> '[{"name":"Hidden","interest":"One"}]' then
    raise exception 'Scoped export'; end if;
  perform public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','call','id',lead,
    'outcome','Meeting scheduled','due','2026-03-14T11:00:00.000Z'));
  if (public.crm_record(w,lead,'read')#>>'{tasks,0,ends}')::timestamptz is distinct from '2026-03-14 12:00Z'::timestamptz
    then raise exception 'Prior call scheduler'; end if;
  perform set_config('request.jwt.claim.sub',sara::text,true);
  begin perform public.crm_export_leads(w,array[lead]); raise exception 'Agent exported without permission';
    exception when insufficient_privilege then null; end;
  perform public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','qualify','id',lead));
  perform set_config('request.jwt.claim.sub',boss::text,true);
  perform public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','accept','id',lead));
  perform public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','transfer','id',lead,'team','East','owner',ahmed));
  perform set_config('request.jwt.claim.sub',ahmed::text,true);
  win:=jsonb_build_object('kind','deal','name','Deal','stage','won','id',lead,'value',100000,'currency','EGP');
  perform public.crm_command(w,token,win);
  perform public.crm_command(w,token,win);
  perform set_config('request.jwt.claim.sub',boss::text,true);
  perform public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','transfer','id',lead,'team','East','owner',boss));
  reset role;
  update public.crm_leads set received_at='2026-03-02' where workspace_id=w;
  update private.crm_activity set occurred_at=case when kind='won' then '2026-03-31 22:30+00'::timestamptz
    else '2026-03-05'::timestamptz end where workspace_id=w;
  update private.crm_journeys set qualified_at='2026-03-05',handoff_at='2026-03-05' where workspace_id=w;
  update private.crm_deals set closed_at='2026-03-31 22:30Z' where workspace_id=w;
  insert into private.crm_tasks(workspace_id,lead_id,kind,due,state)
    select w,lead,'meeting','2026-03-04',s from unnest(array['held','cancelled','no-show']) s;
  set local role authenticated;
  report:=public.crm_reports(w,'2026-03');
  if not report @> '{"totals":{"inquiries":1,"qualified":1,"handoffs":1,"won":0},
      "agents":[{"label":"Sara","qualified":1,"won":0}],"meetings":{"held":1,"missing":1,"cancelled":1,"noShow":1}}'
    then raise exception 'March %',report; end if;
  report:=public.crm_reports(w,'2026-04',true);
  if not report @> '{"totals":{"inquiries":0,"qualified":0,"handoffs":0,"won":1},
      "agents":[{"label":"Ahmed","qualified":0,"won":1}],
      "campaigns":[{"label":"April","won":1,"revenue":[{"amount":"100000","currency":"EGP"}]}]}'
    then raise exception 'April %',report; end if;
  if (public.crm_reports(w)->'totals') is distinct from ((public.crm_desk(w)->'totals')-'revenue')
    then raise exception 'desk reconciliation'; end if;
  perform set_config('request.jwt.claim.sub',sara::text,true);
  report:=public.crm_reports(w,'2026-03');
  if public.crm_record(w,lead,'read') is not null or not report @> '{"agents":[{"qualified":1}],"campaigns":[],"pipelines":[]}'
    or report::text like '%Hidden%' or report::text like '%'||lead::text||'%' then raise exception 'former owner %',report; end if;
  perform set_config('request.jwt.claim.sub',marketing::text,true);
  report:=public.crm_reports(w);
  if report::text ~ 'revenue|100000|Hidden|201000000000|@reports|Sara|Ahmed' or report->'agents'<>'[]' then raise exception 'masked fields %',report; end if;
  begin perform public.crm_reports(w,'',true); raise exception 'export without permission';
    exception when insufficient_privilege then null; end;
  begin perform public.crm_reports(other); raise exception 'wrong workspace';
    exception when insufficient_privilege then null; end;
  -- Sales read the numbers of their own leads, and here they own none. A role without reports is refused.
  perform set_config('request.jwt.claim.sub',ahmed::text,true);
  if public.crm_reports(w)#>>'{totals,inquiries}'<>'0' then raise exception 'own report'; end if;
  reset role;
  -- Somebody who sees only totals sees nothing when the CRM reports are closed.
  perform set_config('request.jwt.claim.sub',boss::text,true);
  if exists(select from jsonb_array_elements(public.crm_settings(w)->'members') m where (m->>'closed')::boolean) then raise exception 'Nothing is closed yet'; end if;
  insert into private.workspace_feature_overrides(workspace_id,user_id,settings) values(w,marketing,'{"crm_reports":false}');
  perform set_config('request.jwt.claim.sub',boss::text,true);
  if (select string_agg(m->>'id',',') from jsonb_array_elements(public.crm_settings(w)->'members') m where (m->>'closed')::boolean) is distinct from marketing::text
    then raise exception 'Closed totals %',public.crm_settings(w)->'members'; end if;
  delete from private.workspace_feature_overrides where workspace_id=w;
  perform set_config('request.jwt.claim.sub',ahmed::text,true);
  update public.crm_workspace_access set role_code='crm_admin' where workspace_id=w and user_id=ahmed;
  -- A CRM Admin only deletes and restores leads, which needs the leads.
  for shut in select * from (values(false),(true)) x(v) loop
    if shut then insert into private.workspace_feature_overrides(workspace_id,user_id,settings) values(w,ahmed,'{"crm_leads":false}'); end if;
    perform set_config('request.jwt.claim.sub',boss::text,true);
    if (select (m->>'closed')::boolean from jsonb_array_elements(public.crm_settings(w)->'members') m where m->>'id'=ahmed::text) is distinct from shut
      then raise exception 'A CRM Admin, leads closed: %',shut; end if;
  end loop;
  delete from private.workspace_feature_overrides where workspace_id=w;
  perform set_config('request.jwt.claim.sub',ahmed::text,true);
  set local role authenticated;
  begin perform public.crm_reports(w); raise exception 'no reports';
    exception when insufficient_privilege then null; end;
  reset role;
  update public.crm_workspace_access set role_code='sales_agent' where workspace_id=w and user_id=ahmed;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',boss::text,true);
  lead:=(public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','create','name','Second',
    'phone','+201000000001','interest','Two','owner',ahmed,'team','East','source','Meta','campaign','April')) ->>'id')::uuid;
  perform set_config('request.jwt.claim.sub',ahmed::text,true);
  perform public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','call','id',lead,'outcome','Connected'));
  perform public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','qualify','id',lead));
  perform public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','deal','name','Deal','stage','won','id',lead,'value',0,'currency','USD'));
  perform set_config('request.jwt.claim.sub',boss::text,true);
  report:=public.crm_reports(w);
  if not report @> '{"campaigns":[{"label":"April","won":2,"revenue":[{"currency":"USD","amount":"0"},
      {"currency":"EGP","amount":"100000"}]}]}'
    or not exists(select from jsonb_array_elements(report->'agents') x where x->>'label'='Ahmed'
      and x->>'attempt' is not null and x->>'contact' is not null)
    then raise exception 'Mixed currencies or response %',report; end if;
end $$;
rollback;
