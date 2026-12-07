-- Workspace owners see shared workspace analytics regardless of their reporting lines.
-- Keep the existing reporting hierarchy for other roles and preserve the account/OAuth gates.
create or replace function private.workspace_reporting_members(wid uuid)
returns setof uuid
language sql stable security invoker set search_path='' as $$
  with recursive actor as (
    select m.user_id,m.role from public.workspace_members m
    where m.workspace_id=wid and m.user_id=(select auth.uid())
      and private.oauth_client() is null and private.current_account_is_approved()
  ), team(id) as (
    select user_id from actor
    union
    select s.user_id from team
    join private.workspace_staff_settings s on s.workspace_id=wid and s.reports_to=team.id
    where exists(select 1 from actor where role in ('owner','admin','md','head','manager','lead'))
  )
  select id from team
  union
  select m.user_id from public.workspace_members m
  where m.workspace_id=wid
    and exists(select 1 from actor where role='owner')
$$;

notify pgrst,'reload schema';
