-- Custom roles use Member as their capability ceiling. Explicit feature grants
-- replace the built-in defaults and individual overrides for assigned members.
create function private.workspace_custom_role_features()
returns text[] language sql immutable set search_path='' as $$
  select array_remove(array_remove(private.workspace_feature_names(),'staff'),'integrations')
$$;

create table private.workspace_custom_roles (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  name text not null check (
    name=btrim(name) and length(name) between 1 and 60 and name !~ '[[:cntrl:]]' and lower(name) not in (
      'owner','admin','administrator','super admin','super administrator','platform admin','platform administrator',
      'md','managing director','head','department head','manager','marketing manager','lead','team lead','member','analyst','viewer'
    )
  ),
  access_level text not null check (access_level in ('view','editor')),
  features text[] not null check (
    features <@ private.workspace_custom_role_features() and array_position(features,null) is null
  ),
  primary key (workspace_id,id)
);
create unique index workspace_custom_role_name on private.workspace_custom_roles(workspace_id,lower(name));
alter table private.workspace_custom_roles enable row level security;
revoke all on private.workspace_custom_roles from public,anon,authenticated,service_role;

alter table public.workspace_members
  add column custom_role_id uuid,
  add constraint workspace_members_custom_role_fkey
    foreign key (workspace_id,custom_role_id) references private.workspace_custom_roles(workspace_id,id);
create index workspace_members_custom_role on public.workspace_members(workspace_id,custom_role_id) where custom_role_id is not null;

create function private.enforce_workspace_custom_membership()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.custom_role_id is not null and (new.role<>'member' or not exists(
    select 1 from private.workspace_custom_roles r
    where r.workspace_id=new.workspace_id and r.id=new.custom_role_id and r.access_level=new.access_level
  )) then
    raise insufficient_privilege using message='Change the custom role to update this member’s access';
  end if;
  return new;
end $$;
create trigger enforce_workspace_custom_membership
  before insert or update of role,access_level,custom_role_id on public.workspace_members
  for each row execute function private.enforce_workspace_custom_membership();

create or replace function private.workspace_feature_for(wid uuid,actor uuid,feature_name text)
returns boolean language sql stable security definer set search_path='' as $$
  select case
    when not coalesce(feature_name=any(private.workspace_feature_names()),false) then false
    when actor=(select auth.uid()) and private.is_platform_admin()
      and exists(select 1 from public.workspaces w where w.id=wid) then true
    else coalesce((
      select case
        when m.role='owner' then true
        when r.id is not null then feature_name=any(r.features)
        when feature_name='staff' and m.role<>'admin' then false
        else coalesce((o.settings->>feature_name)::boolean, case
          when feature_name='listening' then m.role='admin'
            or (m.department_code='DG' and m.role in ('head','manager','lead','analyst'))
          when feature_name in ('portfolio','reports') then m.role in ('admin','md')
            or (m.department_code='DG' and m.role in ('head','manager','lead','analyst'))
          else true
        end)
      end
      from public.workspace_members m
      left join private.workspace_custom_roles r on r.workspace_id=m.workspace_id and r.id=m.custom_role_id
      left join private.workspace_feature_overrides o on o.workspace_id=m.workspace_id and o.user_id=m.user_id
      where m.workspace_id=wid and m.user_id=actor
    ),false)
  end
$$;

create or replace function private.can_edit_workspace_features(wid uuid,target uuid)
returns boolean language sql stable set search_path='' as $$
  select target is distinct from (select auth.uid())
    and private.can_use_workspace_feature(wid,'staff')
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

create function private.workspace_custom_roles(wid uuid)
returns table(role_id uuid,name text,access_level text,features text[],member_count bigint)
language sql stable security definer set search_path='' as $$
  select r.id,r.name,r.access_level,r.features,count(m.user_id)
  from private.workspace_custom_roles r
  left join public.workspace_members m on m.workspace_id=r.workspace_id and m.custom_role_id=r.id
  where r.workspace_id=wid and private.workspace_role(wid)='owner'
  group by r.workspace_id,r.id
  order by lower(r.name),r.id
