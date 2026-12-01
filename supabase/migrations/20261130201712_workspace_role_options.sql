-- Built-in role codes stay stable for assignments and authorization. Workspace
-- owners can customize their display names and availability for new assignments.
create function private.workspace_builtin_role_names()
returns table(role_code text,name text)
language sql immutable set search_path='' as $$
  values ('owner','Owner'),('admin','Admin'),('md','Managing director'),('head','Department head'),
    ('manager','Marketing manager'),('lead','Team lead'),('member','Member'),('analyst','Analyst'),('viewer','Viewer')
$$;

create table private.workspace_builtin_role_options (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  role_code text not null check (role_code in ('admin','md','head','manager','lead','member','analyst','viewer')),
  name text not null check (name=btrim(name) and length(name) between 1 and 60 and name !~ '[[:cntrl:]]'),
  archived boolean not null default false,
  primary key (workspace_id,role_code)
);
create unique index workspace_builtin_role_option_name on private.workspace_builtin_role_options(workspace_id,lower(name));
alter table private.workspace_builtin_role_options enable row level security;
revoke all on private.workspace_builtin_role_options from public,anon,authenticated,service_role;

create function private.workspace_builtin_roles(wid uuid)
returns table(role_code text,name text,archived boolean)
language sql stable security definer set search_path='' as $$
  select b.role_code,coalesce(o.name,b.name),coalesce(o.archived,false)
  from private.workspace_builtin_role_names() b
  left join private.workspace_builtin_role_options o on o.workspace_id=wid and o.role_code=b.role_code
  where private.workspace_role(wid) is not null
$$;

create function private.save_workspace_builtin_role(wid uuid,builtin_role text,role_name text,archive_role boolean)
returns void language plpgsql security definer set search_path='' as $$
declare default_name text; normalized_name text;
begin
  perform private.authorize_workspace_custom_role_change(wid);
  if builtin_role is null or builtin_role='owner' then raise insufficient_privilege; end if;
  select b.name into default_name from private.workspace_builtin_role_names() b where b.role_code=builtin_role;
  if not found then raise no_data_found; end if;
  normalized_name:=coalesce(btrim(role_name),(
    select o.name from private.workspace_builtin_role_options o where o.workspace_id=wid and o.role_code=builtin_role
  ),default_name);

  if lower(normalized_name) in (
    'administrator','super admin','super administrator','platform admin','platform administrator'
  ) or exists(
    select 1 from private.workspace_builtin_role_names() b where b.role_code<>builtin_role
      and lower(normalized_name) in (b.role_code,lower(b.name))
  ) then raise check_violation; end if;
  if exists(
    select 1 from private.workspace_custom_roles r where r.workspace_id=wid and lower(r.name)=lower(normalized_name)
  ) then raise unique_violation; end if;

  -- Take the same lock as assignment and invitation creation for this role.
  -- Keeping it separate from the workspace mutation lock avoids taking that
  -- lock after a legacy caller has already locked a membership row.
  perform pg_advisory_xact_lock(hashtextextended(wid::text||':'||builtin_role,38));
  if archive_role and exists(
    select 1 from private.workspace_invites i where i.workspace_id=wid and i.member_role=builtin_role
      and i.consumed_at is null and i.expires_at>now()
  ) then
    raise sqlstate 'PT409' using message='Wait for pending invitations to be accepted or expire before archiving this role';
  end if;

  insert into private.workspace_builtin_role_options as o(workspace_id,role_code,name,archived)
  values(wid,builtin_role,normalized_name,coalesce(archive_role,false))
  on conflict (workspace_id,role_code)
  do update set name=excluded.name,archived=coalesce(archive_role,o.archived);
end $$;

create function public.workspace_builtin_roles(wid uuid)
returns table(role_code text,name text,archived boolean)
language sql stable security invoker set search_path='' as $$ select * from private.workspace_builtin_roles(wid) $$;

create function public.save_workspace_builtin_role(wid uuid,builtin_role text,role_name text,archive_role boolean)
returns void language sql security invoker set search_path='' as $$
  select private.save_workspace_builtin_role(wid,builtin_role,role_name,archive_role)
$$;

revoke all on function private.workspace_builtin_role_names(),
  private.workspace_builtin_roles(uuid),public.workspace_builtin_roles(uuid),
  private.save_workspace_builtin_role(uuid,text,text,boolean),public.save_workspace_builtin_role(uuid,text,text,boolean)
  from public,anon,authenticated,service_role;
grant execute on function private.workspace_builtin_roles(uuid),public.workspace_builtin_roles(uuid),
  private.save_workspace_builtin_role(uuid,text,text,boolean),public.save_workspace_builtin_role(uuid,text,text,boolean)
  to authenticated;

