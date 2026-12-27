-- Super Admins see the photos in the platform accounts list. Reads only.
-- Inside a workspace, workspace_avatar_photos already does this.
create function private.platform_avatar_photos(member_ids uuid[])
returns table(member_id uuid,avatar_revision text,avatar_format text)
language sql stable security definer set search_path='' as $$
  select u.id,u.raw_user_meta_data->>'avatar_revision',
    case when u.raw_user_meta_data->>'avatar_format'='webp' then 'webp' else 'jpg' end
  from auth.users u
  where (select private.is_platform_admin()) and u.id=any(member_ids) and cardinality(member_ids)<=200
    and u.raw_user_meta_data->>'avatar_revision' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
$$;

create function public.platform_avatar_photos(member_ids uuid[])
returns table(member_id uuid,avatar_revision text,avatar_format text)
language sql stable security invoker set search_path='' as $$
  select * from private.platform_avatar_photos(member_ids)
$$;

revoke all on function private.platform_avatar_photos(uuid[]),public.platform_avatar_photos(uuid[])
  from public,anon,authenticated,service_role;
grant execute on function private.platform_avatar_photos(uuid[]),public.platform_avatar_photos(uuid[]) to authenticated;
notify pgrst,'reload schema';
