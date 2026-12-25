-- Compare the batched read with caller-scoped access in the private demo.
\set ON_ERROR_STOP on
begin read only;
select demo.ident('ws',1) as wid,demo.ident('ws',2) as other,
  demo.ident('person',1,1) as owner_id,demo.ident('platform',0) as admin_id \gset
set local role authenticated;
set local request.jwt.claim.sub=:'owner_id';
with ctx as materialized (select public.portal_workspace_context(:'wid') doc)
select 1/(coalesce(doc#>>'{membership,role}'='owner' and doc->>'platform'='false'
  and doc#>>'{workspace,id}'=:'wid' and jsonb_array_length(doc->'features')>0
  and doc->>'display_name'=public.current_account_display_name(),false))::int as owner_access from ctx;
select 1/(public.portal_workspace_context(:'other') is null)::int as isolated;
set local request.jwt.claim.sub=:'admin_id';
with ctx as materialized (select public.portal_workspace_context(:'wid') doc)
select 1/(coalesce(doc->>'platform'='true' and doc->'membership'='null'::jsonb,false))::int as independent_admin from ctx;
rollback;
