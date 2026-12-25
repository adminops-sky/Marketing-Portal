set local lock_timeout='5s';

-- Administrator duties describe work in this workspace. They must never write
-- workspace_members, platform_administrators or effective permission overrides.
create table private.workspace_admin_duties (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  builtin_role text check (builtin_role in ('md','head','manager','lead','member','analyst','viewer')),
  custom_role uuid,
  primary key(workspace_id,user_id),
  foreign key(workspace_id,custom_role) references private.workspace_custom_roles(workspace_id,id),
  check (num_nonnulls(builtin_role,custom_role)<=1)
);
create index workspace_admin_duties_user on private.workspace_admin_duties(user_id);
create table private.workspace_admin_groups (
  workspace_id uuid not null,
  user_id uuid not null,
  group_id uuid not null,
  primary key(workspace_id,user_id,group_id),
  foreign key(workspace_id,user_id) references private.workspace_admin_duties(workspace_id,user_id) on delete cascade,
  foreign key(workspace_id,group_id) references private.permission_groups(workspace_id,id) on delete cascade
);
create index workspace_admin_groups_roster on private.workspace_admin_groups(workspace_id,group_id);
alter table private.workspace_admin_duties enable row level security;
alter table private.workspace_admin_groups enable row level security;
revoke all on private.workspace_admin_duties, private.workspace_admin_groups from public,anon,authenticated,service_role;

-- Clear duties on removal or demotion, including when a non-member loses
-- platform access. Assignments cannot follow someone to another workspace.
create function private.clear_workspace_admin_duties() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_table_name='platform_administrators' then
    delete from private.workspace_admin_duties where user_id=old.user_id;
    delete from private.crm_admin_duties where user_id=old.user_id;
  elsif old.role='admin' and not exists(select from private.platform_administrators where user_id=old.user_id) then
    delete from private.workspace_admin_duties where workspace_id=old.workspace_id and user_id=old.user_id;
    delete from private.crm_admin_duties where workspace_id=old.workspace_id and user_id=old.user_id;
  end if;
  return null;
end $$;
revoke all on function private.clear_workspace_admin_duties() from public,anon,authenticated,service_role;
create trigger clear_platform_duties after delete on private.platform_administrators
  for each row execute function private.clear_workspace_admin_duties();
create trigger clear_departing_admin_duties after delete on public.workspace_members
  for each row execute function private.clear_workspace_admin_duties();
create trigger clear_changed_admin_duties after update of role,workspace_id on public.workspace_members
  for each row when ((old.role,old.workspace_id) is distinct from (new.role,new.workspace_id))
  execute function private.clear_workspace_admin_duties();

-- Restore visibility for approved Admins without turning a hidden section
-- into write access. Explicit access levels and action restrictions still apply.
do $migration$
declare body text:=pg_get_functiondef('private.section_decision(uuid,uuid,text,uuid[])'::regprocedure);
  anchor constant text:='  if feature_name not in (''staff'',''integrations'') then';
begin
  if strpos(body,anchor)=0 then raise exception 'Unknown section decision'; end if;
  execute replace(body,anchor,$policy$
  if feature_name=any(private.workspace_feature_names()) and exists (
    select from public.workspace_members m where m.workspace_id=wid and m.user_id=actor
      and m.role='admin' and m.custom_role_id is null
  ) then
    if not allowed then access_level:='view'; end if;
    allowed:=true;
    source:='Workspace administrator';
    return next;
    return;
  end if;
$policy$||anchor);
end $migration$;

create or replace function private.permission_group_manager(wid uuid,actor uuid)
returns boolean language sql stable set search_path='' as $$
  select private.oauth_client() is null and private.account_is_approved(actor)
    and (actor is distinct from auth.uid() or private.current_account_is_approved())
    and (private.is_platform_admin_actor(actor) or exists(select 1 from public.workspace_members m
      where m.workspace_id=wid and m.user_id=actor and m.role in ('owner','admin') and m.custom_role_id is null))
    and private.workspace_feature_write_for(wid,actor,'staff') and private.member_section_level(wid,actor,'staff')='full'
$$;

create or replace function private.authorize_workspace_custom_role_change(wid uuid)
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid();
begin
  if private.permission_group_manager(wid,actor) is not true then raise insufficient_privilege; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,38));
  perform 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=actor for share;
  if private.permission_group_manager(wid,actor) is not true then raise insufficient_privilege; end if;
  if not private.consume_budget(actor,wid,'mutation') then raise sqlstate 'PT429'; end if;
end $$;

-- The built-in Admin role is editable only by platform administrators.
-- Workspace owners retain their existing custom role and role naming powers.
create function private.may_configure_builtin(wid uuid,builtin_role text)
returns boolean language sql stable set search_path='' as $$
  select private.permission_group_manager(wid,auth.uid()) and
    (private.is_platform_admin() or (private.workspace_role(wid)='admin' and builtin_role not in ('owner','admin')))
