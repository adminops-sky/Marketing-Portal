set local lock_timeout='5s';

create function private.platform_user_scope(wid uuid, needs_full boolean)
returns text language plpgsql stable set search_path='' as $$
begin
  if not private.current_account_is_approved() or private.oauth_client() is not null then raise insufficient_privilege; end if;
  if wid is null then
    if not private.is_platform_admin() then raise insufficient_privilege; end if;
    return 'super_admin';
  end if;
  if (case when needs_full then private.can_manage_workspace_feature(wid,'staff')
    else private.can_use_workspace_feature(wid,'staff') end) is not true then raise insufficient_privilege; end if;
  if private.is_platform_admin() then return 'owner'; end if;
  if private.personnel_role(wid) is distinct from 'admin' then raise insufficient_privilege; end if;
  return 'admin';
end $$;

create function private.platform_user_role(wid uuid, operator text, requested_role text, department text)
returns void language plpgsql stable set search_path='' as $$
begin
  if wid is null then
    if requested_role is distinct from 'super_admin' or department is not null then raise check_violation; end if;
    return;
  end if;
  if requested_role is null or requested_role not in ('admin','md','head','manager','lead','member','analyst','viewer')
    or (requested_role='head' and department is null) or (requested_role='md' and department is not null)
    then raise check_violation; end if;
  if operator='admin' and requested_role in ('admin','md') then raise insufficient_privilege; end if;
  if exists(select 1 from private.workspace_builtin_role_options o
    where o.workspace_id=wid and o.role_code=requested_role and o.archived) then raise sqlstate 'PT409'; end if;
  if department is not null and not exists(select 1 from public.workspace_departments d
    where d.workspace_id=wid and d.code=department) then raise foreign_key_violation; end if;
end $$;

create function private.platform_user_accounts(wid uuid)
returns table(member_id uuid,email text,display_name text,job_title text,member_role text,department_code text,
  created_at timestamptz,approval_pending boolean,editable boolean,deletable boolean,custom_role_name text)
language plpgsql stable security definer set search_path='' as $$
declare
  caller text:=private.platform_user_scope(wid,false);
  actor uuid:=(select auth.uid());
  can_manage boolean:=wid is null or private.can_manage_workspace_feature(wid,'staff');
begin
  if wid is null then
    return query select u.id,u.email::text,coalesce(left(u.raw_user_meta_data->>'display_name',80),''),
      coalesce(left(u.raw_user_meta_data->>'job_title',100),''),'super_admin'::text,null::text,u.created_at,
      not private.account_is_approved(u.id),true,u.id<>actor,null::text
      from private.platform_administrators a join auth.users u on u.id=a.user_id;
  else
    return query select d.member_id,d.email,d.display_name,d.job_title,
      case when a.user_id is not null then 'super_admin' else d.member_role end,
      d.department_code,u.created_at,not private.account_is_approved(u.id),
      can_manage and a.user_id is null and u.id<>actor and d.member_role<>'owner'
        and (caller<>'admin' or d.member_role not in ('admin','md')),
      can_manage and a.user_id is null and u.id<>actor and d.member_role<>'owner'
        and (caller<>'admin' or d.member_role not in ('admin','md')),
      r.name
    from private.staff_directory(wid) d join auth.users u on u.id=d.member_id
    join public.workspace_members m on m.workspace_id=wid and m.user_id=d.member_id
    left join private.workspace_custom_roles r on r.workspace_id=wid and r.id=m.custom_role_id
    left join private.platform_administrators a on a.user_id=d.member_id;
  end if;
end $$;

create function private.prepare_platform_user_creation(wid uuid,requested_role text,department text)
returns void language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=(select auth.uid());
  caller text:=private.platform_user_scope(wid,true);
begin
  perform private.platform_user_role(wid,caller,requested_role,department);
  if not private.consume_budget(actor,coalesce(wid,'00000000-0000-0000-0000-000000000000'::uuid),'credential')
    then raise sqlstate 'PT429'; end if;
end $$;

