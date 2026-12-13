set local lock_timeout='5s';

create or replace function private.workspace_member_profiles(wid uuid, member_ids uuid[])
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
    case when private.is_platform_admin_actor(m.user_id) then 'super_admin' else m.role end,
    coalesce(d.name,m.department_code), r.name
  from private.workspace_profile_members(wid,member_ids) scoped(id)
  join public.workspace_members m on m.workspace_id=wid and m.user_id=scoped.id
  join auth.users u on u.id=m.user_id
  left join public.workspace_departments d on d.workspace_id=wid and d.code=m.department_code
  left join private.workspace_custom_roles r on r.workspace_id=wid and r.id=m.custom_role_id
  cross join access a
  where cardinality(member_ids)<=200 and (a.contact or a.tasks)
$$;

create or replace function private.can_edit_workspace_features(wid uuid,target uuid)
returns boolean language sql stable set search_path='' as $$
  select target is distinct from (select auth.uid())
    and private.current_account_is_approved() and private.can_manage_workspace_feature(wid,'staff')
    and not private.is_platform_admin_actor(target)
    and exists (
      select 1 from public.workspace_members m
      where m.workspace_id=wid and m.user_id=target and m.role<>'owner' and m.custom_role_id is null
        and (
          private.is_platform_admin() or exists (
            select 1 from public.workspace_members a
            where a.workspace_id=wid and a.user_id=(select auth.uid())
              and (a.role='owner' or (a.role='admin' and m.role not in ('admin','md')))
          )
        )
    )
$$;

create or replace function private.update_staff_access(wid uuid,member uuid,requested_role text,department text)
returns void language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=(select auth.uid()); caller_role text:=private.personnel_role(wid);
  target public.workspace_members;
  revokes_timer boolean;
begin
  if coalesce(caller_role,'') not in ('owner','admin') or member=actor or requested_role='owner'
    or private.current_account_is_approved() is not true or private.can_manage_workspace_feature(wid,'staff') is not true
    then raise insufficient_privilege; end if;
  if requested_role='super_admin' then
    if not private.is_platform_admin() or department is not null then raise insufficient_privilege; end if;
    perform pg_advisory_xact_lock(hashtextextended('platform-account-management',0));
    perform pg_advisory_xact_lock(hashtextextended(wid::text,38));
    perform private.platform_user_scope(wid,true);
    if not private.is_platform_admin() or not private.account_is_approved(member) then raise insufficient_privilege; end if;
    perform 1 from public.workspace_members m join auth.users u on u.id=m.user_id
      where m.workspace_id=wid and m.user_id=member and m.role<>'owner'
        and u.email_confirmed_at is not null and (u.invited_at is null or coalesce(u.encrypted_password,'')<>'')
      for update of m;
    if not found or private.is_platform_admin_actor(member) then raise insufficient_privilege; end if;
    if not private.consume_budget(actor,wid,'mutation') then raise sqlstate 'PT429'; end if;
    insert into private.platform_administrators(user_id) values(member);
    insert into private.user_events(event_group,event_code,actor_id,subject_id,workspace_id)
      values('account','platform_access_granted',actor,member,wid);
    return;
  end if;
  if requested_role is null or requested_role not in ('admin','md','head','manager','lead','member','analyst','viewer')
    or (requested_role='head' and department is null) or (requested_role='md' and department is not null) then
    raise check_violation using message='Invalid role or department';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,38));
  revokes_timer:=requested_role in ('viewer','md') and exists (
    select 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=member and m.custom_role_id is not null
  );
  if revokes_timer then perform pg_advisory_xact_lock(hashtextextended(member::text,5)); end if;
  perform 1 from public.workspace_members m where m.workspace_id=wid and m.user_id in (actor,member)
    order by m.user_id for update;
  caller_role:=private.personnel_role(wid);
  select * into target from public.workspace_members m where m.workspace_id=wid and m.user_id=member;
  if coalesce(caller_role,'') not in ('owner','admin') or target.user_id is null or target.role='owner'
    or private.can_manage_workspace_feature(wid,'staff') is not true or private.is_platform_admin_actor(member)
    or (target.custom_role_id is not null and caller_role<>'owner')
    or (caller_role='admin' and (requested_role in ('admin','md') or target.role in ('owner','admin','md'))) then
    raise insufficient_privilege;
  end if;
  if not private.consume_budget(actor,wid,'mutation') then raise sqlstate 'PT429'; end if;
  if revokes_timer then perform private.stop_custom_role_timers(wid,array[member]); end if;
  update public.workspace_members m set role=requested_role,department_code=department,custom_role_id=null,
    access_level=case when revokes_timer then 'view' else m.access_level end
  where m.workspace_id=wid and m.user_id=member;
end $$;