$$;
revoke all on function private.may_configure_builtin(uuid,text) from public,anon,authenticated,service_role;

-- Keep the existing validation, member locks, timer settlement and revision
-- checks intact. Abort on schema drift rather than applying only some guards.
do $migration$
declare item record; body text;
begin
  for item in select * from (values
    ('private.save_workspace_builtin_role(uuid,text,text,boolean)',
      $a$if builtin_role is null or builtin_role='owner'$a$,
      $a$if builtin_role is null or builtin_role='owner' or (builtin_role='admin' and private.workspace_role(wid)='admin')$a$),
    ('private.read_workspace_builtin_permissions(uuid,text)',
      'if not private.is_platform_admin()', 'if private.may_configure_builtin(wid,builtin_role) is not true'),
    ('private.save_workspace_builtin_permissions(uuid,text,jsonb,boolean)',
      'if not private.is_platform_admin()', 'if private.may_configure_builtin(wid,builtin_role) is not true'),
    ('private.save_workspace_builtin_section_access(uuid,text,jsonb,boolean,jsonb,jsonb)',
      'if not private.is_platform_admin()', 'if private.may_configure_builtin(wid,builtin_role) is not true'),
    ('private.save_workspace_custom_section_access(uuid,uuid,text,text,text[],jsonb,jsonb)',
      $a$private.workspace_role(wid) is distinct from 'owner'$a$, 'private.permission_group_manager(wid,auth.uid()) is not true'),
    ('private.read_workspace_custom_role_editor(uuid,uuid)',
      $a$private.workspace_role(wid)='owner'$a$, 'private.permission_group_manager(wid,auth.uid())'),
    ('private.staff_function_access(uuid,uuid)',
      $a$private.workspace_role(wid)='owner'$a$, 'private.permission_group_manager(wid,auth.uid())'),
    ('private.save_staff_function_access(uuid,uuid,jsonb,jsonb,jsonb)',
      $a$private.workspace_role(wid) is distinct from 'owner'$a$, 'private.permission_group_manager(wid,auth.uid()) is not true'),
    ('private.save_staff_section_access(uuid,uuid,jsonb,jsonb)',
      $a$private.workspace_role(wid) is distinct from 'owner'$a$, 'private.permission_group_manager(wid,auth.uid()) is not true'),
    ('private.assign_workspace_custom_role(uuid,uuid,uuid,text)',
      $a$or target_role='owner'$a$,
      $a$or target_role='owner' or (private.workspace_role(wid)='admin' and target_role in ('admin','md'))$a$),
    ('private.update_staff_access(uuid,uuid,text,text)',
      $a$or (target.custom_role_id is not null and caller_role<>'owner')$a$, ''),
    ('private.member_permission_groups(uuid,uuid,jsonb,jsonb,boolean)',
      $a$and m.role<>'owner'$a$,
      $a$and m.role<>'owner' and (private.workspace_role(wid)='owner' or m.role not in ('admin','md'))$a$),
    ('private.save_permission_group(uuid,uuid,integer,text,text,jsonb,boolean)',
      'if people is not null then',
      'if people is not null or exists(select from private.workspace_admin_groups where workspace_id=wid and group_id=selected) then')
  ) as changes(signature,anchor,replacement)
  loop
    body:=pg_get_functiondef(item.signature::regprocedure);
    if strpos(body,item.anchor)=0 then raise exception 'Unknown role policy for %',item.signature; end if;
    execute replace(body,item.anchor,item.replacement);
  end loop;
end $migration$;

create or replace function private.workspace_custom_roles(wid uuid)
returns table(role_id uuid,name text,access_level text,features text[],member_count bigint)
language sql stable security definer set search_path='' as $$
  select r.id,r.name,r.access_level,r.features,
    (select count(*) from public.workspace_members m where m.workspace_id=wid and m.custom_role_id=r.id)
    + (select count(*) from private.workspace_admin_duties a where a.workspace_id=wid and a.custom_role=r.id)
  from private.workspace_custom_roles r
  where r.workspace_id=wid and private.workspace_role(wid) in ('owner','admin') and private.current_account_is_approved()
  order by lower(r.name),r.id
$$;

create or replace function private.workspace_permission_groups(wid uuid,member uuid)
returns table(id uuid,name text,purpose text,revision integer,archived boolean,member_count bigint,assigned boolean,entries jsonb)
language plpgsql stable security definer set search_path='' as $$
begin
  if private.permission_group_manager(wid,auth.uid()) is not true then raise insufficient_privilege; end if;
  return query select g.id,g.name,g.purpose,g.revision,g.archived_at is not null,
    (select count(*) from private.workspace_member_permission_groups a where a.workspace_id=wid and a.group_id=g.id)
      + (select count(*) from private.workspace_admin_groups a where a.workspace_id=wid and a.group_id=g.id),
    exists(select 1 from private.workspace_member_permission_groups a where a.workspace_id=wid and a.group_id=g.id and a.user_id=member),
    (select jsonb_object_agg(p.feature,jsonb_build_object('level',p.access_level,'blocked',p.blocked_functions))
       from private.permission_group_permissions p where p.workspace_id=wid and p.group_id=g.id)
    from private.permission_groups g where g.workspace_id=wid order by g.archived_at nulls first,g.name;
