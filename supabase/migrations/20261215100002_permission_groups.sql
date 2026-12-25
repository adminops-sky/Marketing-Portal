set local lock_timeout='5s';

create table private.permission_groups(
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name text not null check(length(btrim(name)) between 1 and 80),
  purpose text not null default '' check(length(purpose)<=300),
  revision integer not null default 1,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz,
  unique(workspace_id,id)
);
create unique index permission_group_names on private.permission_groups(workspace_id,lower(btrim(name)));
create table private.permission_group_permissions(
  workspace_id uuid not null,
  group_id uuid not null,
  feature text not null check(feature=any(private.workspace_feature_names()) and feature not in ('staff','integrations')),
  access_level text not null check(access_level in ('deny','view','editor','full')),
  blocked_functions text[] not null default '{}',
  primary key(workspace_id,group_id,feature),
  foreign key(workspace_id,group_id) references private.permission_groups(workspace_id,id) on delete cascade
);
create table private.workspace_member_permission_groups(
  workspace_id uuid not null,
  user_id uuid not null,
  group_id uuid not null,
  assigned_by uuid not null,
  assigned_at timestamptz not null default now(),
  primary key(workspace_id,user_id,group_id),
  foreign key(workspace_id,user_id) references public.workspace_members(workspace_id,user_id) on delete cascade,
  foreign key(workspace_id,group_id) references private.permission_groups(workspace_id,id) on delete cascade
);
create index permission_group_roster on private.workspace_member_permission_groups(workspace_id,group_id,user_id);
create table private.permission_group_audit(
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  actor_id uuid not null,
  happened_at timestamptz not null default clock_timestamp(),
  operation text not null,
  target uuid not null,
  detail jsonb not null
);
create index permission_group_history on private.permission_group_audit(workspace_id,happened_at);
alter table private.permission_groups enable row level security;
alter table private.permission_group_permissions enable row level security;
alter table private.workspace_member_permission_groups enable row level security;
alter table private.permission_group_audit enable row level security;
revoke all on private.permission_groups,private.permission_group_permissions,private.workspace_member_permission_groups,
  private.permission_group_audit from public,anon,authenticated,service_role;

-- Keep existing precedence exactly when this feature has no selected group.
alter function private.workspace_feature_for(uuid,uuid,text) rename to ungrouped_workspace_feature;
alter function private.member_section_level(uuid,uuid,text) rename to ungrouped_section_level;
create function private.section_decision(wid uuid,actor uuid,feature_name text,preview uuid[] default null)
returns table(allowed boolean,access_level text,source text)
language plpgsql stable security definer set search_path='' as $$
declare group_level text; individual text; ceiling text; excluded boolean;
begin
  allowed:=private.ungrouped_workspace_feature(wid,actor,feature_name);
  access_level:=private.ungrouped_section_level(wid,actor,feature_name);
  source:='Role and individual settings';
  if not private.account_is_approved(actor) then
    allowed:=false; access_level:='view'; source:='Inactive account';
  elsif not private.is_platform_admin_actor(actor) and feature_name not in ('staff','integrations') then
    select case when bool_or(p.access_level='deny') then 'deny'
      else (array['view','editor','full'])[max(array_position(array['view','editor','full'],p.access_level))] end
    into group_level
    from private.permission_group_permissions p join private.permission_groups g on g.id=p.group_id and g.workspace_id=p.workspace_id
    where p.workspace_id=wid and p.feature=feature_name and g.archived_at is null
      and case when preview is null then exists(select 1 from private.workspace_member_permission_groups a
        where a.workspace_id=wid and a.user_id=actor and a.group_id=p.group_id)
      else p.group_id=any(preview) end;
    if group_level is not null then
      select s.levels->>feature_name,
        case when b.read_only or m.role='viewer' or (m.role='md' and feature_name='time') then 'view' else m.access_level end,
        case when m.custom_role_id is not null then not allowed
          else (b.section_access->>feature_name)='false' or (o.settings->>feature_name)='false' end
      into individual,ceiling,excluded from public.workspace_members m
      left join private.workspace_member_section_levels s on s.workspace_id=wid and s.user_id=actor and m.custom_role_id is null
      left join private.workspace_builtin_permissions b on b.workspace_id=wid and b.role_code=m.role and m.custom_role_id is null
      left join private.workspace_feature_overrides o on o.workspace_id=wid and o.user_id=actor
      where m.workspace_id=wid and m.user_id=actor and m.role<>'owner';
      if found then
        if excluded or group_level='deny' then
          allowed:=false; access_level:='view'; source:=case when excluded then 'Role or individual block' else 'Group block' end;
        else
          allowed:=true;
          access_level:=case when ceiling='view' then 'view'
            when individual is not null then individual
            when group_level='full' then ceiling else group_level end;
          source:=case when individual is not null then 'Individual level'
            when access_level<>group_level then 'Role or member limit' else 'Permission groups' end;
        end if;
      end if;
    end if;
  end if;
  return next;