$$;

create function private.workspace_member_custom_roles(wid uuid,member_ids uuid[])
returns table(member_id uuid,role_id uuid,name text,access_level text)
language sql stable security definer set search_path='' as $$
  select m.user_id,r.id,r.name,r.access_level
  from public.workspace_members m
  join private.workspace_custom_roles r on r.workspace_id=m.workspace_id and r.id=m.custom_role_id
  where m.workspace_id=wid and m.user_id=any(member_ids) and private.workspace_role(wid) is not null
    and cardinality(member_ids)<=200 and (m.user_id=(select auth.uid())
      or private.can_use_workspace_feature(wid,'team') or private.can_use_workspace_feature(wid,'staff'))
$$;

create function private.authorize_workspace_custom_role_change(wid uuid)
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid:=(select auth.uid());
begin
  if private.workspace_role(wid) is distinct from 'owner' then raise insufficient_privilege; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,38));
  perform 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=actor for share;
  if private.workspace_role(wid) is distinct from 'owner' then raise insufficient_privilege; end if;
  if not private.consume_budget(actor,wid,'mutation') then raise sqlstate 'PT429'; end if;
end $$;

create function private.stop_custom_role_timers(wid uuid,member_ids uuid[])
returns void language plpgsql set search_path='' as $$
declare stopped_at timestamptz:=clock_timestamp();
begin
  update public.time_entries e set state='stopped',resumed_at=null,ended_at=greatest(stopped_at,e.started_at),
    elapsed_seconds=e.elapsed_seconds+coalesce(greatest(0,floor(extract(epoch from stopped_at-e.resumed_at)))::integer,0)
  where e.workspace_id=wid and e.user_id=any(member_ids) and e.state in ('running','paused');
end $$;

create function private.save_workspace_custom_role(wid uuid,custom_role uuid,role_name text,role_access text,allowed_features text[])
returns uuid language plpgsql security definer set search_path='' as $$
declare saved_role uuid; previous_role private.workspace_custom_roles; members uuid[];
begin
  perform private.authorize_workspace_custom_role_change(wid);
  if role_name is null or role_access is null or role_access not in ('view','editor') or allowed_features is null
    or coalesce(array_ndims(allowed_features),1)<>1 or array_position(allowed_features,null) is not null
    or not (allowed_features <@ private.workspace_custom_role_features()) then raise check_violation; end if;
  allowed_features:=array(select feature from unnest(private.workspace_custom_role_features()) feature
    where feature=any(allowed_features));

  if custom_role is null then
    insert into private.workspace_custom_roles(workspace_id,name,access_level,features)
    values(wid,trim(role_name),role_access,allowed_features) returning id into saved_role;
    return saved_role;
  end if;

  select * into previous_role from private.workspace_custom_roles r where r.workspace_id=wid and r.id=custom_role for update;
  if not found then raise no_data_found; end if;
  if previous_role.access_level='editor' and 'time'=any(previous_role.features)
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
    update public.workspace_members m set access_level=role_access where m.workspace_id=wid and m.custom_role_id=custom_role;
  end if;
  return custom_role;
end $$;

