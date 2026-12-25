\ir ids.sql
insert into public.crm_workspace_access(workspace_id,user_id,role_code,teams) values
  (:'wid',:'alice','sales_agent','{East}'),(:'wid',:'bob','sales_agent','{East}');
insert into public.crm_leads(workspace_id,id,team,source,interest) values (:'wid',:'lead','East','Web','Queue');
insert into private.crm_people(workspace_id,id,name,phone) values (:'wid',:'lead','Queue','+12025550100');
insert into private.crm_details(workspace_id,lead_id,customer_id) values (:'wid',:'lead',:'lead');
insert into private.crm_journeys(workspace_id,lead_id,person_id,pipeline,stage,assigned_at)
  values (:'wid',:'lead',:'lead','sales','new',null);
-- Simulate a legacy binding awaiting delivery. No real tokens or active workers.
insert into private.crm_meta_pages(workspace_id,account,forms,page,dataset,secret,enabled_since)
  values (:'wid','1001','{1002}','synthetic-page','1003','synthetic-dataset',now());
insert into private.crm_conversions(workspace_id,account,lead_id,ref,form,event)
  values (:'wid','1001',:'lead','synthetic-inquiry','1002','Lead');
set role authenticated;
set request.jwt.claim.sub=:'admin';
select public.crm_update(:'wid',(public.crm_settings(:'wid')->>'revision')::uuid,'{"kind":"visibility","mode":"queue"}');
select public.crm_queue_action(:'wid',:'lead','release');
