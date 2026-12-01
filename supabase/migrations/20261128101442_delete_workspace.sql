create function private.delete_workspace(wid uuid, confirmation text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  current_name text;
begin
  if private.oauth_client() is not null then raise insufficient_privilege; end if;

  -- Lock the current membership and name so a concurrent role or name change
  -- cannot invalidate the confirmation before the delete commits.
  select w.name into current_name
    from public.workspaces w join public.workspace_members m on m.workspace_id = w.id
    where w.id = wid and m.user_id = (select auth.uid()) and m.role = 'owner'
    for update of w, m;
  if not found then raise insufficient_privilege; end if;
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

create function public.delete_workspace(wid uuid, confirmation text)
returns void language sql security invoker set search_path = '' as $$
  select private.delete_workspace(wid, confirmation)
$$;

revoke all on function public.delete_workspace(uuid,text),private.delete_workspace(uuid,text) from public,anon,service_role;
grant execute on function public.delete_workspace(uuid,text),private.delete_workspace(uuid,text) to authenticated;