create function private.delete_workspace_custom_role(wid uuid,custom_role uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform private.authorize_workspace_custom_role_change(wid);
  -- The composite foreign key blocks deletion while any member uses this role.
  delete from private.workspace_custom_roles r where r.workspace_id=wid and r.id=custom_role;
  if not found then raise no_data_found; end if;
end $$;

create function private.assign_workspace_custom_role(wid uuid,member uuid,custom_role uuid,department text)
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

  update public.workspace_members m set role='member',access_level=assigned_role.access_level,
    custom_role_id=assigned_role.id,department_code=department where m.workspace_id=wid and m.user_id=member;
  delete from private.workspace_feature_overrides o where o.workspace_id=wid and o.user_id=member;
end $$;

create or replace function private.update_staff_access(wid uuid,member uuid,requested_role text,department text)
returns void language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=(select auth.uid()); caller_role text:=private.personnel_role(wid);
  target public.workspace_members;
  revokes_timer boolean;
begin
  if coalesce(caller_role,'') not in ('owner','admin') or member=actor then raise insufficient_privilege; end if;
  if requested_role is null or requested_role not in ('owner','admin','md','head','manager','lead','member','analyst','viewer')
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
  if coalesce(caller_role,'') not in ('owner','admin') or target.user_id is null
    or (target.custom_role_id is not null and (caller_role<>'owner' or requested_role='owner'))
    or (caller_role='admin' and (requested_role in ('owner','admin','md') or target.role in ('owner','admin','md'))) then
    raise insufficient_privilege;
  end if;
  if not private.consume_budget(actor,wid,'mutation') then raise sqlstate 'PT429'; end if;
  if revokes_timer then perform private.stop_custom_role_timers(wid,array[member]); end if;
  update public.workspace_members m set role=requested_role,department_code=department,custom_role_id=null,
    access_level=case when revokes_timer then 'view' else m.access_level end
  where m.workspace_id=wid and m.user_id=member;
end $$;

create function public.workspace_custom_roles(wid uuid)
returns table(role_id uuid,name text,access_level text,features text[],member_count bigint)
language sql stable security invoker set search_path='' as $$ select * from private.workspace_custom_roles(wid) $$;

create function public.workspace_member_custom_roles(wid uuid,member_ids uuid[])
returns table(member_id uuid,role_id uuid,name text,access_level text)
language sql stable security invoker set search_path='' as $$ select * from private.workspace_member_custom_roles(wid,member_ids) $$;

create function public.save_workspace_custom_role(wid uuid,custom_role uuid,role_name text,role_access text,allowed_features text[])
returns uuid language sql security invoker set search_path='' as $$
  select private.save_workspace_custom_role(wid,custom_role,role_name,role_access,allowed_features)
$$;

create function public.delete_workspace_custom_role(wid uuid,custom_role uuid)
returns void language sql security invoker set search_path='' as $$ select private.delete_workspace_custom_role(wid,custom_role) $$;

create function public.assign_workspace_custom_role(wid uuid,member uuid,custom_role uuid,department text)
returns void language sql security invoker set search_path='' as $$
  select private.assign_workspace_custom_role(wid,member,custom_role,department)
$$;

revoke all on function private.workspace_custom_role_features(),private.enforce_workspace_custom_membership(),
  private.authorize_workspace_custom_role_change(uuid),private.stop_custom_role_timers(uuid,uuid[])
  from public,anon,authenticated,service_role;

revoke all on function private.workspace_custom_roles(uuid),public.workspace_custom_roles(uuid),
  private.workspace_member_custom_roles(uuid,uuid[]),public.workspace_member_custom_roles(uuid,uuid[]),
  private.save_workspace_custom_role(uuid,uuid,text,text,text[]),public.save_workspace_custom_role(uuid,uuid,text,text,text[]),
  private.delete_workspace_custom_role(uuid,uuid),public.delete_workspace_custom_role(uuid,uuid),
  private.assign_workspace_custom_role(uuid,uuid,uuid,text),public.assign_workspace_custom_role(uuid,uuid,uuid,text)
  from public,anon,authenticated,service_role;

grant execute on function private.workspace_custom_roles(uuid),public.workspace_custom_roles(uuid),
  private.workspace_member_custom_roles(uuid,uuid[]),public.workspace_member_custom_roles(uuid,uuid[]),
  private.save_workspace_custom_role(uuid,uuid,text,text,text[]),public.save_workspace_custom_role(uuid,uuid,text,text,text[]),
  private.delete_workspace_custom_role(uuid,uuid),public.delete_workspace_custom_role(uuid,uuid),
  private.assign_workspace_custom_role(uuid,uuid,uuid,text),public.assign_workspace_custom_role(uuid,uuid,uuid,text)
  to authenticated;
