\ir ids.sql
-- One existing claimed lead is row 1. Grow the dataset in place.
create temp table batch as
select n,gen_random_uuid() id,gen_random_uuid() person,
  case when n%10=0 then :'other' else :'wid' end::uuid wid,
  case when n%3=0 or n%10=0 then :'bob' else :'alice' end::uuid agent,
  '2026-12-20 12:00Z'::timestamptz - interval '1 minute'*n stamp
from generate_series((select count(*)+1 from public.crm_leads),:size) n;
insert into private.crm_people(workspace_id,id,name,phone)
  select wid,person,'Customer '||n,'+1999'||lpad(n::text,7,'0') from batch;
insert into private.teams(workspace_id,name) values(:'wid','East'),(:'other','West') on conflict do nothing;
insert into public.crm_leads(workspace_id,id,team,owner_id,source,interest,received_at)
  select wid,id,case when n%10=0 then 'West' else 'East' end,agent,
    case when n%2=0 then 'Meta' else 'Website' end,
    case when n%100=0 or n%100=1 then 'Camera' else 'Laptop' end,stamp from batch;
insert into private.crm_details(workspace_id,lead_id,customer_id)
  select wid,id,person from batch;
insert into private.crm_journeys(workspace_id,lead_id,person_id,pipeline,stage,assigned_at)
  select wid,id,person,'sales','new',stamp from batch;
insert into private.crm_activity(workspace_id,lead_id,author_id,kind,occurred_at,event)
  select wid,id,agent,'import',stamp,jsonb_build_object('campaign','Campaign '||n%17) from batch;
insert into private.crm_tasks(workspace_id,lead_id,kind,due)
  select wid,id,'followup',stamp + interval '1 day' from batch where n%9=0;
insert into private.crm_deals(workspace_id,lead_id,name,amount,currency,stage,closed_at)
  select wid,id,'Deal '||n,n,'EGP',stage,case when stage in ('won','lost') then stamp end
  from batch cross join lateral (select (array['new','analysis','proposal','presentation','negotiation','won','lost'])[1+n/7%7] stage) s where n%7=0;
analyze;
select workspace_id,count(*) from public.crm_leads group by workspace_id;
