begin;
do $$
declare w uuid:=gen_random_uuid(); boss uuid:=gen_random_uuid(); legacy jsonb; social jsonb; result jsonb;
begin
  insert into auth.users(id,email,email_confirmed_at) values(boss,'imports@example.test',now());
  update private.account_approvals set approved_at=now() where user_id=boss;
  insert into public.organizations(id,name) values(w,'Example');
  insert into public.workspaces(id,organization_id,name) values(w,w,'Example');
  insert into public.workspace_members(workspace_id,user_id,role) values(w,boss,'admin');
  perform set_config('request.jwt.claim.sub',boss::text,true);
  set local role authenticated;
  select jsonb_agg(jsonb_build_object('ref','CRM'||i,'name','Example '||i,'phone','000000'||i,'interest','Sales',
    'platform','Facebook','platformAccount','Ads','submission','ID'||i,'campaign','Original')) into legacy
    from generate_series(1,100) i;
  select jsonb_agg(jsonb_build_object('ref','ID'||i,'name','Example '||i,'phone','000000'||i,'interest','Sales')) into social
    from generate_series(93,112) i;
  for attempt in 1..2 loop
    perform public.crm_intake(w,jsonb_build_object('kind','import','source','Previous CRM','account','Store','historical',true,
      'batch',gen_random_uuid(),'rows',legacy));
    result:=public.crm_intake(w,jsonb_build_object('kind','import','source','Facebook','account','Ads','historical',true,
      'batch',gen_random_uuid(),'rows',social));
    if (select count(*) from jsonb_array_elements(result->'rows') e where e->>'status'='skipped')<>
      (case when attempt=1 then 8 else 20 end) then raise exception 'Source reconciliation %',result; end if;
  end loop;
  perform public.crm_social(w,'{"kind":"configure","channel":"fb_form","account":"Ads","mode":"auto"}');
  reset role;
  set local role service_role;
  result:=public.crm_social_receive(w,'fb_form','Ads','{"ref":"ID93","name":"Example 93","phone":"+12025550200","interest":"Sales","campaign":"Replay"}');
  if result->>'status' is distinct from 'skipped' then raise exception 'Live replay %',result; end if;
  reset role;
  set local role authenticated;
  if not public.crm_reports(w) @> '{"campaigns":[{"label":"Original","inquiries":100}]}'
    then raise exception 'Replay changed campaign attribution'; end if;
  if (select count(*) from public.crm_leads where workspace_id=w)<>112
    or public.crm_intake(w,'{"kind":"data","page":"summary"}')->'alerts'<>'[]'::jsonb
    then raise exception 'Overlapping sources duplicated records or sent alerts'; end if;
end $$;
rollback;