create or replace function private.edit_platform_user(wid uuid,member uuid,member_name text,title text,requested_role text,department text)
returns void language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=(select auth.uid());
  caller text:=private.platform_user_scope(wid,true);
  label text:=btrim(member_name);
  job text:=btrim(title);
  target public.workspace_members;
begin
  if label is null or length(label) not between 1 and 80 or job is null or length(job)>100 then raise check_violation; end if;
  if wid is null then
    perform pg_advisory_xact_lock(hashtextextended('platform-account-management',0));
    perform private.platform_user_scope(wid,true);
    if not exists(select 1 from private.platform_administrators a where a.user_id=member) then raise insufficient_privilege; end if;
    if not private.consume_budget(actor,'00000000-0000-0000-0000-000000000000','mutation') then raise sqlstate 'PT429'; end if;
    update auth.users u set raw_user_meta_data=coalesce(u.raw_user_meta_data,'{}'::jsonb)||
      jsonb_build_object('display_name',label,'job_title',job) where u.id=member;
    return;
  end if;
  if member=actor then raise insufficient_privilege; end if;
  if requested_role='super_admin' then
    perform private.update_staff_access(wid,member,requested_role,department);
    update public.workspace_members m set display_name=label,job_title=job
      where m.workspace_id=wid and m.user_id=member;
    return;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,38));
  perform 1 from public.workspace_members m where m.workspace_id=wid and m.user_id in (actor,member) order by m.user_id for update;
  caller:=private.platform_user_scope(wid,true);
  select m.* into target from public.workspace_members m where m.workspace_id=wid and m.user_id=member;
  if not found or target.role='owner' or (caller='admin' and target.role in ('admin','md'))
    or exists(select 1 from private.platform_administrators a where a.user_id=member) then raise insufficient_privilege; end if;

  if requested_role is not null and (requested_role,department) is distinct from (target.role,target.department_code) then
    if target.custom_role_id is not null then raise check_violation; end if;
    perform private.platform_user_role(wid,caller,requested_role,department);
    perform private.update_staff_access(wid,member,requested_role,department);
  elsif not private.consume_budget(actor,wid,'mutation') then raise sqlstate 'PT429';
  end if;
  update public.workspace_members m set display_name=label,job_title=job
    where m.workspace_id=wid and m.user_id=member;
end $$;

create or replace function private.enforce_workspace_builtin_role()
returns trigger language plpgsql security definer set search_path='' as $$
declare selected_role text;
begin
  if tg_table_name='workspace_members' then
    if new.custom_role_id is not null or new.role='owner' then return new; end if;
    if tg_op='UPDATE' then
      if old.role=new.role and old.custom_role_id is null then return new; end if;
      -- Revocation must still work when Member is archived for manual assignment.
      if new.role='member' and private.is_platform_admin() and private.is_platform_admin_actor(new.user_id)
        and exists(select 1 from private.member_lifecycle_transactions t
          where t.transaction_id=txid_current() and t.actor_id=auth.uid()) then return new; end if;
      -- A department's previous head falls back to Member when another head is assigned.
      if pg_trigger_depth()>1 and old.role='head' and new.role='member' then return new; end if;
    end if;
    selected_role:=new.role;
  else
    selected_role:=new.member_role;
  end if;

  perform pg_advisory_xact_lock(hashtextextended(new.workspace_id::text||':'||selected_role,38));
  if exists(
    select 1 from private.workspace_builtin_role_options o where o.workspace_id=new.workspace_id
      and o.role_code=selected_role and o.archived
  ) then
    raise sqlstate 'PT409' using message='This workspace role is archived';
  end if;
  return new;
end $$;

create or replace function private.revoke_platform_administrator(member uuid,confirmation text)
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); account_email text; made_guard boolean;
begin
  if not private.is_platform_admin() or actor=member then raise insufficient_privilege; end if;
  perform pg_advisory_xact_lock(hashtextextended('platform-account-management',0));
  if not private.is_platform_admin() or not private.current_account_is_approved() then raise insufficient_privilege; end if;
  select u.email into account_email from private.platform_administrators a join auth.users u on u.id=a.user_id
    where a.user_id=member for update of a;
  if not found then raise no_data_found; end if;
  if lower(trim(confirmation)) is distinct from lower(account_email) then raise check_violation; end if;
  if not exists(select 1 from private.platform_administrators a where a.user_id<>member and private.account_is_approved(a.user_id))
    then raise sqlstate 'PT412'; end if;
  if not private.consume_budget(actor,'00000000-0000-0000-0000-000000000000','mutation') then raise sqlstate 'PT429'; end if;
  -- Keep ownership and sign-in intact. Reset all ordinary memberships to their role defaults.
  insert into private.member_lifecycle_transactions(transaction_id,actor_id) values(txid_current(),actor)
    on conflict do nothing returning true into made_guard;
  update private.workspace_invites i set cancelled_at=statement_timestamp(),cancelled_by=actor,expires_at=statement_timestamp()
    where i.email=lower(account_email) and i.grants_platform_admin and i.consumed_at is null
      and i.cancelled_at is null and i.expires_at>statement_timestamp();
  perform 1 from public.workspace_members m where m.user_id=member order by m.workspace_id for update;
  delete from private.workspace_feature_overrides o using public.workspace_members m
    where m.user_id=member and m.role<>'owner' and o.workspace_id=m.workspace_id and o.user_id=m.user_id;
  delete from private.workspace_member_section_levels s using public.workspace_members m
    where m.user_id=member and m.role<>'owner' and s.workspace_id=m.workspace_id and s.user_id=m.user_id;
  update public.workspace_members m set role='member',custom_role_id=null,access_level=default
    where m.user_id=member and m.role<>'owner';
  if made_guard then delete from private.member_lifecycle_transactions where transaction_id=txid_current(); end if;
  delete from private.platform_administrators a where a.user_id=member;
  insert into private.user_events(event_group,event_code,actor_id,subject_id)
    values('account','platform_access_revoked',actor,member);
