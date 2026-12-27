begin;
do $$
declare
  w uuid:=gen_random_uuid(); boss uuid:=gen_random_uuid(); ann uuid:=gen_random_uuid();
  viewer uuid:=gen_random_uuid(); outsider uuid:=gen_random_uuid();
  one uuid:=gen_random_uuid(); two uuid:=gen_random_uuid(); three uuid:=gen_random_uuid(); watcher uuid:=gen_random_uuid(); ids uuid[]:=array[one,two,three];
  zone_day date:=(now() at time zone 'Africa/Cairo')::date; noon timestamptz; r jsonb; wanted text; bad text; made uuid;
begin
  noon:=(zone_day+time '12:00') at time zone 'Africa/Cairo';
  insert into auth.users(id,email,email_confirmed_at) select id,id::text||'@filters.test',now() from unnest(array[boss,ann,viewer,outsider]) id;
  update private.account_approvals set approved_at=now() where user_id in (boss,ann,viewer,outsider);
  insert into public.organizations(id,name) values(w,'Filters');
  insert into public.workspaces(id,organization_id,name) values(w,w,'Filters');
  insert into public.workspace_members(workspace_id,user_id,role) values(w,boss,'admin'),(w,ann,'member'),(w,viewer,'member');
  insert into private.crm_roles(workspace_id,id,name,scope,permissions) values(w,watcher,'Watcher','team','{contacts,history}');
  insert into tests.crm_access(workspace_id,user_id,role_code,teams,custom_role_id) values(w,ann,'sales_agent','{East}',null),(w,viewer,'custom','{East}',watcher);
  insert into public.crm_leads(workspace_id,id,team,owner_id,source,interest,received_at)
    select w,id,'East',ann,'Meta',case n when 1 then 'Family villa' when 2 then ' family VILLA ' else 'Studio' end,now()-interval '90 days'
    from unnest(ids) with ordinality x(id,n);
  insert into private.crm_people(workspace_id,id,name,phone) select w,id,'Person '||n,'+2010000000'||n from unnest(ids) with ordinality x(id,n);
  insert into private.crm_details(workspace_id,lead_id,customer_id) select w,id,id from unnest(ids) id;
  insert into private.crm_journeys(workspace_id,lead_id,person_id,pipeline,stage,assigned_at,attempt,connected) values
    (w,one,one,'sales','working',now(),now(),now()),
    (w,two,two,'sales','no-answer',now(),now(),null),
    (w,three,three,'sales','new',now(),null,null);
  insert into private.crm_deals(workspace_id,lead_id,name,amount,currency) values(w,one,'Villa',500,'EGP');
  insert into private.crm_activity(workspace_id,lead_id,author_id,kind,occurred_at,event) values
    (w,one,boss,'create',now()-interval '90 days','{"campaign":"Spring Launch"}'),
    (w,one,ann,'move',now(),'{"stage":"Follow Up","from":"Cold Call"}'),
    (w,one,ann,'whatsapp',now(),'{"outcome":"Sent"}'),
    (w,one,ann,'meeting done',noon-interval '3 days','{}'),
    (w,two,ann,'import',now()-interval '90 days','{}'),
    (w,two,ann,'whatsapp',now()-interval '40 days','{"outcome":"Failed"}'),
    (w,two,boss,'transfer',now()-interval '40 days',jsonb_build_object('previous',boss,'owner',ann)),
    (w,three,w,'intake',now(),'{"campaign":"Autumn"}');
  insert into private.crm_tasks(workspace_id,lead_id,kind,due,state) values
    (w,one,'meeting',noon-interval '3 days','done'),(w,one,'followup',noon+interval '1 day','scheduled'),
    (w,two,'meeting',noon-interval '5 days','cancelled'),(w,two,'followup',noon-interval '2 days','scheduled'),
    (w,three,'meeting',noon+interval '6 days','scheduled');

  insert into private.crm_routes(workspace_id,lead_id,attribution) values(w,two,'{"campaign":"Channel promo"}');
  perform set_config('request.jwt.claim.sub',boss::text,true);
  set local role authenticated;
  -- Each line is a filter and the leads it must return, in order one, two, three.
  for r,wanted in select x.f,x.leads from (values
    ('{"interest":"Family Villa"}'::jsonb,'12'),('{"campaign":"spring"}','1'),('{"campaign":"channel promo"}','2'),
    (jsonb_build_object('creator',boss),'1'),(jsonb_build_object('creator',ann),'2'),(jsonb_build_object('previous',boss),'2'),
    ('{"from":"cold-call"}','1'),('{"from":"trash"}',''),
    -- Creation is not an action, so lead three has none.
    ('{"last":"last7"}','1'),('{"last":"..2000-01-01"}',''),('{"feedback":"last7"}','1'),('{"feedback":"today"}',''),
    ('{"due":"late"}','2'),('{"due":"today"}',''),('{"due":"tomorrow"}','1'),('{"due":"upcoming"}','3'),('{"due":"completed"}','1'),
    ('{"has":"meeting"}','123'),('{"has":"no_meeting"}',''),('{"has":"meeting_scheduled"}','3'),('{"has":"meeting_done"}','1'),
    ('{"has":"meeting_canceled"}','2'),('{"has":"late"}','2'),('{"has":"deals"}','1'),('{"has":"no_deals"}','23'),
    ('{"has":"whatsapp"}','1'),('{"has":"no_whatsapp"}','23'),('{"has":"unanswered"}','2'),
    ('{"has":"no_deals,meeting_scheduled"}','3'),('{"has":"deals,no_deals"}',''),
    ('{"has":"no_deals","due":"late","interest":"family villa"}','2')) x(f,leads) loop
    if coalesce((select string_agg(array_position(ids,id::uuid)::text,'' order by array_position(ids,id::uuid))
      from jsonb_array_elements_text(public.crm_find(w,'crmLeads',r,0)#>'{listing,order}') id),'') is distinct from wanted then
      raise exception 'Filter % did not return %',r,wanted; end if;
  end loop;
  if jsonb_array_length(public.crm_find(w,'crmLeads','{}',0)#>'{listing,interests}')<>2 then raise exception 'Interest choices'; end if;
  foreach bad in array array['{"due":"x"}','{"has":"x"}','{"has":"late,x"}','{"creator":"me"}','{"previous":"x"}','{"last":"x"}','{"feedback":"x"}'] loop
    begin perform public.crm_find(w,'crmLeads',bad::jsonb,0); raise exception 'Accepted %',bad;
    exception when check_violation then null; end;
  end loop;
  perform public.crm_saved(w,'{"kind":"save","page":"crmLeads","name":"Late","filter":{"has":"late","due":"late"}}');

  -- The new fields save with a new lead. Contact answers follow the person, and lead answers stay with the inquiry.
  made:=(public.crm_command(w,gen_random_uuid(),'{"kind":"create","name":"New","phone":"+201000000009","interest":"Studio",
    "values":{"first-name":"Nour","has-whatsapp":true,"rating":"Hot","city":"Cairo"}}')->>'id')::uuid;
  if public.crm_record(w,made,'read')->'fields'<>'{"first-name":"Nour","has-whatsapp":true,"rating":"Hot","city":"Cairo"}' then
    raise exception 'Lead fields %',public.crm_record(w,made,'read')->'fields'; end if;
  if public.crm_record(w,made,'read')->>'rating' is distinct from 'hot' or public.crm_find(w,'crmLeads','{"rating":"hot"}',0)#>'{listing,order}' is distinct from jsonb_build_array(made) then
    raise exception 'The rating of a new lead is missing'; end if;
  begin perform public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','profile','id',made,'values','{"rating":"Boiling"}'::jsonb));
    raise exception 'Unknown rating accepted'; exception when check_violation then null; end;

  -- This role sees the leads but no deals, so the filter must not reveal that one exists.
  perform set_config('request.jwt.claim.sub',viewer::text,true);
  if public.crm_find(w,'crmLeads','{}',0)#>>'{listing,total}'<>'3' or public.crm_find(w,'crmLeads','{"has":"deals"}',0)#>>'{listing,total}'<>'0'
    or public.crm_find(w,'crmLeads','{"has":"no_deals"}',0)#>>'{listing,total}'<>'3' then raise exception 'Hidden deal revealed'; end if;
  -- Without the history permission, no filter may answer what the hidden timeline holds.
  reset role; update private.crm_roles set permissions='{contacts}' where workspace_id=w and id=watcher; set local role authenticated;
  foreach r in array array['{"campaign":"spring"}'::jsonb,'{"campaign":"channel"}','{"from":"cold-call"}','{"last":"last7"}','{"feedback":"last7"}','{"has":"whatsapp"}',
    jsonb_build_object('creator',boss),jsonb_build_object('previous',boss)] loop
    if public.crm_find(w,'crmLeads',r,0)#>>'{listing,total}'<>'0' then raise exception 'Hidden history revealed by %',r; end if;
  end loop;
  if public.crm_find(w,'crmLeads','{"has":"no_whatsapp"}',0)#>>'{listing,total}'<>'3' then raise exception 'Hidden WhatsApp log revealed'; end if;
  perform set_config('request.jwt.claim.sub',outsider::text,true);
  begin perform public.crm_find(w,'crmLeads','{"has":"late"}',0); raise exception 'Workspace exposed'; exception when insufficient_privilege then null; end;
  set local role anon;
  begin perform public.crm_find(w,'crmLeads','{"has":"late"}',0); raise exception 'Signed out'; exception when insufficient_privilege then null; end;
  begin perform private.crm_lead_fields(); raise exception 'Private function exposed'; exception when insufficient_privilege then null; end;
end $$;
rollback;