create function private.finish_platform_user_creation(wid uuid,member uuid,ticket uuid,requested_role text,department text)
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid:=(select auth.uid()); caller text; account auth.users%rowtype; org uuid;
begin
  perform private.platform_user_scope(wid,true);
  if wid is null then perform pg_advisory_xact_lock(hashtextextended('platform-account-management',0)); end if;

  select * into account from auth.users u where u.id=member for update;
  if not found or ticket is null or account.email_confirmed_at is null or
    account.raw_app_meta_data->'portal_account_creation' is distinct from jsonb_build_object(
      'actor',actor,'ticket',ticket,'workspace',wid,'role',requested_role,'department',department)
    then raise insufficient_privilege; end if;

  if wid is not null then
    perform pg_advisory_xact_lock(hashtextextended(wid::text,38));
    perform 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=actor for share;
  end if;
  perform 1 from private.platform_administrators a where a.user_id=actor for share;
  caller:=private.platform_user_scope(wid,true);
  perform private.platform_user_role(wid,caller,requested_role,department);

  -- A lost response may be retried with the same Auth record and ticket.
  if (wid is null and exists(select 1 from private.platform_administrators a where a.user_id=member))
    or (wid is not null and exists(select 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=member))
    then return; end if;
  if exists(select 1 from public.workspace_members m where m.user_id=member)
    or exists(select 1 from private.platform_administrators a where a.user_id=member) then raise sqlstate 'PT409'; end if;

  if private.is_platform_admin() then
    update private.account_approvals a set approved_at=statement_timestamp(),approved_by=actor
    where a.user_id=member and a.approved_at is null;
  end if;
  if wid is null then
    insert into private.platform_administrators(user_id) values(member);
  else
    select w.organization_id into strict org from public.workspaces w where w.id=wid for key share;
    insert into public.organization_members(organization_id,user_id,role) values(org,member,'member')
      on conflict(organization_id,user_id) do nothing;
    insert into public.workspace_members(workspace_id,user_id,role,department_code,display_name,job_title)
    values(wid,member,requested_role,department,coalesce(left(account.raw_user_meta_data->>'display_name',80),''),
      coalesce(left(account.raw_user_meta_data->>'job_title',100),''));
  end if;
end $$;

