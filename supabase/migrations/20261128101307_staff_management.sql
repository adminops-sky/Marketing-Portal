alter table private.workspace_invites add column email_requested_at timestamptz;

-- Keep the legacy role and invitation RPCs aligned with the staff admin boundary.
create or replace function private.personnel_role(wid uuid)
returns text language sql stable security definer set search_path='' as $$
  select role from public.workspace_members where workspace_id=wid and user_id=(select auth.uid())
    and role in ('owner','admin') and private.oauth_client() is null
$$;

-- Managing directors retain their existing department-only assignment permission.
create or replace function public.set_member_department(wid uuid,member uuid,department text)
returns void language plpgsql security definer set search_path='' as $$
declare caller_role text; target_role text;
begin
  select role into caller_role from public.workspace_members where workspace_id=wid and user_id=(select auth.uid());
  if private.oauth_client() is not null or coalesce(caller_role,'') not in ('owner','admin','md') then raise insufficient_privilege; end if;
  select role into target_role from public.workspace_members where workspace_id=wid and user_id=member for update;
  if not found or (caller_role<>'owner' and target_role in ('owner','admin')) then raise insufficient_privilege; end if;
  if department is not null and (target_role='md' or not exists (
    select 1 from public.workspace_departments d where d.workspace_id=wid and d.code=department
  )) then raise check_violation using message='Invalid department'; end if;
  if not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429'; end if;
  update public.workspace_members set department_code=department where workspace_id=wid and user_id=member;
end $$;

create function private.staff_directory(wid uuid)
returns table(member_id uuid,email text,member_role text,department_code text,display_name text,job_title text,avatar_revision text)
language plpgsql stable security definer set search_path='' as $$
begin
  if coalesce(private.personnel_role(wid),'') not in ('owner','admin') then raise insufficient_privilege; end if;
  return query
    select m.user_id,u.email::text,m.role,m.department_code,
      coalesce(nullif(m.display_name,''),left(u.raw_user_meta_data->>'display_name',80),''),
      coalesce(nullif(m.job_title,''),left(u.raw_user_meta_data->>'job_title',100),''),
      case when u.raw_user_meta_data->>'avatar_revision' ~ '^[a-fA-F0-9-]{36}$'
        then u.raw_user_meta_data->>'avatar_revision' end
    from public.workspace_members m join auth.users u on u.id=m.user_id
    where m.workspace_id=wid;
end $$;

create function private.update_staff_access(wid uuid, member uuid, requested_role text, department text)
returns void language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  caller_role text := private.personnel_role(wid);
  target_role text;
begin
  if coalesce(caller_role,'') not in ('owner','admin') or member=actor then raise insufficient_privilege; end if;
  if requested_role is null or requested_role not in ('owner','admin','md','head','manager','lead','member','analyst','viewer')
    or (requested_role='head' and department is null) or (requested_role='md' and department is not null) then
    raise check_violation using message='Invalid role or department';
  end if;
  -- Serialize staff access edits in a workspace, then recheck both memberships under row locks.
  perform pg_advisory_xact_lock(hashtextextended(wid::text,38));
  perform 1 from public.workspace_members m where m.workspace_id=wid and m.user_id in (actor,member)
    order by m.user_id for update;
  caller_role := private.personnel_role(wid);
  select m.role into target_role from public.workspace_members m where m.workspace_id=wid and m.user_id=member;
  if coalesce(caller_role,'') not in ('owner','admin') or target_role is null or
    (caller_role='admin' and (requested_role in ('owner','admin','md') or target_role in ('owner','admin','md'))) then
    raise insufficient_privilege;
  end if;
  -- The actor cannot change their own role. Any ownership edit therefore leaves the caller as owner.
  if not private.consume_budget(actor,wid,'mutation') then raise sqlstate 'PT429'; end if;
  update public.workspace_members set role=requested_role,department_code=department
    where workspace_id=wid and user_id=member;
end $$;