end $$;

create function private.workspace_feature_for(wid uuid,actor uuid,feature_name text)
returns boolean language sql stable security definer set search_path='' as $$
  select d.allowed from private.section_decision(wid,actor,feature_name) d
$$;
create function private.member_section_level(wid uuid,actor uuid,feature_name text)
returns text language sql stable security definer set search_path='' as $$
  select d.access_level from private.section_decision(wid,actor,feature_name) d
$$;
create or replace function private.current_section_access(wid uuid)
returns table(feature text,allowed boolean,access_level text)
language sql stable security definer set search_path='' as $$
  select f.feature,d.allowed,d.access_level from unnest(private.workspace_feature_names()) f(feature)
    cross join lateral private.section_decision(wid,(select auth.uid()),f.feature) d
  where private.workspace_role(wid) is not null and private.current_account_is_approved()
$$;

create function private.member_action_blocked(wid uuid,actor uuid,action_name text)
returns boolean language sql stable security definer set search_path='' as $$
  select not private.is_platform_admin_actor(actor) and exists(
    select 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=actor and m.role<>'owner'
    and ((m.custom_role_id is null and exists(select 1 from private.workspace_member_section_levels s
      where s.workspace_id=wid and s.user_id=actor and action_name=any(s.blocked_functions)))
    or exists(select 1 from private.workspace_member_permission_groups a
      join private.permission_group_permissions p using(workspace_id,group_id)
      join private.permission_groups g on g.workspace_id=a.workspace_id and g.id=a.group_id
      where a.workspace_id=wid and a.user_id=actor and g.archived_at is null and action_name=any(p.blocked_functions))))
$$;
CREATE OR REPLACE FUNCTION private.guard_member_function()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor uuid:=auth.uid(); wid uuid;
begin
  if actor is not null and not private.is_platform_admin() and (tg_table_name='workspace_members' or not exists (
    select 1 from private.member_lifecycle_transactions t where t.transaction_id=txid_current_if_assigned() and t.actor_id=actor
  )) then
    if tg_table_name='report_drafts' then
      select r.workspace_id into wid from public.reports r
        where r.id=case when tg_op='INSERT' then new.report_id else old.report_id end;
    elsif tg_table_name='time_entry_notes' then
      select e.workspace_id into wid from public.time_entries e
        where e.id=case when tg_op='INSERT' then new.entry_id else old.entry_id end;
    elsif tg_op='INSERT' then wid:=new.workspace_id;
    else wid:=old.workspace_id; end if;
    if private.member_action_blocked(wid,actor,tg_table_name||'.'||lower(tg_op))
    then raise insufficient_privilege using message='This action is blocked for this member'; end if;
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end $function$;

create function private.permission_group_manager(wid uuid,actor uuid)
returns boolean language sql stable set search_path='' as $$
  select private.oauth_client() is null and private.account_is_approved(actor)
    and (private.is_platform_admin_actor(actor) or exists(select 1 from public.workspace_members m
      where m.workspace_id=wid and m.user_id=actor and m.role='owner' and m.custom_role_id is null))
    and private.workspace_feature_write_for(wid,actor,'staff') and private.member_section_level(wid,actor,'staff')='full'
