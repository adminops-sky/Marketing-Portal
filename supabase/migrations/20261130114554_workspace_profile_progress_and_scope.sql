create function private.lower_profile_role(actor_role text, target_role text)
returns boolean language sql immutable set search_path='' as $$
  select case
    when actor_role in ('admin','md') then target_role not in ('owner','admin','md')
    else private.lower_task_role(actor_role,target_role)
  end
$$;

create function private.workspace_profile_members(wid uuid, member_ids uuid[])
returns setof uuid language sql stable set search_path='' as $$
  with recursive actor as (
    select caller.id, m.role, m.department_code, private.workspace_role(wid)='owner' as oversight
    from (select (select auth.uid()) as id) caller
    left join public.workspace_members m on m.workspace_id=wid and m.user_id=caller.id
    where caller.id is not null and private.oauth_client() is null
      and (member_ids is null or cardinality(member_ids)<=200)
      and (m.user_id is not null or private.workspace_role(wid)='owner')
  ), reports(id) as (
    select s.user_id
    from private.workspace_staff_settings s
    join actor a on s.reports_to=a.id
    join public.workspace_members m on m.workspace_id=s.workspace_id and m.user_id=s.user_id
    where s.workspace_id=wid and not a.oversight and m.role not in ('owner','admin','md')
    union
    select s.user_id
    from private.workspace_staff_settings s
    join reports r on s.reports_to=r.id
    join public.workspace_members m on m.workspace_id=s.workspace_id and m.user_id=s.user_id
    where s.workspace_id=wid and m.role not in ('owner','admin','md')
  )
  select m.user_id
  from public.workspace_members m cross join actor a
  where m.workspace_id=wid and (member_ids is null or m.user_id=any(member_ids)) and (
    a.oversight or m.user_id=a.id
    or (a.department_code=m.department_code and private.lower_profile_role(a.role,m.role))
    or m.user_id in (select r.id from reports r)
  )
$$;

drop function public.workspace_member_profiles(uuid,uuid[]);
drop function private.workspace_member_profiles(uuid,uuid[]);

create function private.workspace_member_profiles(wid uuid, member_ids uuid[])
returns table(member_id uuid, display_name text, job_title text, email text, member_role text, department_name text,
  custom_role_name text)
language sql stable security definer set search_path='' as $$
  with access as (
    select private.can_use_workspace_feature(wid,'team') or private.can_use_workspace_feature(wid,'staff') as contact,
      private.can_use_workspace_feature(wid,'tasks') as tasks
  )
  select m.user_id,
    coalesce(nullif(m.display_name,''), nullif(left(u.raw_user_meta_data->>'display_name',80),'')),
    case when a.contact then coalesce(nullif(m.job_title,''),nullif(left(u.raw_user_meta_data->>'job_title',100),'')) end,
    case when a.contact then u.email::text end,
    m.role, coalesce(d.name,m.department_code), r.name
  from private.workspace_profile_members(wid,member_ids) scoped(id)
  join public.workspace_members m on m.workspace_id=wid and m.user_id=scoped.id
  join auth.users u on u.id=m.user_id
  left join public.workspace_departments d on d.workspace_id=wid and d.code=m.department_code
  left join private.workspace_custom_roles r on r.workspace_id=wid and r.id=m.custom_role_id
  cross join access a
  where cardinality(member_ids)<=200 and (a.contact or a.tasks)
$$;

create function public.workspace_member_profiles(wid uuid, member_ids uuid[])
returns table(member_id uuid, display_name text, job_title text, email text, member_role text, department_name text,
  custom_role_name text)
language sql stable security invoker set search_path='' as $$
  select * from private.workspace_member_profiles(wid,member_ids)
$$;

create function private.workspace_member_progress(wid uuid, member uuid)
returns table(active bigint,in_review bigint,finished bigint,rated bigint,rating_points bigint)
language sql stable security definer set search_path='' as $$
  with scoped(id) as (
    select * from private.workspace_profile_members(wid,array[member])
    union
    select member where member=(select auth.uid()) and private.workspace_role(wid)='owner'
  )
  select count(*) filter(where t.status in ('backlog','todo','doing','changes')),
    count(*) filter(where t.status='review'), count(*) filter(where t.status in ('approved','done')),
    count(t.review_rating), coalesce(sum(t.review_rating),0)
  from scoped
  left join public.tasks t on t.workspace_id=wid and t.assignee=scoped.id and t.status<>'cancelled'
  where private.can_use_workspace_feature(wid,'tasks')
  group by scoped.id
$$;

create function public.workspace_member_progress(wid uuid, member uuid)
returns table(active bigint,in_review bigint,finished bigint,rated bigint,rating_points bigint)
language sql stable security invoker set search_path='' as $$
  select * from private.workspace_member_progress(wid,member)
$$;

-- Team roster scope is independent of the directory RPC used by operational
-- reporting to label people on records the caller can already see.
create function private.workspace_team_directory(wid uuid)
returns table(member_id uuid,email text,member_role text)
language sql stable security definer set search_path='' as $$
  select m.user_id,u.email::text,m.role
  from private.workspace_profile_members(wid,null) scoped(id)
  join public.workspace_members m on m.workspace_id=wid and m.user_id=scoped.id
  join auth.users u on u.id=m.user_id
  where private.can_use_workspace_feature(wid,'team')
  order by u.email,m.user_id limit 200
$$;

create function public.workspace_team_directory(wid uuid)
returns table(member_id uuid,email text,member_role text)
language sql stable security invoker set search_path='' as $$
  select * from private.workspace_team_directory(wid)
$$;

revoke all on function private.lower_profile_role(text,text), private.workspace_profile_members(uuid,uuid[]),
  private.workspace_member_profiles(uuid,uuid[]), public.workspace_member_profiles(uuid,uuid[]),
  private.workspace_member_progress(uuid,uuid), public.workspace_member_progress(uuid,uuid),
  private.workspace_team_directory(uuid), public.workspace_team_directory(uuid)
  from public,anon,authenticated;
grant execute on function private.workspace_member_profiles(uuid,uuid[]), public.workspace_member_profiles(uuid,uuid[]),
  private.workspace_member_progress(uuid,uuid), public.workspace_member_progress(uuid,uuid),
  private.workspace_team_directory(uuid), public.workspace_team_directory(uuid)
  to authenticated;
