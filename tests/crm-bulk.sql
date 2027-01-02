-- One change for many leads in one request: every lead keeps its own check, and one refusal does not stop the rest.
begin;
create function pg_temp.as_user(id uuid) returns void language sql as $$ select set_config('request.jwt.claim.sub',id::text,true) $$;
create function pg_temp.expect(got anyelement,want anyelement,what text) returns void language plpgsql as
  $$ begin if got is distinct from want then raise exception '%: got %, expected %',what,got,want; end if; end $$;

do $$
declare
  w uuid:=gen_random_uuid(); boss uuid:=gen_random_uuid(); sara uuid:=gen_random_uuid(); omar uuid:=gen_random_uuid(); mona uuid:=gen_random_uuid(); stranger uuid:=gen_random_uuid();
  leads uuid[]; waiting uuid[]; asks uuid[]; other uuid; r jsonb; cmd jsonb; bad jsonb; n int;
begin
  insert into auth.users(id,email,email_confirmed_at) select id,id||'@bulk.test',now() from unnest(array[boss,sara,omar,mona,stranger]) id;
  update private.account_approvals set approved_at=now() where user_id in (boss,sara,omar,mona,stranger);
  insert into public.organizations(id,name) values(w,'CRM');
  insert into public.workspaces(id,organization_id,name) values(w,w,'One');
  insert into public.workspace_members(workspace_id,user_id,role,display_name) values
    (w,boss,'admin','Boss'),(w,sara,'member','Sara'),(w,omar,'member','Omar'),(w,mona,'member','Mona');
  insert into tests.crm_access(workspace_id,user_id,role_code,teams) values (w,sara,'sales_agent','{East}'),(w,omar,'sales_agent','{West}'),(w,mona,'sales_manager','{General,West}');
  perform pg_temp.as_user(sara);
  for i in 1..3 loop leads:=leads||(public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','create','name','Lead '||i,'phone','0101234567'||i,'interest','Villa'))->>'id')::uuid; end loop;
  perform pg_temp.as_user(omar);
  other:=(public.crm_command(w,gen_random_uuid(),'{"kind":"create","name":"Not hers","phone":"01112345678","interest":"Villa"}')->>'id')::uuid;

  -- Sara rates her three leads and one of Omar. His lead is refused and unchanged.
  perform pg_temp.as_user(sara);
  delete from private.api_rate_buckets;
  select jsonb_agg(jsonb_build_object('kind','rating','rating','hot','id',id) order by place) into cmd from unnest(array[leads[1],other,leads[2],leads[3]]) with ordinality x(id,place);
  r:=public.crm_commands(w,cmd);
  perform pg_temp.expect(jsonb_array_length(r),1,'refused leads');
  perform pg_temp.expect(r#>'{0,n}','1'::jsonb,'place of the refused lead');
  perform pg_temp.expect(r#>>'{0,code}','42501','reason of the refused lead');
  perform pg_temp.expect((select count(*)::int from public.crm_lead_records where id=any(leads) and rating='hot'),3,'rated leads');
  perform pg_temp.expect((select rating from public.crm_lead_records where id=other),null,'lead of somebody else');
  -- The limit of 60 changes a minute counts one request, not one for every lead.
  perform pg_temp.expect((select sum(requests)::int from private.api_rate_buckets where actor=sara and operation='mutation'),1,'counted changes');

  -- An owner change writes the same history as a single one.
  perform pg_temp.as_user(boss);
  select jsonb_agg(jsonb_build_object('kind','transfer','id',id,'owner',omar,'team','West','reason','Balance')) into cmd from unnest(leads) id;
  perform pg_temp.expect(public.crm_commands(w,cmd),'[]'::jsonb,'nothing refused');
  perform pg_temp.expect((select count(*)::int from public.crm_lead_records where id=any(leads) and owner_id=omar),3,'new owner');
  perform pg_temp.expect((select count(*)::int from private.crm_activity_log where lead_id=any(leads) and kind='transfer' and event->>'reason'='Balance'),3,'history');

  -- Leads that wait for a decision can be in the same request as the others. Each one is decided through its own request.
  perform private.crm_routing_action(w,jsonb_build_object('kind','routing','routing',private.crm_routing_config(w)));
  for i in 1..5 loop waiting:=waiting||(public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','create','name','Waiting '||i,'phone','0121234567'||i,'interest','Villa'))->>'id')::uuid; end loop;
  select array_agg(q.id order by x.place) into asks from unnest(waiting) with ordinality x(id,place) join private.crm_assignment_reviews q on q.workspace_id=w and q.lead_id=x.id;
  perform pg_temp.expect(cardinality(asks),5,'waiting leads');
  update private.crm_assignment_reviews set choose_pipeline=true where id=asks[3];
  delete from private.api_rate_buckets;
  cmd:=jsonb_build_object('kind','resolve','decision','approve','owner',omar,'team','West','reason','First assignment');
  r:=public.crm_commands(w,jsonb_build_array(cmd||jsonb_build_object('id',asks[1],'pipeline','unknown'),
    jsonb_build_object('kind','transfer','id',leads[1],'owner',sara,'team','East','reason','Balance'),cmd||jsonb_build_object('id',asks[2]),cmd||jsonb_build_object('id',asks[3])));
  perform pg_temp.expect(r,'[{"n":3,"code":"23514","message":"Choose a pipeline"}]'::jsonb,'only the one without a pipeline');
  perform pg_temp.expect((select sum(requests)::int from private.api_rate_buckets where actor=boss and operation='mutation'),1,'counted decisions');
  perform pg_temp.expect((select array_agg(owner_id) from public.crm_lead_records where id=any(waiting) and not pending),array[omar,omar],'decided leads');
  perform pg_temp.expect((select owner_id from public.crm_lead_records where id=leads[1]),sara,'the lead that did not wait');
  perform pg_temp.expect((select count(*)::int from private.crm_activity_log where lead_id=any(waiting) and kind='assignment approved'
    and event->>'reason'='First assignment' and event->>'pipeline' is null),2,'history names no pipeline');
  cmd:=cmd||jsonb_build_object('pipeline',private.crm_rules(w)#>>'{pipelines,0,id}');
  r:=public.crm_commands(w,jsonb_build_array(cmd||jsonb_build_object('id',asks[3]),cmd||jsonb_build_object('id',asks[1])));
  perform pg_temp.expect(r,'[{"n":1,"code":"PT409","message":"This review has already changed"}]'::jsonb,'a decided request');
  perform pg_temp.expect((select event->>'pipeline' from private.crm_activity_log where lead_id=waiting[3] and kind='assignment approved'),cmd->>'pipeline','history names the chosen pipeline');
  -- An agent decides nothing, and neither does a manager while somebody else is named.
  perform pg_temp.as_user(omar);
  r:=public.crm_commands(w,jsonb_build_array(cmd||jsonb_build_object('id',asks[4])));
  perform pg_temp.expect(r#>>'{0,code}','42501','decision of an agent');
  foreach other in array array[boss,mona] loop
    perform pg_temp.as_user(boss);
    perform private.crm_routing_action(w,jsonb_build_object('kind','routing','routing',private.crm_routing_config(w)||jsonb_build_object('primary',other)));
    asks[4]:=(select id from private.crm_assignment_reviews where workspace_id=w and lead_id=waiting[4]);
    perform pg_temp.as_user(mona);
    r:=public.crm_commands(w,jsonb_build_array(cmd||jsonb_build_object('id',asks[4])));
    perform pg_temp.expect(r#>>'{0,code}',case when other=boss then '42501' end,'decision of a manager');
  end loop;
  perform pg_temp.expect((select owner_id from public.crm_lead_records where id=waiting[4]),omar,'decided by the named manager');
  perform pg_temp.as_user(boss);
  -- The person who has the lead cannot get it again, and the request stays.
  select id into other from private.crm_assignment_reviews where id=asks[5] or (workspace_id=w and lead_id=waiting[5]);
  update public.crm_leads set owner_id=omar where id=waiting[5];
  update private.crm_assignment_reviews set previous_owner=omar where id=other;
  r:=public.crm_commands(w,jsonb_build_array(cmd||jsonb_build_object('id',other)));
  perform pg_temp.expect(r#>>'{0,message}','This person already has the lead','the present owner');
  perform pg_temp.expect((select count(*)::int from private.crm_assignment_reviews where id=other),1,'request of the present owner');
  select jsonb_agg(jsonb_build_object('kind','transfer','id',id,'owner',omar,'team','West','reason','Balance')) into cmd from unnest(leads) id;

  -- Only the changes of the selection bar, on one page of leads.
  foreach bad in array array['[]','{}','null',(select jsonb_agg(cmd->0) from generate_series(1,101))] loop
    begin perform public.crm_commands(w,bad); raise exception 'Accepted %',left(bad::text,40); exception when check_violation then null; end;
  end loop;
  select version into n from public.crm_lead_records where id=leads[1];
  r:=public.crm_commands(w,jsonb_build_array(jsonb_build_object('kind','note','id',leads[1],'note','x'),jsonb_build_object('kind','configure','config','{}'::jsonb),
    '"text"'::jsonb,jsonb_build_object('kind','routing','routing',private.crm_routing_config(w)),jsonb_build_object('kind','designate','id',leads[1])));
  perform pg_temp.expect((select array_agg(x->>'code') from jsonb_array_elements(r) x),array['23514','23514','23514','23514','23514'],'other kinds');
  perform pg_temp.expect((select version from public.crm_lead_records where id=leads[1]),n,'untouched lead');

  -- The limit still holds, and a person without the CRM gets nothing.
  update private.api_rate_buckets set requests=60;
  insert into private.api_rate_buckets(actor,workspace_id,operation,window_start,requests) values(boss,w,'mutation',date_trunc('minute',now())+interval '1 minute',60);
  begin perform public.crm_commands(w,cmd); raise exception 'No limit'; exception when sqlstate 'PT429' then null; end;
  perform pg_temp.as_user(stranger);
  begin perform public.crm_commands(w,cmd); raise exception 'Stranger accepted'; exception when insufficient_privilege then null; end;
end $$;

-- Nobody can skip the count of a single change.
do $$ declare fn regprocedure; begin
  select oid into strict fn from pg_proc where proname='crm_checked_command';
  if has_function_privilege('authenticated',fn,'execute') or has_function_privilege('anon','public.crm_commands(uuid,jsonb)','execute') then raise exception 'Open function'; end if;
end $$;
rollback;