$$;

create function private.checked_group_ids(wid uuid,selection jsonb)
returns uuid[] language plpgsql stable set search_path='' as $$
declare ids uuid[];
begin
  if jsonb_typeof(selection) is distinct from 'object' or octet_length(selection::text)>8192 then raise check_violation; end if;
  select coalesce(array_agg(g.id order by g.id),'{}') into ids
    from jsonb_each(selection) e join private.permission_groups g
      on g.workspace_id=wid and g.id::text=e.key and g.archived_at is null and to_jsonb(g.revision)=e.value;
  if cardinality(ids)<>(select count(*) from jsonb_object_keys(selection)) then raise sqlstate 'PT409'; end if;
  return ids;
end $$;

create function private.workspace_permission_groups(wid uuid,member uuid)
returns table(id uuid,name text,purpose text,revision integer,archived boolean,member_count bigint,assigned boolean,entries jsonb)
language plpgsql stable security definer set search_path='' as $$
begin
  if private.permission_group_manager(wid,auth.uid()) is not true then raise insufficient_privilege; end if;
  return query select g.id,g.name,g.purpose,g.revision,g.archived_at is not null,
    (select count(*) from private.workspace_member_permission_groups a where a.workspace_id=wid and a.group_id=g.id),
    exists(select 1 from private.workspace_member_permission_groups a where a.workspace_id=wid and a.group_id=g.id and a.user_id=member),
    (select jsonb_object_agg(p.feature,jsonb_build_object('level',p.access_level,'blocked',p.blocked_functions))
       from private.permission_group_permissions p where p.workspace_id=wid and p.group_id=g.id)
    from private.permission_groups g where g.workspace_id=wid order by g.archived_at nulls first,g.name;
end $$;

create function private.recheck_group_timers(wid uuid,members uuid[])
returns void language plpgsql set search_path='' as $$
declare member uuid;
begin
  for member in select distinct id from unnest(members) t(id) order by id loop
    perform pg_advisory_xact_lock(hashtextextended(member::text,5));
    if not private.workspace_feature_write_for(wid,member,'time') or private.member_action_blocked(wid,member,'time_entries.update') then
      perform private.stop_custom_role_timers(wid,array[member]);
    end if;
  end loop;
end $$;

create function private.save_permission_group(wid uuid,target uuid,expected integer,title text,description text,entries jsonb,archive boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); selected uuid; people uuid[]; operation text;
begin
  perform private.authorize_workspace_custom_role_change(wid);
  if private.permission_group_manager(wid,actor) is not true then raise insufficient_privilege; end if;
  if archive is null or (target is null and archive) then raise check_violation; end if;
  if target is not null then
    select g.id into selected from private.permission_groups g where g.id=target and g.workspace_id=wid
      and g.revision=expected and g.archived_at is null for update;
    if not found then raise sqlstate 'PT409'; end if;
    select array_agg(a.user_id) into people from private.workspace_member_permission_groups a where a.workspace_id=wid and a.group_id=selected;
  end if;
  if archive then
    if people is not null then raise foreign_key_violation; end if;
    update private.permission_groups set archived_at=now(),updated_at=now(),revision=revision+1 where id=selected;
    operation:='archive';
  else
    if jsonb_typeof(entries) is distinct from 'object' or entries='{}' or octet_length(entries::text)>16384 then raise check_violation; end if;
    if exists(select 1 from jsonb_each(entries) e where jsonb_typeof(e.value->'blocked') is distinct from 'array'
      or not private.workspace_feature_for(wid,actor,e.key) or exists(
        select 1 from jsonb_array_elements_text(e.value->'blocked') x(op)
          where not exists(select 1 from private.workspace_action_catalog() c cross join unnest(array['insert','update','delete']) t(verb)
            where c.section=e.key and c.target||'.'||t.verb=x.op))) then raise check_violation; end if;
    if selected is null then
      insert into private.permission_groups(workspace_id,name,purpose,created_by) values(wid,btrim(title),btrim(description),actor)
        returning id into selected;
      operation:='create';
    else
      update private.permission_groups set name=btrim(title),purpose=btrim(description),revision=revision+1,updated_at=now() where id=selected;
      delete from private.permission_group_permissions where workspace_id=wid and group_id=selected;
      operation:='edit';
    end if;
    insert into private.permission_group_permissions(workspace_id,group_id,feature,access_level,blocked_functions)
      select wid,selected,e.key,e.value->>'level',array(select jsonb_array_elements_text(e.value->'blocked')) from jsonb_each(entries) e;
    perform private.recheck_group_timers(wid,people);
  end if;
  insert into private.permission_group_audit values(wid,actor,default,operation,selected,
    jsonb_build_object('previous',expected,'name',title,'entries',entries));
  return selected;
