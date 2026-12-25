-- Keep the existing workspace picker RPC and narrow its results to the
-- caller's current invitation authority.
create or replace function private.platform_invitation_workspaces()
returns table(id uuid,name text)
language sql stable security definer set search_path='' as $$
  with scope as materialized (
    select auth.uid() as actor,private.is_platform_admin() as super_admin
    where private.current_account_is_approved() and private.oauth_client() is null
  ), eligible as (
    select w.id,w.name
    from scope s cross join public.workspaces w
    where s.super_admin
    union all
    select w.id,w.name from scope s
    join public.workspace_members m on m.user_id=s.actor and m.role='admin'
    join public.workspaces w on w.id=m.workspace_id
    where not s.super_admin and private.can_manage_member_role(w.id,s.actor,'member')
  )
  select w.id,w.name from eligible w
  where not exists(select 1 from private.workspace_demos d where d.workspace_id=w.id)
  order by w.name,w.id
$$;