create function private.create_staff_email_invite(wid uuid,invite_email text,invite_role text,department text,
  invite_name text,invite_title text)
returns text language plpgsql security definer set search_path='' as $$
declare
  normalized_email text := lower(trim(invite_email));
  code text;
begin
  if coalesce(private.personnel_role(wid),'') not in ('owner','admin') then raise insufficient_privilege; end if;
  if normalized_email is null or length(normalized_email)>254 then raise check_violation; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text||':'||normalized_email,30));
  if exists(select 1 from private.workspace_invites i where i.workspace_id=wid and i.email=normalized_email
    and i.email_requested_at>statement_timestamp()-interval '1 minute') then
    raise sqlstate 'PT429' using message='Invitation resend is rate limited';
  end if;
  if coalesce(private.personnel_role(wid),'') not in ('owner','admin') then raise insufficient_privilege; end if;
  code := public.create_workspace_person_invite(wid,normalized_email,invite_role,department,invite_name,invite_title);
  update private.workspace_invites set email_requested_at=statement_timestamp()
    where digest=sha256(convert_to(code,'UTF8'));
  return code;
end $$;

create function private.staff_invitation_status(wid uuid)
returns table(email text,display_name text,member_role text,department_code text,status text,updated_at timestamptz)
language plpgsql stable security definer set search_path='' as $$
begin
  if coalesce(private.personnel_role(wid),'') not in ('owner','admin') then raise insufficient_privilege; end if;
  return query
    select latest.email,latest.display_name,latest.member_role,latest.department_code,
      case when latest.consumed_at is null then 'pending' else 'accepted' end,latest.event_at
    from (
      select distinct on (i.email) i.email,i.display_name,i.member_role,i.department_code,i.consumed_at,
        coalesce(i.consumed_at,i.expires_at-interval '48 hours') as event_at
      from private.workspace_invites i
      where i.workspace_id=wid and (i.expires_at>statement_timestamp() or i.consumed_at is not null)
      order by i.email,i.expires_at desc,i.digest
    ) latest
    order by latest.event_at desc,latest.email
    limit 100;
end $$;

create function public.staff_directory(wid uuid)
returns table(member_id uuid,email text,member_role text,department_code text,display_name text,job_title text,avatar_revision text)
language sql stable security invoker set search_path='' as $$
  select * from private.staff_directory(wid)
$$;

create function public.update_staff_access(wid uuid,member uuid,requested_role text,department text)
returns void language sql security invoker set search_path='' as $$
  select private.update_staff_access(wid,member,requested_role,department)
$$;

create function public.create_staff_email_invite(wid uuid,invite_email text,invite_role text,department text,
  invite_name text,invite_title text)
returns text language sql security invoker set search_path='' as $$
  select private.create_staff_email_invite(wid,invite_email,invite_role,department,invite_name,invite_title)
$$;

create function public.staff_invitation_status(wid uuid)
returns table(email text,display_name text,member_role text,department_code text,status text,updated_at timestamptz)
language sql stable security invoker set search_path='' as $$
  select * from private.staff_invitation_status(wid)
$$;

revoke all on function private.staff_directory(uuid),private.update_staff_access(uuid,uuid,text,text),
  private.create_staff_email_invite(uuid,text,text,text,text,text),private.staff_invitation_status(uuid) from public,anon;
grant execute on function private.staff_directory(uuid),private.update_staff_access(uuid,uuid,text,text),
  private.create_staff_email_invite(uuid,text,text,text,text,text),private.staff_invitation_status(uuid) to authenticated;

revoke all on function public.staff_directory(uuid),public.update_staff_access(uuid,uuid,text,text),
  public.create_staff_email_invite(uuid,text,text,text,text,text),public.staff_invitation_status(uuid) from public,anon;
grant execute on function public.staff_directory(uuid),public.update_staff_access(uuid,uuid,text,text),
  public.create_staff_email_invite(uuid,text,text,text,text,text),public.staff_invitation_status(uuid) to authenticated;
