begin;
do $$
declare
  actor uuid := gen_random_uuid();
  colleague uuid := gen_random_uuid();
  a uuid := gen_random_uuid();
  b uuid := gen_random_uuid();
begin
  insert into auth.users(id,email,email_confirmed_at) values
    (actor,'agent@crm.test',now()),(colleague,'manager@crm.test',now());
  update private.account_approvals set approved_at=now() where user_id in (actor,colleague);
  insert into public.organizations(id,name) values(a,'CRM fixture');
  insert into public.workspaces(id,organization_id,name) values(a,a,'One'),(b,a,'Two');
  insert into public.workspace_members(workspace_id,user_id,role) values
    (a,actor,'owner'),(b,actor,'owner'),(a,colleague,'admin');
  insert into public.crm_workspace_access(workspace_id,user_id,role_code) values
    (a,actor,'sales_agent'),(a,colleague,'sales_manager');
  perform set_config('request.jwt.claim.sub',actor::text,true);
  set local role authenticated;
  if (select count(*) from public.crm_workspace_access) <> 1 or not exists (
    select from public.crm_workspace_access where workspace_id=a and role_code='sales_agent'
  ) then raise exception 'CRM access must require a grant for this viewer and workspace'; end if;
  if has_table_privilege('authenticated','public.crm_workspace_access','insert,update,delete')
    or has_table_privilege('anon','public.crm_workspace_access','select')
    then raise exception 'unexpected CRM grant permissions'; end if;
  perform set_config('request.jwt.claims','{"client_id":"fixture-client"}',true);
  if exists(select from public.crm_workspace_access) then raise exception 'connector saw CRM grant'; end if;
  reset role;
  perform set_config('request.jwt.claims','{}',true);
  insert into public.crm_workspace_access(workspace_id,user_id,role_code) values (b,actor,'management');
  delete from public.workspace_members where workspace_id=a and user_id=actor;
  set local role authenticated;
  if (select count(*) from public.crm_workspace_access) <> 1 or not exists (
    select from public.crm_workspace_access where workspace_id=b and role_code='management'
  ) then raise exception 'revocation did not stay scoped to the membership'; end if;
end $$;
rollback;
