begin;
do $$
declare w uuid:=gen_random_uuid(); admin_id uuid:=gen_random_uuid();
begin
  insert into auth.users(id,email,email_confirmed_at) values(admin_id,'northstar@example.test',now());
  update private.account_approvals set approved_at=now() where user_id=admin_id;
  insert into private.platform_administrators(user_id) values(admin_id);
  insert into public.organizations(id,name) values(w,'Northstar');
  insert into public.workspaces(id,organization_id,name) values(w,w,'Geely group');
  insert into public.workspace_members(workspace_id,user_id,role) values(w,admin_id,'owner');
  perform set_config('crm.demo_workspace',w::text,true);
end $$;
\ir seed/geely-crm.sql
\ir seed/geely-crm.sql
do $$
declare w uuid:=current_setting('crm.demo_workspace')::uuid; data jsonb;
begin
  perform set_config('request.jwt.claim.sub',(select user_id::text from public.workspace_members where workspace_id=w),true);
  data:=public.crm_desk(w);
  if jsonb_array_length(data->'leads')<>24 or data#>>'{totals,won}' is distinct from '4'
    or (select count(*) from private.crm_tasks where workspace_id=w)<>4
    or exists(select from private.crm_conversions where workspace_id=w)
    or public.crm_ai(w,'{"kind":"read"}')#>>'{policy,mode}' is distinct from 'local'
    then raise exception 'Check Geely samples'; end if;
end $$;
rollback;