create function private.cancel_platform_user_creation(member uuid,ticket uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare actor uuid:=(select auth.uid()); marker jsonb;
begin
  if not private.current_account_is_approved() or private.oauth_client() is not null or ticket is null then
    raise insufficient_privilege; end if;
  select u.raw_app_meta_data->'portal_account_creation' into marker from auth.users u where u.id=member for update;
  if not found or marker->>'actor' is distinct from actor::text or marker->>'ticket' is distinct from ticket::text then return false; end if;
  perform 1 from private.account_approvals a where a.user_id=member and a.approved_at is null for update;
  if not found or exists(select 1 from public.workspace_members m where m.user_id=member)
    or exists(select 1 from private.platform_administrators a where a.user_id=member) then return false; end if;
  delete from auth.users u where u.id=member;
  return true;
end $$;

create function private.edit_platform_user(wid uuid,member uuid,member_name text,title text,requested_role text,department text)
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

-- Preserve the last approved platform operator even on the existing self-delete path.
do $$
declare definition text; updated text;
begin
  definition:=pg_get_functiondef('public.delete_own_account(uuid,text)'::regprocedure);
  updated:=replace(definition,$body$begin
  select u.email into account_email$body$,$body$begin
  if exists(select 1 from private.platform_administrators a where a.user_id=member) then
    perform pg_advisory_xact_lock(hashtextextended('platform-account-management',0));
    if not exists(select 1 from private.platform_administrators a where a.user_id<>member and private.account_is_approved(a.user_id)) then
      raise sqlstate 'PT412' using message='At least one approved Super Admin must remain';
    end if;
  end if;
  select u.email into account_email$body$);
  if updated=definition then raise exception 'Expected account deletion function'; end if;
  execute updated;
end $$;

create function private.delete_platform_user(wid uuid,member uuid,confirmation text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=(select auth.uid()); metadata jsonb;
begin
  perform private.platform_user_scope(wid,true);
  if member=actor then raise insufficient_privilege; end if;
  if wid is not null then return private.delete_staff_account(wid,member,confirmation); end if;

  perform pg_advisory_xact_lock(hashtextextended('platform-account-management',0));
  perform private.platform_user_scope(wid,true);
  select u.raw_user_meta_data into metadata from auth.users u join private.platform_administrators a on a.user_id=u.id
    where u.id=member for update of u;
  if not found then raise insufficient_privilege; end if;
  if not private.consume_budget(actor,'00000000-0000-0000-0000-000000000000','mutation') then raise sqlstate 'PT429'; end if;
  perform public.delete_own_account(member,confirmation);
  return jsonb_build_object('avatar_revision',metadata->>'avatar_revision','avatar_cleanup_revision',metadata->>'avatar_cleanup_revision');
end $$;

create function public.platform_user_accounts(wid uuid)
returns table(member_id uuid,email text,display_name text,job_title text,member_role text,department_code text,
  created_at timestamptz,approval_pending boolean,editable boolean,deletable boolean,custom_role_name text)
language sql stable security invoker set search_path='' as $$ select * from private.platform_user_accounts(wid) $$;
create function public.prepare_platform_user_creation(wid uuid,requested_role text,department text)
returns void language sql security invoker set search_path='' as $$ select private.prepare_platform_user_creation(wid,requested_role,department) $$;
create function public.finish_platform_user_creation(wid uuid,member uuid,ticket uuid,requested_role text,department text)
returns void language sql security invoker set search_path='' as $$ select private.finish_platform_user_creation(wid,member,ticket,requested_role,department) $$;
create function public.cancel_platform_user_creation(member uuid,ticket uuid)
returns boolean language sql security invoker set search_path='' as $$ select private.cancel_platform_user_creation(member,ticket) $$;
create function public.edit_platform_user(wid uuid,member uuid,member_name text,title text,requested_role text,department text)
returns void language sql security invoker set search_path='' as $$ select private.edit_platform_user(wid,member,member_name,title,requested_role,department) $$;
create function public.delete_platform_user(wid uuid,member uuid,confirmation text)
returns jsonb language sql security invoker set search_path='' as $$ select private.delete_platform_user(wid,member,confirmation) $$;

revoke all on function private.platform_user_scope(uuid,boolean),private.platform_user_role(uuid,text,text,text),
  private.platform_user_accounts(uuid),public.platform_user_accounts(uuid),
  private.prepare_platform_user_creation(uuid,text,text),public.prepare_platform_user_creation(uuid,text,text),
  private.finish_platform_user_creation(uuid,uuid,uuid,text,text),public.finish_platform_user_creation(uuid,uuid,uuid,text,text),
  private.cancel_platform_user_creation(uuid,uuid),public.cancel_platform_user_creation(uuid,uuid),
  private.edit_platform_user(uuid,uuid,text,text,text,text),public.edit_platform_user(uuid,uuid,text,text,text,text),
  private.delete_platform_user(uuid,uuid,text),public.delete_platform_user(uuid,uuid,text)
  from public,anon,authenticated,service_role;
grant execute on function private.platform_user_accounts(uuid),public.platform_user_accounts(uuid),
  private.prepare_platform_user_creation(uuid,text,text),public.prepare_platform_user_creation(uuid,text,text),
  private.finish_platform_user_creation(uuid,uuid,uuid,text,text),public.finish_platform_user_creation(uuid,uuid,uuid,text,text),
  private.cancel_platform_user_creation(uuid,uuid),public.cancel_platform_user_creation(uuid,uuid),
  private.edit_platform_user(uuid,uuid,text,text,text,text),public.edit_platform_user(uuid,uuid,text,text,text,text),
  private.delete_platform_user(uuid,uuid,text),public.delete_platform_user(uuid,uuid,text) to authenticated;

notify pgrst,'reload schema';