end $$;

create function private.member_permission_groups(wid uuid,member uuid,selection jsonb,previous jsonb,save boolean)
returns table(feature text,allowed boolean,access_level text,source text)
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); ids uuid[]; existing jsonb;
begin
  if save then perform private.authorize_workspace_custom_role_change(wid); end if;
  if private.permission_group_manager(wid,actor) is not true or actor=member or private.is_platform_admin_actor(member)
    or not private.account_is_approved(member) or not exists(select 1 from public.workspace_members m
      where m.workspace_id=wid and m.user_id=member and m.role<>'owner') then raise insufficient_privilege; end if;
  ids:=private.checked_group_ids(wid,selection);
  select coalesce(jsonb_object_agg(g.id,g.revision),'{}') into existing
    from private.workspace_member_permission_groups a join private.permission_groups g on g.id=a.group_id
    where a.workspace_id=wid and a.user_id=member;
  if existing is distinct from previous then raise sqlstate 'PT409'; end if;
  if save then
    perform pg_advisory_xact_lock(hashtextextended(member::text,5));
    delete from private.workspace_member_permission_groups a where a.workspace_id=wid and a.user_id=member and not a.group_id=any(ids);
    insert into private.workspace_member_permission_groups(workspace_id,user_id,group_id,assigned_by)
      select wid,member,id,actor from unnest(ids) t(id) on conflict do nothing;
    perform private.recheck_group_timers(wid,array[member]);
    insert into private.permission_group_audit values(wid,actor,default,'assign',member,jsonb_build_object('before',existing,'after',selection));
  end if;
  return query select f.key,d.allowed,d.access_level,d.source from unnest(private.workspace_feature_names()) f(key)
    cross join lateral private.section_decision(wid,member,f.key,ids) d;
end $$;

alter table private.workspace_invites add column permission_group_revisions jsonb not null default '{}';
create function private.issue_group_invitation(wid uuid,invite_email text,invite_role text,department text,
  invite_name text,invite_title text,supervisor uuid,send_email boolean,selection jsonb)
returns text language plpgsql security definer set search_path='' as $$
declare code text;
begin
  if invite_role in ('super_admin','owner') or private.permission_group_manager(wid,auth.uid()) is not true then raise insufficient_privilege; end if;
  code:=private.issue_staff_invitation(wid,invite_email,invite_role,department,invite_name,invite_title,supervisor,send_email);
  perform private.checked_group_ids(wid,selection);
  update private.workspace_invites set permission_group_revisions=selection where digest=sha256(convert_to(code,'UTF8'));
  return code;
end $$;

-- Attach only when this redemption actually created a new membership. Code rotation
-- operates on the same invitation row and keeps the original reviewed revisions.
do $migration$
declare body text:=pg_get_functiondef('public.redeem_workspace_invite(text)'::regprocedure);
  anchor constant text:='  update private.workspace_invites set consumed_at=statement_timestamp()';
