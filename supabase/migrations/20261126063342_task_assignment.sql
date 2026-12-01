create function public.assign_workspace_task(wid uuid, tid uuid, assignee_id uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null or coalesce(private.workspace_role(wid),'viewer') not in ('owner','admin','manager','lead') then
    raise insufficient_privilege;
  end if;
  if not private.consume_budget(auth.uid(),wid,'mutation') then
    raise sqlstate 'PT429' using message='Task assignments are rate limited';
  end if;
  if assignee_id is not null and not exists (
    select 1 from public.workspace_members where workspace_id=wid and user_id=assignee_id
  ) then raise foreign_key_violation; end if;
  update public.tasks set assignee=assignee_id where workspace_id=wid and id=tid;
  if not found then raise no_data_found; end if;
end $$;
revoke execute on function public.assign_workspace_task(uuid,uuid,uuid) from public,anon;
grant execute on function public.assign_workspace_task(uuid,uuid,uuid) to authenticated;
