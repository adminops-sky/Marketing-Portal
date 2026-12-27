\ir ids.sql
\ir snapshot.sql
select to_jsonb(a) from private.crm_activity a order by id;
select workspace_id,account,forms,page,dataset,secret,revision,enabled_since from private.crm_meta_pages;
select to_jsonb(c) from private.crm_conversions c;
set role authenticated;
set request.jwt.claim.sub=:'admin';
select 1 / ((public.crm_meta_status(:'wid')#>>'{pages,0,pending}'='1') is true)::int;
-- The upgrade adds these details to a lead and turns its one deal value into a list of deals. Nothing else may change.
select public.crm_record(:'wid',:'lead','read')-array['number','rating','tags','version','files','owners','sources','deal','deals','lost_reason'];
select 1 / ((exists(select from public.tasks where title='Existing task' and assignee=:'alice')
  and public.crm_record(:'wid',:'lead','read')->'contact' ?| '{phone,hidden}') is true)::int;
set request.jwt.claim.sub=:'bob';
select 1 / (public.crm_record(:'wid',:'lead','read') is null)::int;