create function private.enforce_workspace_builtin_role()
returns trigger language plpgsql security definer set search_path='' as $$
declare selected_role text;
begin
  if tg_table_name='workspace_members' then
    if new.custom_role_id is not null or new.role='owner' then return new; end if;
    if tg_op='UPDATE' then
      if old.role=new.role and old.custom_role_id is null then return new; end if;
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
revoke all on function private.enforce_workspace_builtin_role() from public,anon,authenticated,service_role;
create trigger enforce_workspace_builtin_role before insert or update of role,custom_role_id on public.workspace_members
  for each row execute function private.enforce_workspace_builtin_role();
create trigger enforce_workspace_builtin_role before insert on private.workspace_invites
  for each row execute function private.enforce_workspace_builtin_role();

-- Full access uses the existing Marketing Manager capability ceiling. The
-- custom section allowlist still applies and excludes Staff and Integrations.
alter table private.workspace_custom_roles drop constraint workspace_custom_roles_access_level_check,
  add constraint workspace_custom_roles_access_level_check check (access_level in ('view','editor','full'));

create function private.workspace_custom_base_role(role_access text)
returns text language sql immutable set search_path='' as $$
  select case when role_access='full' then 'manager' else 'member' end
$$;
revoke all on function private.workspace_custom_base_role(text) from public,anon,authenticated,service_role;

create or replace function private.enforce_workspace_custom_membership()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.custom_role_id is not null and (new.role<>private.workspace_custom_base_role(new.access_level) or not exists(
    select 1 from private.workspace_custom_roles r
    where r.workspace_id=new.workspace_id and r.id=new.custom_role_id and r.access_level=new.access_level
  )) then
    raise insufficient_privilege using message='Change the custom role to update this member’s access';
  end if;
  return new;
end $$;

create or replace function private.save_workspace_custom_role(wid uuid,custom_role uuid,role_name text,role_access text,allowed_features text[])
returns uuid language plpgsql security definer set search_path='' as $$
declare saved_role uuid; previous_role private.workspace_custom_roles; members uuid[];
begin
  perform private.authorize_workspace_custom_role_change(wid);
  if role_name is null or role_access is null or role_access not in ('view','editor','full') or allowed_features is null
    or coalesce(array_ndims(allowed_features),1)<>1 or array_position(allowed_features,null) is not null
    or not (allowed_features <@ private.workspace_custom_role_features()) then raise check_violation; end if;
  allowed_features:=array(select feature from unnest(private.workspace_custom_role_features()) feature
    where feature=any(allowed_features));

  if exists(select 1 from private.workspace_builtin_role_options o
    where o.workspace_id=wid and lower(o.name)=lower(btrim(role_name))) then raise unique_violation; end if;

  if custom_role is null then
    insert into private.workspace_custom_roles(workspace_id,name,access_level,features)
    values(wid,trim(role_name),role_access,allowed_features) returning id into saved_role;
    return saved_role;
  end if;

  select * into previous_role from private.workspace_custom_roles r where r.workspace_id=wid and r.id=custom_role for update;
  if not found then raise no_data_found; end if;
  if previous_role.access_level<>'view' and 'time'=any(previous_role.features)
    and (role_access='view' or not ('time'=any(allowed_features))) then
    select array_agg(m.user_id order by m.user_id) into members
    from public.workspace_members m where m.workspace_id=wid and m.custom_role_id=custom_role;
    -- Match the per-member advisory lock used by timer start and resume.
    perform pg_advisory_xact_lock(hashtextextended(member_id::text,5))
    from unnest(members) member_id order by member_id;
    perform private.stop_custom_role_timers(wid,members);
  end if;

  update private.workspace_custom_roles set name=trim(role_name),access_level=role_access,features=allowed_features
  where workspace_id=wid and id=custom_role;
  if previous_role.access_level<>role_access then
    update public.workspace_members m set role=private.workspace_custom_base_role(role_access),access_level=role_access
    where m.workspace_id=wid and m.custom_role_id=custom_role;
  end if;
  return custom_role;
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
  if not found or target_role='owner' then raise insufficient_privilege; end if;
  if assigned_role.access_level='view' or not ('time'=any(assigned_role.features)) then
    perform private.stop_custom_role_timers(wid,array[member]);
  end if;

  update public.workspace_members m set role=private.workspace_custom_base_role(assigned_role.access_level),
    access_level=assigned_role.access_level,
    custom_role_id=assigned_role.id,department_code=department where m.workspace_id=wid and m.user_id=member;
  delete from private.workspace_feature_overrides o where o.workspace_id=wid and o.user_id=member;
end $$;
