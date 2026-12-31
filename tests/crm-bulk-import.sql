begin;
do $$
declare w uuid:=gen_random_uuid(); boss uuid:=gen_random_uuid(); run uuid:=gen_random_uuid(); one uuid:=gen_random_uuid(); a jsonb; first jsonb; cmd jsonb;
begin
  insert into auth.users(id,email,email_confirmed_at) values(boss,boss||'@fixture.test',now());
  update private.account_approvals set approved_at=now() where user_id=boss;
  insert into public.organizations(id,name) values(w,'Fixture');
  insert into public.workspaces(id,organization_id,name) values(w,w,'A');
  insert into public.workspace_members(workspace_id,user_id,role) values(w,boss,'admin');
  perform set_config('request.jwt.claim.sub',boss::text,true);
  set local role authenticated;
  cmd:=jsonb_build_object('kind','import','source','Old CRM','account','Main','historical',true,'run',run,'batch',one,'rows',
    '[{"ref":"1","name":"A","phone":"+12025550101","interest":"Unit"},{"ref":"2","name":"B","phone":"bad","interest":"Unit"}]'::jsonb);
  first:=public.crm_intake(w,cmd);
  -- A batch that is retried after a lost response is not imported twice.
  if public.crm_intake(w,cmd)<>first then raise exception 'Batch repeated'; end if;
  perform public.crm_intake(w,cmd||jsonb_build_object('batch',gen_random_uuid(),'rows',
    '[{"ref":"3","name":"C","phone":"+12025550103","interest":"Unit"},{"ref":"1","name":"A","phone":"+12025550101","interest":"Unit"},{"ref":"4","name":"A","phone":"+12025550101","interest":"Unit"}]'::jsonb));
  perform public.crm_intake(w,(cmd-'run')||jsonb_build_object('batch',gen_random_uuid(),'rows','[{"ref":"9","name":"Z","phone":"+12025550109","interest":"Unit"}]'::jsonb));
  a:=public.crm_intake(w,'{"kind":"data","page":"crmBatches"}')->'batches';
  if jsonb_array_length(a)<>2 or a#>'{1,counts}' is distinct from '{"inserted":2,"invalid":1,"skipped":1,"disputed":1}'
    or jsonb_array_length(a#>'{1,rows}')<>2 or a#>>'{0,rows,0,status}'<>'inserted' then raise exception 'History %',a; end if;
  if jsonb_array_length(public.crm_intake(w,'{"kind":"data","page":"crmImports"}')->'batches')<>1 then raise exception 'Latest import'; end if;
  -- A follow-up of a large file waits in Import history until somebody activates it, also behind many invalid rows.
  run:=gen_random_uuid();
  for n in 1..3 loop
    perform public.crm_intake(w,cmd||jsonb_build_object('run',run,'batch',gen_random_uuid(),'rows',
      (select jsonb_agg(jsonb_build_object('ref',n||'-'||i,'name','Bad','phone','bad','interest','Unit')) from generate_series(1,100) i)));
  end loop;
  a:=public.crm_intake(w,cmd||jsonb_build_object('run',run,'batch',gen_random_uuid(),'rows',jsonb_build_array(
    jsonb_build_object('ref','21','name','D','phone','+12025550121','interest','Unit','followup',now()+interval '2 days'),
    jsonb_build_object('ref','22','name','E','phone','+12025550122','interest','Unit','followup',now()+interval '2 days'))));
  -- The one of a deleted lead does not wait.
  perform public.crm_recycle(w,jsonb_build_object('kind','delete','id',a#>>'{rows,1,id}'));
  a:=public.crm_intake(w,'{"kind":"data","page":"crmBatches"}')#>'{batches,0,rows}';
  if jsonb_array_length(a)<>200 or a#>>'{199,id}' is null or a#>>'{199,input,followup}' is null then raise exception 'Waiting follow-up %',a->199; end if;
  perform public.crm_intake(w,jsonb_build_object('kind','activate','id',a#>>'{199,id}'));
  a:=public.crm_intake(w,'{"kind":"data","page":"crmBatches"}')#>'{batches,0,rows}';
  if jsonb_array_length(a)<>200 or jsonb_path_exists(a,'$[*].input.followup') then raise exception 'An active reminder still waits'; end if;
end $$;
rollback;
