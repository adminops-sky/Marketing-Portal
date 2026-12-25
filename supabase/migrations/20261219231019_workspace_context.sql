set local lock_timeout='3s';
-- One request and one statement snapshot, with the same caller RLS as direct reads.
create function public.portal_workspace_context(wid uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
  select jsonb_build_object(
    'workspace',jsonb_build_object('id',w.id,'name',w.name),
    'platform',public.is_platform_admin(),
    'membership',(select jsonb_build_object('role',m.role,'department_code',m.department_code)
      from public.workspace_members m where m.workspace_id=w.id and m.user_id=(select auth.uid())),
    'features',coalesce((select jsonb_agg(f) from public.workspace_feature_access(w.id) f),'[]'::jsonb),
    'roles',coalesce((select jsonb_agg(r) from public.workspace_builtin_roles(w.id) r),'[]'::jsonb),
    'display_name',public.current_account_display_name()
  ) from public.workspaces w where w.id=wid and (select auth.uid()) is not null
$$;
revoke all on function public.portal_workspace_context(uuid) from public,anon,authenticated,service_role;
grant execute on function public.portal_workspace_context(uuid) to authenticated;

-- Workspace task lists and time-entry task selectors page by due date, then ID.
create index tasks_workspace_due_id on public.tasks(workspace_id,due_on,id);