end $$;

-- Only a Super Admin can see or assign other platform administrators.
-- Local editors see only approved Admins from the selected workspace.
create function private.workspace_admin_assignments(wid uuid)
returns table(member_id uuid,display_name text,platform boolean,duties jsonb)
language plpgsql stable security definer set search_path='' as $$
begin
  if private.permission_group_manager(wid,auth.uid()) is not true then raise insufficient_privilege; end if;
  return query
    with eligible as (
      select m.user_id,false as privileged from public.workspace_members m
        where m.workspace_id=wid and m.role='admin' and m.custom_role_id is null
          and not exists(select from private.platform_administrators p where p.user_id=m.user_id)
      union all
      select p.user_id,true from private.platform_administrators p where private.is_platform_admin()
    )
    select e.user_id,coalesce(nullif(m.display_name,''),nullif(left(u.raw_user_meta_data->>'display_name',80),''),
        u.email::text,'Administrator'),e.privileged,
      jsonb_build_object('role',coalesce(d.builtin_role,d.custom_role::text),'groups',coalesce((
        select jsonb_object_agg(g.id,g.revision) from private.workspace_admin_groups a
        join private.permission_groups g on g.workspace_id=a.workspace_id and g.id=a.group_id
        where a.workspace_id=wid and a.user_id=e.user_id),'{}'::jsonb))
    from eligible e join auth.users u on u.id=e.user_id
    left join public.workspace_members m on m.workspace_id=wid and m.user_id=e.user_id
    left join private.workspace_admin_duties d on d.workspace_id=wid and d.user_id=e.user_id
    where private.account_is_approved(e.user_id)
    order by e.user_id=auth.uid() desc,2,e.user_id;
end $$;

create function private.save_workspace_admin_assignment(wid uuid,member uuid,role_key text,selection jsonb,expected jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare previous jsonb; ids uuid[]; custom uuid; builtin text;
begin
  perform private.authorize_workspace_custom_role_change(wid);
  perform 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=member for share;
  perform 1 from private.platform_administrators p where p.user_id=member for share;
  select a.duties into previous from private.workspace_admin_assignments(wid) a where a.member_id=member;
  if not found then raise insufficient_privilege; end if;
  if previous is distinct from expected then raise sqlstate 'PT409'; end if;
  ids:=private.checked_group_ids(wid,selection);
  if role_key is not null then
    select b.role_code into builtin from private.workspace_builtin_roles(wid) b
      where b.role_code=role_key and role_key not in ('owner','admin')
        and (not b.archived or previous->>'role'=role_key);
    if not found then
      select r.id into custom from private.workspace_custom_roles r where r.workspace_id=wid and r.id::text=role_key;
      if not found then raise check_violation; end if;
    end if;
  end if;

  delete from private.workspace_admin_duties where workspace_id=wid and user_id=member;
  if role_key is not null or cardinality(ids)>0 then
    insert into private.workspace_admin_duties(workspace_id,user_id,builtin_role,custom_role)
      values(wid,member,builtin,custom);
    insert into private.workspace_admin_groups(workspace_id,user_id,group_id)
      select wid,member,id from unnest(ids) g(id);
  end if;
  insert into private.permission_group_audit(workspace_id,actor_id,operation,target,detail)
    values(wid,auth.uid(),'admin_assignment',member,
      jsonb_build_object('before',previous,'after',jsonb_build_object('role',role_key,'groups',selection)));
end $$;

create function public.workspace_admin_assignments(wid uuid)
returns table(member_id uuid,display_name text,platform boolean,duties jsonb)
language sql stable security invoker set search_path='' as $$
  select * from private.workspace_admin_assignments(wid)
$$;
create function public.save_workspace_admin_assignment(wid uuid,member uuid,role_key text,selection jsonb,expected jsonb)
returns void language sql security invoker set search_path='' as $$
  select private.save_workspace_admin_assignment(wid,member,role_key,selection,expected)
$$;
revoke all on function private.workspace_admin_assignments(uuid), public.workspace_admin_assignments(uuid),
  private.save_workspace_admin_assignment(uuid,uuid,text,jsonb,jsonb), public.save_workspace_admin_assignment(uuid,uuid,text,jsonb,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function private.workspace_admin_assignments(uuid), public.workspace_admin_assignments(uuid),
  private.save_workspace_admin_assignment(uuid,uuid,text,jsonb,jsonb), public.save_workspace_admin_assignment(uuid,uuid,text,jsonb,jsonb)
  to authenticated;
notify pgrst,'reload schema';
