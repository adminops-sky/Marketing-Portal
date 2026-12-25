-- Configuration screens share the exact field permissions of the sales desk.
-- Select zero inquiry IDs and omit aggregates even for a workspace administrator.
create function private.crm_workflow_options(wid uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select private.crm_sales_projection(wid,'{}'::uuid[],false) - array['staff','leads','totals']
$$;
create function public.crm_workflow_options(wid uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
  select private.crm_workflow_options(wid)
$$;
revoke all on function private.crm_workflow_options(uuid),public.crm_workflow_options(uuid)
  from public,anon,authenticated,service_role;
grant execute on function private.crm_workflow_options(uuid),public.crm_workflow_options(uuid) to authenticated;