begin
  if strpos(body,anchor)=0 then raise exception 'Unknown invitation acceptance flow'; end if;
  execute replace(body,anchor,$apply$
  if invitation.permission_group_revisions<>'{}' then
    if enrolled is null or invitation.grants_platform_admin or private.is_platform_admin_actor(actor)
      or private.permission_group_manager(invitation.workspace_id,invitation.invited_by) is not true then raise insufficient_privilege; end if;
    insert into private.workspace_member_permission_groups(workspace_id,user_id,group_id,assigned_by)
      select invitation.workspace_id,actor,g.id,invitation.invited_by
        from unnest(private.checked_group_ids(invitation.workspace_id,invitation.permission_group_revisions)) g(id);
    insert into private.permission_group_audit values(invitation.workspace_id,invitation.invited_by,default,'enroll',actor,
      jsonb_build_object('groups',invitation.permission_group_revisions,'invitation',invitation.invitation_id));
  end if;
$apply$||anchor);
end $migration$;

create function public.issue_group_invitation(wid uuid,invite_email text,invite_role text,department text,
  invite_name text,invite_title text,supervisor uuid,send_email boolean,selection jsonb)
returns text language sql security invoker set search_path='' as $$
  select private.issue_group_invitation(wid,invite_email,invite_role,department,invite_name,invite_title,supervisor,send_email,selection)
$$;
create function public.workspace_permission_groups(wid uuid,member uuid)
returns table(id uuid,name text,purpose text,revision integer,archived boolean,member_count bigint,assigned boolean,entries jsonb)
language sql stable security invoker set search_path='' as $$
  select * from private.workspace_permission_groups(wid,member)
$$;
create function public.save_permission_group(wid uuid,target uuid,expected integer,title text,description text,entries jsonb,archive boolean)
returns uuid language sql security invoker set search_path='' as $$
  select private.save_permission_group(wid,target,expected,title,description,entries,archive)
$$;
create function public.member_permission_groups(wid uuid,member uuid,selection jsonb,previous jsonb,save boolean)
returns table(feature text,allowed boolean,access_level text,source text)
language sql security invoker set search_path='' as $$
  select * from private.member_permission_groups(wid,member,selection,previous,save)
$$;
revoke all on function private.section_decision(uuid,uuid,text,uuid[]),private.workspace_feature_for(uuid,uuid,text),
  private.member_section_level(uuid,uuid,text),private.member_action_blocked(uuid,uuid,text),private.permission_group_manager(uuid,uuid),
  private.checked_group_ids(uuid,jsonb),private.recheck_group_timers(uuid,uuid[]),
  public.issue_group_invitation(uuid,text,text,text,text,text,uuid,boolean,jsonb),
  private.issue_group_invitation(uuid,text,text,text,text,text,uuid,boolean,jsonb),
  private.workspace_permission_groups(uuid,uuid),public.workspace_permission_groups(uuid,uuid),
  private.save_permission_group(uuid,uuid,integer,text,text,jsonb,boolean),public.save_permission_group(uuid,uuid,integer,text,text,jsonb,boolean),
  private.member_permission_groups(uuid,uuid,jsonb,jsonb,boolean),public.member_permission_groups(uuid,uuid,jsonb,jsonb,boolean)
  from public,anon,authenticated,service_role;
grant execute on function public.issue_group_invitation(uuid,text,text,text,text,text,uuid,boolean,jsonb),
  private.issue_group_invitation(uuid,text,text,text,text,text,uuid,boolean,jsonb),
  private.workspace_permission_groups(uuid,uuid),public.workspace_permission_groups(uuid,uuid),
  private.save_permission_group(uuid,uuid,integer,text,text,jsonb,boolean),public.save_permission_group(uuid,uuid,integer,text,text,jsonb,boolean),
  private.member_permission_groups(uuid,uuid,jsonb,jsonb,boolean),public.member_permission_groups(uuid,uuid,jsonb,jsonb,boolean)
  to authenticated;
notify pgrst,'reload schema';
