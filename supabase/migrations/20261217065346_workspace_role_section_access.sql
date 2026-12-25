set local lock_timeout='5s';

alter table private.workspace_builtin_permissions
  add column section_levels jsonb not null default '{}' check(jsonb_typeof(section_levels)='object');
alter table private.workspace_custom_roles
  add column section_levels jsonb not null default '{}' check(jsonb_typeof(section_levels)='object');

create table private.workspace_role_access_audit (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  actor_id uuid not null,
  role_key text not null,
  changed_at timestamptz not null default clock_timestamp(),
  before_settings jsonb,
  after_settings jsonb not null
);
alter table private.workspace_role_access_audit enable row level security;
revoke all on private.workspace_role_access_audit from public,anon,authenticated,service_role;

-- This pure expression can inline into the per-row visibility checks.
create function private.cap_section_level(actual text, ceiling text)
returns text language sql immutable as $$
  select case when ceiling is null or actual is null then actual else
    (array['view','editor','full'])[least(pg_catalog.array_position(array['view','editor','full'],actual),
      pg_catalog.array_position(array['view','editor','full'],ceiling))] end
$$;

create or replace function private.ungrouped_section_level(wid uuid,actor uuid,feature_name text)
returns text language sql stable security definer set search_path='' as $$
  select case when private.is_platform_admin_actor(actor) then 'full'
    else (select case when m.role='owner' then 'full' when b.read_only then 'view'
      else private.cap_section_level(coalesce(s.levels->>feature_name,m.access_level),
        case when m.custom_role_id is null then b.section_levels->>feature_name
          else (select c.section_levels->>feature_name from private.workspace_custom_roles c
            where c.workspace_id=m.workspace_id and c.id=m.custom_role_id) end) end
      from public.workspace_members m
      left join private.workspace_member_section_levels s on s.workspace_id=m.workspace_id and s.user_id=actor and m.custom_role_id is null
      left join private.workspace_builtin_permissions b on b.workspace_id=m.workspace_id and b.role_code=m.role and m.custom_role_id is null
      where m.workspace_id=wid and m.user_id=actor) end
$$;

create or replace function private.section_decision(wid uuid,actor uuid,feature_name text,preview uuid[] default null)
returns table(allowed boolean,access_level text,source text)
language plpgsql stable security definer set search_path='' as $$
declare group_level text; individual text; ceiling text; excluded boolean; role_cap text;
begin
  if private.account_is_approved(actor) is not true then
    return query select false,'view'::text,'Inactive account'::text;
    return;
  end if;
  allowed:=private.ungrouped_workspace_feature(wid,actor,feature_name);
  source:='Role and individual settings';
  -- The role level resolver also checks platform authority. Skip that duplicate
  -- lookup, retaining the same workspace and feature visibility check above.
  if private.is_platform_admin_actor(actor) then
    access_level:='full';
    return next;
    return;
  end if;
  access_level:=private.ungrouped_section_level(wid,actor,feature_name);
  if feature_name not in ('staff','integrations') then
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
          else (b.section_access->>feature_name)='false' or (o.settings->>feature_name)='false' end,
        coalesce(c.section_levels,b.section_levels)->>feature_name
      into individual,ceiling,excluded,role_cap from public.workspace_members m
      left join private.workspace_member_section_levels s on s.workspace_id=wid and s.user_id=actor and m.custom_role_id is null
      left join private.workspace_builtin_permissions b on b.workspace_id=wid and b.role_code=m.role and m.custom_role_id is null
      left join private.workspace_custom_roles c on c.workspace_id=m.workspace_id and c.id=m.custom_role_id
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
          if access_level is distinct from private.cap_section_level(access_level,role_cap) then
            access_level:=private.cap_section_level(access_level,role_cap);
            source:='Role section limit';
          else
            source:=case when individual is not null then 'Individual level'
            when access_level<>group_level then 'Role or member limit' else 'Permission groups' end;
          end if;
        end if;
      end if;
    end if;
  end if;
  return next;
