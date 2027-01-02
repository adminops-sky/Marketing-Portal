begin;
do $$
declare w uuid:=gen_random_uuid(); boss uuid:=gen_random_uuid(); run uuid:=gen_random_uuid(); one uuid:=gen_random_uuid(); target uuid; a jsonb; first jsonb; cmd jsonb;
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
  -- An export of the old CRM: tags, Cairo time and the day before the month. A date with its own zone stays as it is.
  a:=public.crm_intake(w,(cmd-'run')||jsonb_build_object('batch',gen_random_uuid(),'rows',jsonb_build_array(
    jsonb_build_object('ref','31','name','F','phone','+12025550131','interest','Unit','received','Dec 30, 2026 12:17 AM','tags','["VIP","vip","Chalet"]'::jsonb),
    jsonb_build_object('ref','32','name','G','phone','+12025550132','interest','Unit','received','05/06/2026','tags','["vip"]'::jsonb),
    jsonb_build_object('ref','33','name','H','phone','+12025550133','interest','Unit','received','2026-12-30T00:17:00Z'),
    jsonb_build_object('ref','34','name','I','phone','+12025550134','interest','Unit','tags',(select jsonb_agg('T'||i) from generate_series(1,21) i)),
    jsonb_build_object('ref','35','name','F','phone','+12025550131','interest','Unit','tags','["Loft"]'::jsonb))))->'rows';
  if (select string_agg(concat_ws(':',r->>'status',r->>'reason'),' ' order by n) from jsonb_array_elements(a) with ordinality x(r,n))
    is distinct from 'inserted inserted inserted invalid:Use up to 20 tags of up to 50 characters each disputed:Possible existing contact' then raise exception 'Old export %',a; end if;
  first:=public.crm_record(w,(a#>>'{0,id}')::uuid,'read');
  if lower(first->>'tags')<>'["chalet", "vip"]' or public.crm_record(w,(a#>>'{1,id}')::uuid,'read')->'tags'->>0 is distinct from first->'tags'->>1
    or public.crm_record(w,(a#>>'{2,id}')::uuid,'read')->'tags'<>'[]' then raise exception 'Tags %',first->'tags'; end if;
  if (select array_agg((public.crm_record(w,(r->>'id')::uuid,'read')->>'received_at')::timestamptz order by n) from jsonb_array_elements(a) with ordinality x(r,n) where n<4)
    is distinct from array['2026-12-29T22:17:00Z','2026-06-04T21:00:00Z','2026-12-30T00:17:00Z']::timestamptz[] then raise exception 'Dates'; end if;
  -- A lead that waits brings its tags when it is accepted, and its name is free until then.
  if public.crm_find(w,'crmLeads','{}',0)#>'{listing,tags}' ? 'Loft' then raise exception 'Tag of a waiting lead'; end if;
  perform public.crm_intake(w,jsonb_build_object('kind','match','id',a#>>'{4,review}','decision','new','lead',a#>>'{0,id}'));
  if not public.crm_find(w,'crmLeads','{}',0)#>'{listing,tags}' ? 'Loft' then raise exception 'Tag of an accepted lead'; end if;
  -- Only a historical import adds tags.
  perform public.crm_intake(w,(cmd-'run')||jsonb_build_object('historical',false,'batch',gen_random_uuid(),'rows',
    '[{"ref":"36","name":"J","phone":"+12025550136","interest":"Unit","tags":["Sender"]}]'::jsonb));
  if public.crm_find(w,'crmLeads','{}',0)#>'{listing,tags}' ? 'Sender' then raise exception 'Tag of a new inquiry'; end if;
  -- New leads from a file are read the same way, and a date in the profile is saved as a date.
  reset role;
  insert into private.crm_workflows(workspace_id,config) select w,jsonb_set(cfg,'{fields}',cfg->'fields'||'[{"id":"birthday","label":"Birthday","target":"contact","type":"date"}]')
    from private.crm_rules(w) cfg on conflict(workspace_id) do update set config=excluded.config;
  target:=(select j.lead_id from private.crm_journeys j join private.crm_people p on p.id=j.person_id where j.workspace_id=w and p.phone='+12025550131' and j.closed is null limit 1);
  set local role authenticated;
  a:=public.crm_intake(w,(cmd-'run')||jsonb_build_object('historical',false,'batch',gen_random_uuid(),'rows',
    '[{"ref":"37","name":"K","phone":"+12025550137","interest":"Unit","received":"05/06/2026","fields":{"birthday":"Dec 30, 1990"}}]'::jsonb));
  first:=public.crm_record(w,(a#>>'{rows,0,id}')::uuid,'read');
  if (first->>'received_at')::timestamptz is distinct from '2026-06-04T21:00:00Z'::timestamptz or first#>>'{fields,birthday}' is distinct from '1990-12-30'
    then raise exception 'Dates of a new lead from a file % %',a,first; end if;
  -- A repeat that joins a lead brings its tags.
  a:=public.crm_intake(w,(cmd-'run')||jsonb_build_object('batch',gen_random_uuid(),'rows','[{"ref":"38","name":"F","phone":"+12025550131","interest":"Unit","tags":["Joined"]}]'::jsonb))->'rows';
  perform public.crm_intake(w,jsonb_build_object('kind','match','id',a#>>'{0,review}','decision','link','lead',target));
  if not public.crm_record(w,target,'read')->'tags' ? 'Joined' then raise exception 'Tag of a joined repeat'; end if;
  -- When the list of tags filled up meanwhile, the row can still be decided.
  a:=public.crm_intake(w,(cmd-'run')||jsonb_build_object('batch',gen_random_uuid(),'rows','[{"ref":"39","name":"F","phone":"+12025550131","interest":"Unit","tags":["Late","vip"]}]'::jsonb))->'rows';
  reset role;
  insert into private.tags(workspace_id,name) select w,'Full '||i from generate_series(1,500) i;
  set local role authenticated;
  a:=public.crm_intake(w,jsonb_build_object('kind','match','id',a#>>'{0,review}','decision','new','lead',target));
  if public.crm_record(w,(a->>'id')::uuid,'read')->'tags'<>'["VIP"]' then raise exception 'Tags over the limit %',a; end if;
end $$;
rollback;
