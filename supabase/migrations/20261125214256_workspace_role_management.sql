create function public.update_workspace_member_role(wid uuid, member uuid, requested_role text)
returns void language plpgsql security definer set search_path='' as $$
declare caller_role text := private.workspace_role(wid); previous_role text;
begin
  if coalesce(caller_role,'viewer') not in ('owner','admin') or member=auth.uid()
    or requested_role not in ('admin','md','head','manager','lead','member','analyst','viewer') then
    raise insufficient_privilege;
  end if;
  select role into previous_role from public.workspace_members
    where workspace_id=wid and user_id=member for update;
  if not found or previous_role='owner' or
    (caller_role='admin' and (previous_role='admin' or requested_role='admin')) then
    raise insufficient_privilege;
  end if;
  if not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429' using message='Role changes are rate limited'; end if;
  update public.workspace_members set role=requested_role where workspace_id=wid and user_id=member;
end $$;
revoke execute on function public.update_workspace_member_role(uuid,uuid,text) from public,anon;
grant execute on function public.update_workspace_member_role(uuid,uuid,text) to authenticated;
