begin;
do $$
declare w uuid:=gen_random_uuid(); boss uuid:=gen_random_uuid(); ann uuid:=gen_random_uuid(); bob uuid:=gen_random_uuid(); outsider uuid:=gen_random_uuid();
  fresh uuid:=gen_random_uuid(); called uuid:=gen_random_uuid(); won uuid:=gen_random_uuid(); lost uuid:=gen_random_uuid(); other uuid:=gen_random_uuid();
  a jsonb; saved uuid; ids uuid[]:=array[fresh,called,won,lost,other]; name_arg text; stamp timestamptz; cfg jsonb;
begin
  insert into auth.users(id,email,email_confirmed_at) select id,id::text||'@fixture.test',now() from unnest(array[boss,ann,bob,outsider]) id;
  update private.account_approvals set approved_at=now() where user_id in (boss,ann,bob,outsider);
  insert into public.organizations(id,name) values(w,'Fixture');
  insert into public.workspaces(id,organization_id,name) values(w,w,'A');
  insert into public.workspace_members(workspace_id,user_id,role) values(w,boss,'admin'),(w,ann,'member'),(w,bob,'member');
  insert into tests.crm_access(workspace_id,user_id,role_code,teams) values(w,ann,'sales_agent','{East}'),(w,bob,'sales_agent','{East}');
  insert into public.crm_leads(workspace_id,id,team,owner_id,source,interest,received_at) values
    (w,fresh,'East',ann,'Website','Laptop','2026-01-31 21:30Z'),(w,called,'East',ann,'Meta','Camera','2026-02-10 10:00Z'),
    (w,won,'East',ann,'Meta','Phone','2026-02-11 10:00Z'),(w,lost,'East',bob,'Website','Tablet','2026-02-12 10:00Z'),
    (w,other,'East',null,'Referral','Watch','2026-02-13 10:00Z');
  insert into private.crm_people(workspace_id,id,name,phone,customer_since) select w,id,'Person '||n,'+2010000000'||n,case when id=won then now() end
    from unnest(ids) with ordinality x(id,n);
  insert into private.crm_details(workspace_id,lead_id,customer_id) select w,id,id from unnest(ids) id;
  insert into private.crm_journeys(workspace_id,lead_id,person_id,pipeline,stage,assigned_at,attempt,connected,closed) values
    (w,fresh,fresh,'sales','new','2026-02-01 10:00Z',null,null,null),
    (w,called,called,'sales','working','2026-02-10 10:00Z','2026-02-10 11:00Z','2026-02-10 11:00Z',null),
    (w,won,won,'sales','qualified','2026-02-11 10:00Z','2026-02-11 11:00Z','2026-02-11 11:00Z','won'),
    (w,lost,lost,'sales','working','2026-02-12 10:00Z','2026-02-12 11:00Z','2026-02-12 11:00Z','lost'),
    (w,other,other,'sales','new',null,null,null,null);
  insert into private.crm_deals(workspace_id,lead_id,name,amount,currency,stage,expected,closed_at,reason) values
    (w,called,'Camera',500,'EGP','new','2026-03-05',null,null),(w,won,'Phone',900,'EGP','won',null,'2026-03-01 10:00Z',null),
    (w,lost,'Tablet',null,null,'lost',null,'2026-03-02 10:00Z','Low budget');
  insert into private.crm_activity(workspace_id,lead_id,author_id,kind,occurred_at) values
    (w,fresh,bob,'call','2026-01-31 23:00Z'),(w,called,ann,'call','2026-02-10 11:00Z');
  insert into private.crm_tasks(workspace_id,lead_id,kind,due) values(w,called,'followup','2026-02-20 10:00Z');

  -- The bisected cutoff agrees with the calendar function on both sides, including a weekend.
  cfg:=private.crm_routing_config(w)||'{"minutes":60}';
  foreach stamp in array array['2026-12-24 14:00Z'::timestamptz,'2026-12-25 12:00Z','2026-12-27 07:30Z'] loop
    if private.crm_review_due(private.crm_due_cutoff(stamp,cfg),cfg)>stamp
      or private.crm_review_due(private.crm_due_cutoff(stamp,cfg)+interval '2 seconds',cfg)<=stamp and stamp<>'2026-12-25 12:00Z'
      then raise exception 'Deadline cutoff %',stamp; end if;
  end loop;

  if upper(private.crm_span('last7','UTC'))-lower(private.crm_span('last7','UTC'))<>interval '7 days'
    or not private.crm_span('month','UTC') @> now() then raise exception 'Period length'; end if;

  perform set_config('request.jwt.claim.sub',ann::text,true);
  set local role authenticated;
  a:=public.crm_find(w,'crmLeads','{}',0);
  if (a#>>'{listing,total}')::int<>3 or a::text like '%'||lost||'%' then raise exception 'Agent scope %',a->'listing'; end if;
  if (a#>>'{listing,views,untouched}')::int<>1 or (a#>>'{listing,views,untouched_me}')::int<>1
    or (a#>>'{listing,views,no_next}')::int<>1 or (a#>>'{listing,views,overdue}')::int<>2 then raise exception 'Views %',a#>'{listing,views}'; end if;
  if public.crm_find(w,'crmLeads','{"view":"overdue"}',0)#>>'{listing,total}'<>'2' then raise exception 'Overdue view'; end if;
  -- 21:30Z on 31 January is 23:30 in Cairo, still January. Ranges are inclusive.
  if public.crm_find(w,'crmLeads','{"received":"2026-01-31..2026-01-31"}',0)#>>'{listing,order,0}' is distinct from fresh::text then raise exception 'Workspace dates'; end if;
  if public.crm_find(w,'crmLeads','{"received":"today"}',0)#>>'{listing,total}'<>'0' then raise exception 'Named periods'; end if;
  if public.crm_find(w,'crmLeads','{"quiet":"2026-02-05"}',0)#>>'{listing,total}'<>'2' then raise exception 'No activity since'; end if;
  if public.crm_find(w,'crmLeads','{"q":"+20 (100) 000-002"}',0)#>>'{listing,total}'<>'1' then raise exception 'Formatted phone'; end if;
  if public.crm_find(w,'crmLeads','{"source":"web"}',0)#>>'{listing,order,0}' is distinct from fresh::text then raise exception 'Source alias'; end if;
  a:=public.crm_find(w,'crmDeals','{"state":"won","closed":"2026-03-01..2026-03-31"}',0);
  if a#>'{listing,deals,totals}' is distinct from '[{"stage":"won","currency":"EGP","count":1,"amount":900}]' then raise exception 'Deals %',a#>'{listing,deals}'; end if;
  if public.crm_find(w,'crmDeals','{"expected":"2026-03-05..2026-03-05"}',0)#>>'{listing,order,0}' is distinct from called::text then raise exception 'Expected close'; end if;
  if jsonb_path_query_array(public.crm_find(w,'crmDeals','{"sort":"-value"}',0),'$.listing.deals.rows[*].lead') is distinct from jsonb_build_array(won,called)
    or jsonb_path_query_array(public.crm_find(w,'crmDeals','{"sort":"value"}',0),'$.listing.deals.rows[*].lead') is distinct from jsonb_build_array(called,won)
    or jsonb_path_query_array(public.crm_find(w,'crmDeals','{"sort":"-expected"}',0),'$.listing.deals.rows[*].lead') is distinct from jsonb_build_array(called,won)
    or jsonb_path_query_array(public.crm_find(w,'crmDeals','{"sort":"actual"}',0),'$.listing.deals.rows[*].lead') is distinct from jsonb_build_array(won,called) then raise exception 'Deal order'; end if;
  if public.crm_find(w,'crmDeals','{"reason":"budget"}',0)#>>'{listing,total}'<>'0' then raise exception 'Another agent deal exposed'; end if;
  if public.crm_find(w,'crmPipeline','{}',0)#>>'{listing,total}'<>'2' or public.crm_find(w,'crmFollowUps','{}',0)#>>'{listing,total}'<>'1'
    or public.crm_find(w,'crmCustomers','{}',0)#>>'{listing,total}'<>'1'
    or public.crm_find(w,'crmCalendar','{"month":"2026-02"}',0)#>>'{listing,total}'<>'2'
    or public.crm_find(w,'crmCalendar','{"month":"2026-04"}',0)#>>'{listing,total}'<>'0' then raise exception 'Section totals'; end if;
  foreach name_arg in array array['{"view":"x"}','{"owner":"x"}','{"received":"x"}','{"other":"x"}','{"q":1}','[]'] loop
    begin perform public.crm_find(w,'crmLeads',name_arg::jsonb,0); raise exception 'Accepted %',name_arg;
    exception when check_violation then null; end;
  end loop;

  perform public.crm_saved(w,'{"kind":"save","page":"crmLeads","name":"Late","filter":{"view":"overdue"}}');
  perform public.crm_saved(w,'{"kind":"save","page":"crmLeads","name":"late","filter":{"view":"no_next"}}');
  a:=public.crm_find(w,'crmLeads','{}',0)#>'{listing,saved}';
  if jsonb_array_length(a)<>1 or a#>>'{0,filter,view}'<>'no_next' then raise exception 'Saved filter %',a; end if;
  saved:=(a#>>'{0,id}')::uuid;
  perform set_config('request.jwt.claim.sub',bob::text,true);
  perform public.crm_saved(w,jsonb_build_object('kind','delete','id',saved));
  if public.crm_find(w,'crmLeads','{}',0)#>'{listing,saved}'<>'[]' then raise exception 'Shared a personal filter'; end if;
  perform set_config('request.jwt.claim.sub',ann::text,true);
  if jsonb_array_length(public.crm_find(w,'crmLeads','{}',0)#>'{listing,saved}')<>1 then raise exception 'Another person deleted a filter'; end if;
  perform set_config('request.jwt.claim.sub',boss::text,true);
  a:=public.crm_find(w,'crmTeamToday','{"view":"unassigned"}',0);
  if a#>>'{listing,total}'<>'1' or a#>>'{totals,won}'<>'1' then raise exception 'Team %',a->'listing'; end if;
  perform set_config('request.jwt.claim.sub',outsider::text,true);
  begin perform public.crm_find(w,'crmLeads','{}',0); raise exception 'Workspace exposed'; exception when insufficient_privilege then null; end;
  begin perform public.crm_saved(w,'{"kind":"save","page":"crmLeads","name":"x","filter":{"q":"x"}}'); raise exception 'Filter exposed';
  exception when insufficient_privilege then null; end;
end $$;
rollback;
