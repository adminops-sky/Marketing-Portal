set local lock_timeout='3s';

-- Membership and organization ownership can change. Only trusted creation
-- events or the private demo mapping can establish historical authorship.
create table private.workspace_creators (
  workspace_id uuid primary key references public.workspaces on delete cascade,
  user_id uuid not null references auth.users on delete cascade
);
create index workspace_creators_user on private.workspace_creators(user_id);
alter table private.workspace_creators enable row level security;
revoke all on private.workspace_creators from public,anon,authenticated,service_role;

create or replace function public.create_workspace_for_user(workspace_name text)
returns uuid language plpgsql security definer set search_path='' as $$
declare oid uuid; wid uuid; actor uuid := auth.uid();
begin
  if public.can_administer_accounts() is not true then raise insufficient_privilege; end if;
  insert into public.organizations(name) values (trim(workspace_name)) returning id into oid;
  insert into public.organization_members values (oid,actor,'owner');
  insert into public.workspaces(organization_id,name) values (oid,trim(workspace_name)) returning id into wid;
  insert into public.workspace_members values (wid,actor,'owner');
  insert into private.workspace_creators(workspace_id,user_id) values (wid,actor);
  return wid;
end $$;

insert into private.workspace_creators(workspace_id,user_id)
select workspace_id,user_id from private.workspace_demos;
insert into private.workspace_creators(workspace_id,user_id)
select e.workspace_id,min(e.actor_id::text)::uuid from private.portal_notification_events e
join public.workspaces w on w.id=e.workspace_id join auth.users u on u.id=e.actor_id
where e.area='workspace' and e.action='created' and e.resource_id=e.workspace_id
group by e.workspace_id having count(distinct e.actor_id)=1
on conflict (workspace_id) do nothing;

create function private.can_delete_workspace(wid uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select private.oauth_client() is null and private.current_account_is_approved() is true and (
    private.is_platform_admin() or exists (
      select from public.workspace_members m
      where m.workspace_id=wid and m.user_id=auth.uid() and (
        m.role='owner' or (m.role='admin' and exists (
          select from private.workspace_creators c where c.workspace_id=wid and c.user_id=m.user_id
        ))
      )
    )
  )
$$;
create function public.can_delete_workspace(wid uuid) returns boolean
language sql stable security invoker set search_path='' as $$ select private.can_delete_workspace(wid) $$;
revoke all on function private.can_delete_workspace(uuid),public.can_delete_workspace(uuid) from public,anon,authenticated,service_role;
grant execute on function private.can_delete_workspace(uuid),public.can_delete_workspace(uuid) to authenticated;

create or replace function private.delete_workspace(wid uuid, confirmation text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  current_name text;
begin
  if private.oauth_client() is not null then raise insufficient_privilege; end if;

  -- Lock the current membership and name so a concurrent role or name change
  -- cannot invalidate the confirmation before the delete commits.
  if private.is_platform_admin() then
    select w.name into current_name from public.workspaces w where w.id=wid for update;
  else
    select w.name into current_name
      from public.workspaces w join public.workspace_members m on m.workspace_id=w.id
      where w.id=wid and m.user_id=(select auth.uid()) and m.role in ('owner','admin')
      for update of w,m;
  end if;
  if not found or private.can_delete_workspace(wid) is not true then raise insufficient_privilege; end if;
  -- The generic RPC must enforce the same member protection as remove_demo_workspace.
  if exists (
    select from private.workspace_demos d
    join public.workspace_members m on m.workspace_id=d.workspace_id
    where d.workspace_id=wid and m.user_id<>d.user_id
  ) then raise insufficient_privilege; end if;
  if confirmation is distinct from current_name then
    raise check_violation using message = 'Workspace name does not match';
  end if;

  -- These relationships use NO ACTION to protect ordinary record deletions.
  delete from public.time_entries where workspace_id = wid;
  delete from public.tasks where workspace_id = wid;
  delete from public.campaigns where workspace_id = wid;
  delete from public.sync_runs where workspace_id = wid;
  delete from public.signals where workspace_id = wid;
  delete from public.sources where workspace_id = wid;
  delete from public.projects where workspace_id = wid;
  delete from public.reports where workspace_id = wid;

  -- Provider credentials keep Vault IDs without a foreign key. Meta user/page
  -- tokens have their own cleanup trigger on the cascading credential delete.
  with removed as (
    delete from private.workspace_provider_credentials where workspace_id = wid returning secret_id
  )
  delete from vault.secrets where id in (select secret_id from removed);
  delete from private.api_rate_buckets where workspace_id = wid;
  delete from public.workspaces where id = wid;
end $$;

-- Keep the switcher and controls in one caller-scoped statement.
create or replace function public.portal_shell_context(wid uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
  select jsonb_build_object(
    'workspaces',(select jsonb_agg(menu order by menu.name,menu.id) from
      (select id,name from public.workspaces order by name,id limit 101) menu),
    'custom_role',case when not public.is_platform_admin() then
      (select r.name from public.workspace_member_custom_roles(wid,array[auth.uid()]) r limit 1) end,
    'demo',public.my_demo_workspace() is not distinct from wid,
    'can_delete',public.can_delete_workspace(wid),
    'can_create',public.can_administer_accounts() is true
  ) from public.workspaces w where w.id=wid and (select auth.uid()) is not null
$$;
revoke all on function public.portal_shell_context(uuid) from public,anon,authenticated,service_role;
grant execute on function public.portal_shell_context(uuid) to authenticated;
notify pgrst,'reload schema';
