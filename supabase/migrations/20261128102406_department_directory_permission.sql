-- Enforce the managing-director role inside the restrictive policy itself.
alter policy feature_departments on public.workspace_departments
  with check (
    not is_core
    and private.oauth_client() is null
    and private.can_use_workspace_feature(workspace_id,'team')
    and exists (
      select 1 from public.workspace_members actor
      where actor.workspace_id=workspace_departments.workspace_id
        and actor.user_id=(select auth.uid()) and actor.role='md'
    )
  );
