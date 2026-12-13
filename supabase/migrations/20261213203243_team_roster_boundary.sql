set local lock_timeout = '5s';

-- A reporting lead and the members assigned to that lead form a team.
create function private.team_roster_members(wid uuid)
returns setof uuid language sql stable security definer set search_path='' as $$
  with actor as (
    select caller.id,m.role,s.reports_to,private.is_platform_admin() as platform
    from (select (select auth.uid()) as id) caller
    left join public.workspace_members m on m.workspace_id=wid and m.user_id=caller.id
    left join private.workspace_staff_settings s on s.workspace_id=wid and s.user_id=caller.id
    where caller.id is not null and private.oauth_client() is null and private.current_account_is_approved()
      and (m.user_id is not null or private.is_platform_admin())
  ), team_ids as (
    select m.user_id from actor a
    join public.workspace_members m on m.workspace_id=wid
    where a.platform or a.role in ('owner','admin')
    union
    select s.user_id from actor a
    join private.workspace_staff_settings s on s.workspace_id=wid and s.reports_to=a.reports_to
    union
    select a.reports_to from actor a where a.reports_to is not null
    union
    select d.id from actor a cross join lateral private.reporting_descendants(wid,a.id) d
    where a.role in ('md','head','manager','lead') and d.id<>a.id
  )
  select t.user_id from team_ids t
  where private.account_is_approved(t.user_id)
  union
  select a.id from actor a where a.reports_to is not null or exists(
    select 1 from private.workspace_staff_settings s
    where s.workspace_id=wid and s.reports_to=a.id and private.account_is_approved(s.user_id)
  )
$$;
revoke all on function private.team_roster_members(uuid) from public,anon,authenticated,service_role;
grant execute on function private.team_roster_members(uuid) to authenticated;

alter policy feature_team on public.workspace_members to authenticated
  using (user_id=(select auth.uid()) or (
    (select private.can_use_workspace_feature(workspace_id,'team'))
    and user_id in (select private.team_roster_members(workspace_id))
  ));

create or replace function private.workspace_team_directory(wid uuid)
returns table(member_id uuid,email text,member_role text)
language sql stable security definer set search_path='' as $$
  select m.user_id,u.email::text,case when private.is_platform_admin_actor(m.user_id) then 'super_admin' else m.role end
  from private.team_roster_members(wid) scoped(id)
  join public.workspace_members m on m.workspace_id=wid and m.user_id=scoped.id
  join auth.users u on u.id=m.user_id
  where private.can_use_workspace_feature(wid,'team')
  order by u.email,m.user_id limit 200
$$;

create or replace function public.workspace_directory(wid uuid)
returns table(member_id uuid,email text,member_role text)
language sql stable security invoker set search_path='' as $$
  select * from private.workspace_team_directory(wid)
$$;

create or replace function public.workspace_people(wid uuid)
returns table(member_id uuid,email text,member_role text,department_code text,display_name text,job_title text)
language sql stable security definer set search_path='' as $$
  with features as (
    select private.can_use_workspace_feature(wid,'team') as team,
      private.can_use_workspace_feature(wid,'tasks') as tasks
  ), scoped(id) as (
    select * from private.team_roster_members(wid)
    union select (select auth.uid())
  )
  select m.user_id,case when f.team or m.user_id=(select auth.uid()) then u.email::text end,m.role,m.department_code,
    coalesce(nullif(m.display_name,''),left(u.raw_user_meta_data->>'display_name',80),''),
    case when f.team or m.user_id=(select auth.uid()) then
      coalesce(nullif(m.job_title,''),left(u.raw_user_meta_data->>'job_title',100),'') else '' end
  from scoped s
  join public.workspace_members m on m.workspace_id=wid and m.user_id=s.id
  join auth.users u on u.id=m.user_id cross join features f
  where f.team or f.tasks
  order by u.email,m.user_id limit 200
$$;

create or replace function private.workspace_avatar_photos(wid uuid,member_ids uuid[])
returns table(member_id uuid,avatar_revision text,avatar_format text)
language sql stable security definer set search_path='' as $$
  with scoped(id) as (
    select * from private.team_roster_members(wid)
    union select (select auth.uid())
  )
  select m.user_id,u.raw_user_meta_data->>'avatar_revision',
    case when u.raw_user_meta_data->>'avatar_format'='webp' then 'webp' else 'jpg' end
  from scoped s
  join public.workspace_members m on m.workspace_id=wid and m.user_id=s.id
  join auth.users u on u.id=m.user_id
  where m.user_id=any(member_ids) and cardinality(member_ids)<=200
    and (private.can_use_workspace_feature(wid,'team') or private.can_use_workspace_feature(wid,'tasks')
      or private.can_use_workspace_feature(wid,'staff'))
    and u.raw_user_meta_data->>'avatar_revision' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
$$;

create or replace function private.workspace_member_profiles(wid uuid,member_ids uuid[])
returns table(member_id uuid,display_name text,job_title text,email text,member_role text,department_name text,custom_role_name text)
language sql stable security definer set search_path='' as $$
  with access as (
    select private.can_use_workspace_feature(wid,'team') or private.can_use_workspace_feature(wid,'staff') as contact,
      private.can_use_workspace_feature(wid,'tasks') as tasks
  ), roster as materialized (
    select private.team_roster_members(wid) as id
    union select (select auth.uid())
  ), profiles(id) as (
    select * from private.workspace_profile_members(wid,member_ids)
    union
    select r.id from roster r cross join access a where a.contact and r.id=any(member_ids)
  )
  select m.user_id,
    coalesce(nullif(m.display_name,''),nullif(left(u.raw_user_meta_data->>'display_name',80),'')),
    case when a.contact and t.id is not null then coalesce(nullif(m.job_title,''),nullif(left(u.raw_user_meta_data->>'job_title',100),'')) end,
    case when a.contact and t.id is not null then u.email::text end,
    case when private.is_platform_admin_actor(m.user_id) then 'super_admin' else m.role end,
    coalesce(d.name,m.department_code),r.name
  from profiles p
  join public.workspace_members m on m.workspace_id=wid and m.user_id=p.id
  join auth.users u on u.id=m.user_id
  left join roster t on t.id=m.user_id
  left join public.workspace_departments d on d.workspace_id=wid and d.code=m.department_code
  left join private.workspace_custom_roles r on r.workspace_id=wid and r.id=m.custom_role_id
  cross join access a
  where cardinality(member_ids)<=200 and (a.tasks or (a.contact and t.id is not null))
$$;
