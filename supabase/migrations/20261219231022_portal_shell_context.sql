set local lock_timeout='3s';
-- Keep the switcher and controls in one caller-scoped statement.
create function public.portal_shell_context(wid uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
  select jsonb_build_object(
    'workspaces',(select jsonb_agg(menu order by menu.name,menu.id) from
      (select id,name from public.workspaces order by name,id limit 101) menu),
    'custom_role',case when not public.is_platform_admin() then
      (select r.name from public.workspace_member_custom_roles(wid,array[auth.uid()]) r limit 1) end,
    'demo',public.my_demo_workspace() is not distinct from wid,
    'can_create',public.can_administer_accounts() is true
  ) from public.workspaces w where w.id=wid and (select auth.uid()) is not null
$$;
revoke all on function public.portal_shell_context(uuid) from public,anon,authenticated,service_role;
grant execute on function public.portal_shell_context(uuid) to authenticated;
notify pgrst,'reload schema';
