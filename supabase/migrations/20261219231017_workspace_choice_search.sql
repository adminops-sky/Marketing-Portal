set local lock_timeout='3s';
-- Resolve the cursor inside the same authorized result as the page.
create function public.search_invitation_workspaces(term text,after_id uuid)
returns table(id uuid,name text) language sql stable security invoker set search_path='' as $$
  with allowed as materialized (select * from public.platform_invitation_workspaces())
  select w.id,w.name from allowed w
  where (after_id is null or (w.name,w.id)>(select a.name,a.id from allowed a where a.id=after_id))
    and strpos(lower(w.name),lower(left(trim(term),100)))>0
  order by w.name,w.id limit 31
$$;
revoke all on function public.search_invitation_workspaces(text,uuid) from public,anon,service_role;
grant execute on function public.search_invitation_workspaces(text,uuid) to authenticated;
notify pgrst,'reload schema';
