set local lock_timeout = '5s';

alter table public.workspace_members add constraint privileged_workspace_role_department
  check (role not in ('admin','md') or department_code is null);

-- Older invitation forms can still submit a department for a workspace Admin.
do $migration$
declare
  issuer text := pg_get_functiondef('private.issue_staff_invitation(uuid,text,text,text,text,text,uuid,boolean)'::regprocedure);
  issuer_check constant text := '  if normalized_email is null';
  redemption text := pg_get_functiondef('public.redeem_workspace_invite(text)'::regprocedure);
  membership_values constant text :=
    'values(invitation.workspace_id,actor,invitation.member_role,invitation.department_code,invitation.display_name,invitation.job_title)';
begin
  if strpos(issuer,issuer_check)=0 or strpos(redemption,membership_values)=0 then
    raise exception 'Expected legacy staff invitation definitions';
  end if;

  execute replace(issuer,issuer_check,
    '  if invite_role=''admin'' then department:=null; end if;' || chr(10) || issuer_check);

  -- Keep the historical invitation row and discard its department when granting privileged membership.
  execute replace(redemption,membership_values,
    $body$values(invitation.workspace_id,actor,invitation.member_role,
        case when invitation.member_role in ('admin','md') or invitation.grants_platform_admin
          then null else invitation.department_code end,invitation.display_name,invitation.job_title)$body$);
end $migration$;

-- Historical and already-issued invitations retain their recorded role and department.
create function private.check_privileged_invite_department()
returns trigger language plpgsql set search_path='' as $$
begin
  if new.department_code is not null and (new.grants_platform_admin or new.member_role in ('admin','md')) then
    raise check_violation using message='This invitation role cannot have a department';
  end if;
  return new;
end $$;
revoke all on function private.check_privileged_invite_department() from public,anon,authenticated,service_role;
create trigger check_privileged_invite_department before insert or update of department_code,member_role,grants_platform_admin
  on private.workspace_invites for each row execute function private.check_privileged_invite_department();

create function private.check_platform_member_department()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.department_code is not null and exists(
    select 1 from private.platform_administrators where user_id=new.user_id
  ) then
    raise check_violation using message='Super Admin cannot have a department';
  end if;
  return new;
end $$;
revoke all on function private.check_platform_member_department() from public,anon,authenticated,service_role;
create trigger check_platform_member_department before insert or update of department_code,user_id
  on public.workspace_members for each row execute function private.check_platform_member_department();

create function private.clear_platform_member_departments()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  update public.workspace_members set department_code=null
  where user_id=new.user_id and department_code is not null;
  update private.workspace_staff_settings s set reports_to=null
  where s.user_id=new.user_id and s.reports_to is not null and not private.is_platform_admin_actor(s.reports_to);
  return new;
end $$;
revoke all on function private.clear_platform_member_departments() from public,anon,authenticated,service_role;
create trigger clear_platform_member_departments after insert on private.platform_administrators
  for each row execute function private.clear_platform_member_departments();

create or replace function private.eligible_staff_supervisor(wid uuid,supervisor uuid,report_role text)
returns boolean language sql stable set search_path='' as $$
  select supervisor is null or exists(
    select 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=supervisor
      and private.account_is_approved(m.user_id)
      and case
        when report_role='super_admin' then private.is_platform_admin_actor(m.user_id)
        when report_role='md' then m.role in ('owner','admin')
        else m.role in ('owner','admin','md','head','manager','lead')
          or private.is_platform_admin_actor(m.user_id)
      end
  )
$$;

create or replace function private.check_reporting_manager()
returns trigger language plpgsql security definer set search_path='' as $$
declare report_role text;
begin
  if new.reports_to is null or (tg_op='UPDATE' and old.reports_to is not distinct from new.reports_to) then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended(new.workspace_id::text,38));
  if exists(select 1 from private.reporting_descendants(new.workspace_id,new.user_id) where id=new.reports_to)
    then raise check_violation using message='A reporting relationship cannot create a cycle'; end if;
  if tg_op='INSERT' and exists(
    select 1 from private.workspace_staff_settings s where s.workspace_id=new.workspace_id
      and s.user_id=new.user_id and s.reports_to=new.reports_to
  ) then return new; end if;
  select case when private.is_platform_admin_actor(m.user_id) then 'super_admin' else m.role end into report_role
  from public.workspace_members m where m.workspace_id=new.workspace_id and m.user_id=new.user_id;
  if not private.eligible_staff_supervisor(new.workspace_id,new.reports_to,report_role)
    then raise foreign_key_violation; end if;
  return new;
end $$;

create or replace function private.can_set_reporting_line(wid uuid,member uuid)
returns boolean language sql stable set search_path='' as $$
  select private.current_account_is_approved() and private.can_manage_workspace_feature(wid,'staff')
    and (not private.is_platform_admin_actor(member) or private.is_platform_admin()) and exists(
    select 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=member
      and (private.personnel_role(wid)='owner' or (private.personnel_role(wid)='admin' and m.role not in ('owner','admin','md')))
  )
$$;

create or replace function private.staff_manager_choices(wid uuid)
returns table(member_id uuid,display_name text,member_role text,department_code text)
language sql stable security definer set search_path='' as $$
  select m.user_id,coalesce(nullif(m.display_name,''),nullif(left(u.raw_user_meta_data->>'display_name',80),''),u.email::text,'Workspace member'),
    case when private.is_platform_admin_actor(m.user_id) then 'super_admin' else m.role end,m.department_code
  from public.workspace_members m join auth.users u on u.id=m.user_id
  where m.workspace_id=wid and private.current_account_is_approved() and private.can_manage_member_role(wid,auth.uid(),'member')
    and private.eligible_staff_supervisor(wid,m.user_id,'member')
  order by 2,1
$$;

create or replace function private.staff_reporting_options(wid uuid,members uuid[])
returns table(member_id uuid,options jsonb)
language plpgsql stable security definer set search_path='' as $$
begin
  if not private.current_account_is_approved() or coalesce(private.personnel_role(wid),'') not in ('owner','admin')
    or private.can_manage_workspace_feature(wid,'staff') is not true then raise insufficient_privilege; end if;
  if members is null or cardinality(members)>50 then raise invalid_parameter_value; end if;
  return query
    with directory as materialized (select * from private.staff_manager_choices(wid))
    select m.user_id,coalesce((
      select jsonb_agg(jsonb_build_object('value',d.member_id,'label',d.display_name) order by d.display_name,d.member_id)
      from directory d
      where private.eligible_staff_supervisor(wid,d.member_id,
        case when private.is_platform_admin_actor(m.user_id) then 'super_admin' else m.role end)
        and not exists(select 1 from private.reporting_descendants(wid,m.user_id) r where r.id=d.member_id)
    ),'[]'::jsonb)
    from public.workspace_members m
    where m.workspace_id=wid and m.user_id=any(members) and private.can_set_reporting_line(wid,m.user_id);
end $$;