end $$;

-- Both legacy Team editors ultimately call this function.
create or replace function public.update_workspace_person(wid uuid, member uuid, requested_role text, department text, display_name text, job_title text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if requested_role='super_admin' or exists(select 1 from public.workspace_members m
    where m.workspace_id=wid and m.user_id=member and m.custom_role_id is not null) then raise insufficient_privilege; end if;
  perform private.update_staff_access(wid,member,requested_role,case when requested_role='md' then null else department end);
  update public.workspace_members m set display_name=trim(coalesce(update_workspace_person.display_name,'')),
    job_title=trim(coalesce(update_workspace_person.job_title,''))
    where m.workspace_id=wid and m.user_id=member;
end $$;

create or replace function private.assign_workspace_custom_role(wid uuid,member uuid,custom_role uuid,department text)
returns void language plpgsql security definer set search_path='' as $$
declare assigned_role private.workspace_custom_roles; target_role text;
begin
  perform private.authorize_workspace_custom_role_change(wid);
  if member is null or member=(select auth.uid()) then raise insufficient_privilege; end if;
  select * into assigned_role from private.workspace_custom_roles r where r.workspace_id=wid and r.id=custom_role;
  if not found then raise foreign_key_violation; end if;
  if assigned_role.access_level='view' or not ('time'=any(assigned_role.features)) then
    perform pg_advisory_xact_lock(hashtextextended(member::text,5));
  end if;
  select m.role into target_role from public.workspace_members m where m.workspace_id=wid and m.user_id=member for update;
  if not found or target_role='owner' or private.is_platform_admin_actor(member)
    or private.current_account_is_approved() is not true or private.can_manage_workspace_feature(wid,'staff') is not true
    then raise insufficient_privilege; end if;
  if assigned_role.access_level='view' or not ('time'=any(assigned_role.features)) then
    perform private.stop_custom_role_timers(wid,array[member]);
  end if;

  update public.workspace_members m set role=private.workspace_custom_base_role(assigned_role.access_level),
    access_level=assigned_role.access_level,
    custom_role_id=assigned_role.id,department_code=department where m.workspace_id=wid and m.user_id=member;
  delete from private.workspace_feature_overrides o where o.workspace_id=wid and o.user_id=member;
end $$;

create or replace function public.set_member_department(wid uuid,member uuid,department text)
returns void language plpgsql security definer set search_path='' as $$
declare caller_role text; target_role text;
begin
  if private.oauth_client() is not null or not private.current_account_is_approved() or member=auth.uid()
    then raise insufficient_privilege; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,38));
  perform 1 from public.workspace_members m where m.workspace_id=wid and m.user_id in (auth.uid(),member)
    order by m.user_id for update;
  select case when private.is_platform_admin() then 'owner' else
    (select m.role from public.workspace_members m where m.workspace_id=wid and m.user_id=auth.uid()) end into caller_role;
  select m.role into target_role from public.workspace_members m where m.workspace_id=wid and m.user_id=member;
  if not found or coalesce(caller_role,'') not in ('owner','admin','md')
    or private.can_manage_workspace_feature(wid,case when caller_role='md' then 'team' else 'staff' end) is not true
    or private.is_platform_admin_actor(member) or target_role in ('owner','md')
    or (target_role='admin' and caller_role<>'owner') then raise insufficient_privilege; end if;
  if (target_role='head' and department is null) or (department is not null and not exists (
    select 1 from public.workspace_departments d where d.workspace_id=wid and d.code=department
  )) then raise check_violation using message='Invalid department'; end if;
  if not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429'; end if;
  update public.workspace_members set department_code=department where workspace_id=wid and user_id=member;
end $$;
