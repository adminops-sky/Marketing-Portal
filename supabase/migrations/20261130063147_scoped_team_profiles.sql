create function private.workspace_member_profiles(wid uuid, member_ids uuid[])
returns table(member_id uuid, display_name text, job_title text, email text, member_role text, department_name text)
language sql stable security definer set search_path='' as $$
  with recursive actor as (
    select m.user_id, m.role, m.department_code,
      (private.can_use_workspace_feature(wid,'team') or private.can_use_workspace_feature(wid,'staff')) as contact
    from public.workspace_members m
    where m.workspace_id=wid and m.user_id=(select auth.uid()) and cardinality(member_ids)<=200
      and private.oauth_client() is null
      and (private.can_use_workspace_feature(wid,'team') or private.can_use_workspace_feature(wid,'tasks')
        or private.can_use_workspace_feature(wid,'staff'))
  ), reports(id) as (
    select s.user_id from private.workspace_staff_settings s join actor a on s.reports_to=a.user_id
      where s.workspace_id=wid
    union
    select s.user_id from private.workspace_staff_settings s join reports r on s.reports_to=r.id
      where s.workspace_id=wid
  )
  select m.user_id,
    coalesce(nullif(m.display_name,''), nullif(left(u.raw_user_meta_data->>'display_name',80),'')),
    case when a.contact then coalesce(nullif(m.job_title,''),nullif(left(u.raw_user_meta_data->>'job_title',100),'')) end,
    case when a.contact then u.email::text end,
    m.role, coalesce(d.name,m.department_code)
  from public.workspace_members m
  join auth.users u on u.id=m.user_id
  left join public.workspace_departments d on d.workspace_id=wid and d.code=m.department_code
  cross join actor a
  where m.workspace_id=wid and m.user_id=any(member_ids) and (
    m.user_id=a.user_id
    or (a.role='owner' and m.role<>'owner')
    or (a.role='admin' and m.role not in ('owner','admin'))
    or (a.role='md' and m.role not in ('owner','admin','md'))
    or (a.role in ('head','manager','lead') and a.department_code=m.department_code
      and private.lower_task_role(a.role,m.role))
    or (m.role not in ('owner','admin','md') and m.user_id in (select r.id from reports r))
  )
$$;

create function public.workspace_member_profiles(wid uuid, member_ids uuid[])
returns table(member_id uuid, display_name text, job_title text, email text, member_role text, department_name text)
language sql stable security invoker set search_path='' as $$
  select * from private.workspace_member_profiles(wid,member_ids)
$$;

revoke all on function private.workspace_member_profiles(uuid,uuid[]), public.workspace_member_profiles(uuid,uuid[])
  from public,anon,authenticated;
grant execute on function private.workspace_member_profiles(uuid,uuid[]), public.workspace_member_profiles(uuid,uuid[])
  to authenticated;