end $$;

create or replace function private.read_workspace_builtin_permissions(wid uuid,builtin_role text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not private.is_platform_admin() or private.oauth_client() is not null
    or not exists(select 1 from public.workspaces w where w.id=wid) then raise insufficient_privilege; end if;
  return coalesce((select jsonb_build_object('sections',p.section_access,'readOnly',p.read_only,'levels',p.section_levels)
    from private.workspace_builtin_permissions p where p.workspace_id=wid and p.role_code=builtin_role),
    '{"sections":{},"readOnly":false,"levels":{}}'::jsonb);
end $$;

create or replace function private.staff_section_access(wid uuid,member uuid)
returns table(feature text,allowed boolean,override boolean,level_override text,access_level text,default_level text)
language sql stable security definer set search_path='' as $$
  select f.feature,f.allowed,f.override,s.levels->>f.feature,private.member_section_level(wid,member,f.feature),
    private.cap_section_level(private.effective_workspace_access(wid,member),b.section_levels->>f.feature)
  from private.staff_feature_access(wid,member) f
  left join private.workspace_member_section_levels s on s.workspace_id=wid and s.user_id=member
  left join public.workspace_members m on m.workspace_id=wid and m.user_id=member and m.custom_role_id is null
  left join private.workspace_builtin_permissions b on b.workspace_id=m.workspace_id and b.role_code=m.role
$$;

create function private.read_workspace_custom_role_editor(wid uuid,role_id uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('name',r.name,'access',r.access_level,'features',r.features,'levels',r.section_levels)
  from private.workspace_custom_roles r where r.workspace_id=wid and r.id=role_id
    and private.workspace_role(wid)='owner' and private.oauth_client() is null and private.current_account_is_approved()
$$;
create function public.read_workspace_custom_role_editor(wid uuid,role_id uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
  select private.read_workspace_custom_role_editor(wid,role_id)
$$;

create function private.valid_role_section_levels(levels jsonb, allowed text[])
returns boolean language plpgsql immutable set search_path='' as $$
begin
  if jsonb_typeof(levels) is distinct from 'object' then return false; end if;
  return not exists(select from jsonb_each_text(levels) e
    where not e.key=any(allowed) or e.value is null or e.value not in ('view','editor','full'));
end $$;

create function private.save_workspace_builtin_section_access(wid uuid,builtin_role text,sections jsonb,restrict_writes boolean,
  levels jsonb,expected jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare before_settings jsonb; member_ids uuid[];
begin
  if not private.is_platform_admin() or private.oauth_client() is not null or builtin_role is null or builtin_role='owner'
    then raise insufficient_privilege; end if;
  if not private.valid_role_section_levels(levels,private.workspace_feature_names()) then raise check_violation; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,38));
  before_settings:=private.read_workspace_builtin_permissions(wid,builtin_role);
  if expected is distinct from before_settings then raise sqlstate 'PT409'; end if;

  perform private.save_workspace_builtin_permissions(wid,builtin_role,sections,restrict_writes);
  if levels->>'time'='view' and coalesce(before_settings->'levels'->>'time','')<>'view' then
    select array_agg(m.user_id order by m.user_id) into member_ids from public.workspace_members m
      where m.workspace_id=wid and m.role=builtin_role and m.custom_role_id is null
      and not private.is_platform_admin_actor(m.user_id);
    perform pg_advisory_xact_lock(hashtextextended(member_id::text,5)) from unnest(member_ids) member_id order by member_id;
    perform private.stop_custom_role_timers(wid,member_ids);
  end if;
  update private.workspace_builtin_permissions p set section_levels=levels where p.workspace_id=wid and p.role_code=builtin_role;
  insert into private.workspace_role_access_audit(workspace_id,actor_id,role_key,before_settings,after_settings)
    values(wid,auth.uid(),builtin_role,before_settings,private.read_workspace_builtin_permissions(wid,builtin_role));
end $$;
create function public.save_workspace_builtin_section_access(wid uuid,builtin_role text,sections jsonb,restrict_writes boolean,
  levels jsonb,expected jsonb)
returns void language sql security invoker set search_path='' as $$
  select private.save_workspace_builtin_section_access(wid,builtin_role,sections,restrict_writes,levels,expected)
$$;

create function private.save_workspace_custom_section_access(wid uuid,role_id uuid,role_name text,role_access text,
  allowed_features text[],levels jsonb,expected jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare before_settings jsonb; saved_role uuid; member_ids uuid[];
begin
  if private.workspace_role(wid) is distinct from 'owner' or private.oauth_client() is not null or
    not private.current_account_is_approved() then raise insufficient_privilege; end if;
  if not private.valid_role_section_levels(levels,private.workspace_custom_role_features())
    or not private.valid_role_section_levels(levels,allowed_features)
    or exists(select from jsonb_each_text(levels) p where private.cap_section_level(role_access,p.value)<>p.value)
    then raise check_violation; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,38));
  if role_id is not null then
    before_settings:=private.read_workspace_custom_role_editor(wid,role_id);
    if before_settings is null then raise no_data_found; end if;
  end if;
  if expected is distinct from before_settings then raise sqlstate 'PT409'; end if;

  saved_role:=private.save_workspace_custom_role(wid,role_id,role_name,role_access,allowed_features);
  if levels->>'time'='view' and before_settings is not null and coalesce(before_settings->'levels'->>'time','')<>'view' then
    select array_agg(m.user_id order by m.user_id) into member_ids from public.workspace_members m
      where m.workspace_id=wid and m.custom_role_id=saved_role and not private.is_platform_admin_actor(m.user_id);
    perform pg_advisory_xact_lock(hashtextextended(member_id::text,5)) from unnest(member_ids) member_id order by member_id;
    perform private.stop_custom_role_timers(wid,member_ids);
  end if;
  update private.workspace_custom_roles r set section_levels=levels where r.workspace_id=wid and r.id=saved_role;
  insert into private.workspace_role_access_audit(workspace_id,actor_id,role_key,before_settings,after_settings)
    values(wid,auth.uid(),saved_role::text,before_settings,private.read_workspace_custom_role_editor(wid,saved_role));
  return saved_role;
end $$;
create function public.save_workspace_custom_section_access(wid uuid,role_id uuid,role_name text,role_access text,
  allowed_features text[],levels jsonb,expected jsonb)
returns uuid language sql security invoker set search_path='' as $$
  select private.save_workspace_custom_section_access(wid,role_id,role_name,role_access,allowed_features,levels,expected)
$$;

revoke all on function private.cap_section_level(text,text),private.valid_role_section_levels(jsonb,text[])
  from public,anon,authenticated,service_role;
revoke all on function private.read_workspace_custom_role_editor(uuid,uuid),public.read_workspace_custom_role_editor(uuid,uuid),
  private.save_workspace_builtin_section_access(uuid,text,jsonb,boolean,jsonb,jsonb),
  public.save_workspace_builtin_section_access(uuid,text,jsonb,boolean,jsonb,jsonb),
  private.save_workspace_custom_section_access(uuid,uuid,text,text,text[],jsonb,jsonb),
  public.save_workspace_custom_section_access(uuid,uuid,text,text,text[],jsonb,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function private.read_workspace_custom_role_editor(uuid,uuid),public.read_workspace_custom_role_editor(uuid,uuid),
  private.save_workspace_builtin_section_access(uuid,text,jsonb,boolean,jsonb,jsonb),
  public.save_workspace_builtin_section_access(uuid,text,jsonb,boolean,jsonb,jsonb),
  private.save_workspace_custom_section_access(uuid,uuid,text,text,text[],jsonb,jsonb),
  public.save_workspace_custom_section_access(uuid,uuid,text,text,text[],jsonb,jsonb) to authenticated;
notify pgrst,'reload schema';
