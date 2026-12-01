-- Avatar revisions are scoped to a current workspace member and read only
-- through the visibility boundary for roster, task, or staff surfaces.
create function private.workspace_avatar_photos(wid uuid, member_ids uuid[])
returns table(member_id uuid, avatar_revision text, avatar_format text)
language sql stable security definer set search_path='' as $$
  select m.user_id, u.raw_user_meta_data->>'avatar_revision',
    case when u.raw_user_meta_data->>'avatar_format'='webp' then 'webp' else 'jpg' end
  from public.workspace_members m
  join auth.users u on u.id=m.user_id
  where m.workspace_id=wid and m.user_id=any(member_ids)
    and cardinality(member_ids)<=200
    and (private.can_use_workspace_feature(wid,'team') or private.can_use_workspace_feature(wid,'tasks')
      or private.can_use_workspace_feature(wid,'staff'))
    and u.raw_user_meta_data->>'avatar_revision' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
$$;

create function public.workspace_avatar_photos(wid uuid, member_ids uuid[])
returns table(member_id uuid, avatar_revision text, avatar_format text)
language sql stable security invoker set search_path='' as $$
  select * from private.workspace_avatar_photos(wid,member_ids)
$$;

revoke all on function private.workspace_avatar_photos(uuid,uuid[]), public.workspace_avatar_photos(uuid,uuid[])
  from public,anon,authenticated;
grant execute on function private.workspace_avatar_photos(uuid,uuid[]), public.workspace_avatar_photos(uuid,uuid[])
  to authenticated;
