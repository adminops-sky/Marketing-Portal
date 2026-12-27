-- Phase 1: teams and access.
-- Each workspace gets one list of teams, and a team can sit under another team. Before this, a team was a name typed on a person.
-- The CRM joins the section levels. An owner gets the CRM access of an admin. The shared queue and "team visibility" go away.
set local lock_timeout='4s';

create function pg_temp.patch(fn regprocedure,before_text text,after_text text) returns void language plpgsql as $$
declare body text:=pg_get_functiondef(fn);
begin
  if strpos(body,before_text)=0 then raise exception '% changed near: %',fn,left(before_text,80); end if;
  execute replace(body,before_text,after_text);
end $$;

-- 1. Teams and the people in them. Only the functions below read or change these tables.
create table private.teams(
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  name text not null check(name=btrim(name) and length(name) between 1 and 50 and name !~ '[,[:cntrl:]]'),
  parent_id uuid check(parent_id<>id),
  primary key(workspace_id,id),
  foreign key(workspace_id,parent_id) references private.teams(workspace_id,id)
);
create unique index teams_name on private.teams(workspace_id,lower(name));
create index teams_parent on private.teams(workspace_id,parent_id);
create table private.team_members(
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  team_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  primary key(workspace_id,team_id,user_id),
  foreign key(workspace_id,team_id) references private.teams(workspace_id,id)
);
create index team_members_person on private.team_members(user_id,workspace_id);
alter table private.teams enable row level security;
alter table private.team_members enable row level security;
revoke all on private.teams,private.team_members from public,anon,authenticated,service_role;

-- 2. Every workspace has the team "General". Typed names become teams, and people keep the teams they have.
insert into private.teams(workspace_id,name) select id,'General' from public.workspaces;
insert into private.teams(workspace_id,name)
  -- Two spellings of one name, such as "East" and "east", stop the migration here. Merging them would widen who sees which leads.
  select distinct workspace_id,name from (
    select workspace_id,unnest(teams) name from public.crm_workspace_access
    union all select workspace_id,unnest(teams) from private.crm_admin_duties
    union all select workspace_id,team from public.crm_lead_records
    union all select workspace_id,team from private.crm_targets where team is not null
    union all select workspace_id,config->>'fallback' from private.crm_routing_settings where config->>'fallback'<>''
    union all select workspace_id,r->>'team' from private.crm_routing_settings,jsonb_array_elements(config->'rules') r where r->>'team'<>''
  ) used where name<>'General';
insert into private.team_members(workspace_id,team_id,user_id)
  select p.workspace_id,t.id,p.user_id from (
    select workspace_id,user_id,unnest(teams) name from public.crm_workspace_access
    union select workspace_id,user_id,unnest(teams) from private.crm_admin_duties
  ) p join private.teams t on t.workspace_id=p.workspace_id and t.name=p.name;

create function private.add_default_team() returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into private.teams(workspace_id,name) values(new.id,'General');
  return null;
end $$;
create trigger add_default_team after insert on public.workspaces for each row execute function private.add_default_team();

-- The person's own teams first, then every team below them when asked for.
create function private.team_names(wid uuid,person uuid,below boolean) returns text[] language plpgsql stable set search_path='' as $$
begin
  if not below then return array(select t.name from private.team_members m join private.teams t on t.workspace_id=m.workspace_id and t.id=m.team_id
    where m.workspace_id=wid and m.user_id=person order by t.name); end if;
  return (with recursive tree(id,name,depth) as (
    select t.id,t.name,0 from private.team_members m join private.teams t on t.workspace_id=m.workspace_id and t.id=m.team_id
      where m.workspace_id=wid and m.user_id=person
    union all
    select t.id,t.name,tree.depth+1 from tree join private.teams t on t.workspace_id=wid and t.parent_id=tree.id
  ) cycle id set looped using path
  select coalesce(array_agg(name order by depth,name),'{}') from (select name,min(depth) depth from tree group by name) x);
end $$;

-- 3. CRM sections in the section levels. A portal role or a read-only setting does not limit the CRM on its own,
--    because the CRM role decides that. Only a level set for a CRM section does. Nobody's current sections change.
create or replace function private.workspace_feature_names() returns text[] language sql immutable set search_path='' as $$
  select array['portfolio','listening','reports','projects','tasks','campaigns','time','accounts',
    'assets','integrations','team','staff','crm_leads','crm_reports','crm_settings']::text[]
$$;
update private.workspace_custom_roles set features=features||array['crm_leads','crm_reports','crm_settings'];
select pg_temp.patch('private.ungrouped_section_level(uuid,uuid,text)',
  $q$when b.read_only then 'view'$q$,$q$when b.read_only and not starts_with(feature_name,'crm_') then 'view'$q$);
select pg_temp.patch('private.ungrouped_section_level(uuid,uuid,text)',
  $q$coalesce(s.levels->>feature_name,m.access_level)$q$,
  $q$coalesce(s.levels->>feature_name,case when starts_with(feature_name,'crm_') then 'full' else m.access_level end)$q$);
select pg_temp.patch('private.section_decision(uuid,uuid,text,uuid[])',
  $q$case when b.read_only or m.role='viewer'$q$,$q$case when starts_with(feature_name,'crm_') then 'full' when b.read_only or m.role='viewer'$q$);
select pg_temp.patch('private.staff_section_access(uuid,uuid)',
  $q$private.cap_section_level(private.effective_workspace_access(wid,member),$q$,
  $q$private.cap_section_level(case when starts_with(f.feature,'crm_') then 'full' else private.effective_workspace_access(wid,member) end,$q$);

-- Cuts a CRM role down to the person's levels: 0 none, 1 view, 2 edit, 3 full. It never adds a permission.
create function private.crm_within_sections(wid uuid,actor uuid,viewer jsonb) returns jsonb language plpgsql stable set search_path='' as $$
declare sections text[]:=array['crm_leads','crm_reports','crm_settings'];
begin
  -- This runs for every lead on a page, and few people have a CRM level. So the full rules run only when one is set:
  -- in a custom portal role, for the portal role, for the person, or in one of their permission groups.
  if not exists(select from public.workspace_members m
    left join private.workspace_builtin_permissions b on b.workspace_id=wid and b.role_code=m.role
    left join private.workspace_feature_overrides o on o.workspace_id=wid and o.user_id=actor
    left join private.workspace_member_section_levels s on s.workspace_id=wid and s.user_id=actor
    where m.workspace_id=wid and m.user_id=actor and (m.custom_role_id is not null
      or b.section_access ?| sections or b.section_levels ?| sections or o.settings ?| sections or s.levels ?| sections
      or exists(select from private.workspace_member_permission_groups g join private.permission_group_permissions p
        on p.workspace_id=g.workspace_id and p.group_id=g.group_id
        where g.workspace_id=wid and g.user_id=actor and p.feature=any(sections))))
    then return viewer||jsonb_build_object('recycle',viewer->>'code'='crm_admin'); end if;
  return (with levels as materialized (
    select section,case when d.allowed then array_position(array['view','editor','full'],d.access_level) else 0 end n
    from unnest(sections) section cross join lateral private.section_decision(wid,actor,section) d
  ), have as (
    select max(n) filter(where section='crm_leads') leads,max(n) filter(where section='crm_settings') settings from levels
  ), kept as (
    select coalesce(jsonb_agg(p.code order by p.place),'[]') codes
    from jsonb_array_elements_text(viewer->'permissions') with ordinality p(code,place)
    join (values
      ('contacts','crm_leads',1),('history','crm_leads',1),('fields_view','crm_leads',1),
      ('create','crm_leads',2),('edit','crm_leads',2),('edit_team','crm_leads',2),('fields_edit','crm_leads',2),
      ('whatsapp','crm_leads',2),('assign','crm_leads',2),('approve','crm_leads',2),('ai','crm_leads',2),
      ('export','crm_leads',3),('delete','crm_leads',3),
      ('reports','crm_reports',1),('revenue','crm_reports',1),
      ('settings','crm_settings',2),('fields_manage','crm_settings',2),
      ('integrations','crm_settings',3),('ai_budget','crm_settings',3),('roles','crm_settings',3)
    ) needs(code,section,n) using(code)
    join levels l on l.section=needs.section and l.n>=needs.n cross join have
    -- The reports read scope "none" as a totals-only role and show the whole workspace.
    -- So when Leads are closed for a role that normally sees leads, its reports close too.
    where needs.section<>'crm_reports' or have.leads>0 or viewer->>'scope'='none'
  )
  select case when leads=3 and settings=3 then v else v-'administrator' end
  from have,kept cross join lateral (select viewer||jsonb_build_object('permissions',codes,
    'scope',case when leads>0 then viewer->>'scope' else 'none' end,
    'recycle',viewer->>'code'='crm_admin' and leads=3) v) cut);
end $$;

-- 4. CRM roles. A Manager now sees revenue and a Team Leader sees reports, both for their own teams and the teams below.
create or replace function private.crm_catalog(wid uuid)
returns table(code text,name text,scope text,permissions text[],builtin boolean) language sql stable set search_path='' as $$
  values
    ('crm_admin','CRM Admin','none','{roles,settings,integrations,ai_budget,fields_manage}'::text[],true),
    ('sales_manager','Manager','team','{create,contacts,history,assign,approve,edit,edit_team,fields_view,fields_edit,reports,revenue}',true),
    ('team_leader','Team Leader','team','{create,contacts,history,assign,edit,edit_team,fields_view,fields_edit,reports}',true),
    ('sales_agent','Sales','assigned','{create,contacts,history,whatsapp,edit,fields_view,fields_edit}',true),
    ('telesales','Telesales','assigned','{create,contacts,history,edit,fields_view,fields_edit}',true),
    ('marketing','Marketing','none','{reports}',true),
    ('management','Management / MD','none','{reports,revenue}',true)
  union all
  select id::text,name,scope,permissions,false from private.crm_roles where workspace_id=wid
$$;
update private.crm_roles set permissions=array_remove(permissions,'claim') where 'claim'=any(permissions);

create or replace function private.crm_is_admin(wid uuid,actor uuid) returns boolean language sql stable set search_path='' as $$
  select private.is_platform_admin_actor(actor) or exists(select from public.workspace_members
    where workspace_id=wid and user_id=actor and role in ('owner','admin') and custom_role_id is null)
$$;

-- The website that is live now still reads "mode", so it stays with its default value.
create or replace function private.crm_for_member(wid uuid,actor uuid) returns jsonb language plpgsql stable set search_path='' as $$
declare viewer jsonb;
begin
  if private.account_is_approved(actor) is not true or not exists(select from auth.users u where u.id=actor
    and (u.invited_at is null or coalesce(u.encrypted_password,'')<>'')
    and (u.banned_until is null or u.banned_until<=now())) then return null; end if;
  if private.crm_is_admin(wid,actor) then
    select jsonb_build_object('administrator',true,'code','crm_admin','builtin',true,'name',
      case when private.is_platform_admin_actor(actor) then 'Super Admin'
        when exists(select from public.workspace_members where workspace_id=wid and user_id=actor and role='owner') then 'Owner' else 'Admin' end,
      'duty',(select role_code from private.crm_admin_duties where workspace_id=wid and user_id=actor),
      'scope','workspace','mode','assigned','teams',private.team_names(wid,actor,false),
      'permissions','["roles","settings","integrations","ai_budget","fields_manage","fields_view","fields_edit",
        "create","contacts","history","whatsapp","edit","edit_team","assign","approve","export","delete","ai","reports","revenue"]'::jsonb)
    into viewer from public.workspaces where id=wid;
  else
    select to_jsonb(c)||jsonb_build_object('mode','assigned','teams',private.team_names(wid,actor,c.scope='team')) into viewer
    from public.crm_workspace_access g join private.crm_catalog(wid) c on c.code=coalesce(g.custom_role_id::text,g.role_code)
    where g.workspace_id=wid and g.user_id=actor;
  end if;
  return private.crm_within_sections(wid,actor,viewer);
end $$;

create or replace function private.crm_staff(wid uuid)
returns table(id uuid,name text,code text,teams text[],administrator boolean) language sql stable set search_path='' as $$
  select u.id,coalesce(nullif(m.display_name,''),u.email,u.id::text),
    case when a.admin then d.role_code else coalesce(g.custom_role_id::text,g.role_code) end,
    private.team_names(wid,u.id,false),a.admin
  from (select user_id from public.workspace_members where workspace_id=wid
    union select user_id from private.platform_administrators) staff
  join auth.users u on u.id=staff.user_id
  cross join lateral (select private.crm_is_admin(wid,u.id) admin) a
  left join public.workspace_members m on m.workspace_id=wid and m.user_id=u.id
  left join public.crm_workspace_access g on g.workspace_id=wid and g.user_id=u.id
  left join private.crm_admin_duties d on d.workspace_id=wid and d.user_id=u.id
  where (private.is_platform_admin() or not exists(select from private.platform_administrators p where p.user_id=u.id))
    and private.account_is_approved(u.id)
$$;

-- 5. Which leads a person sees: all, their teams and the teams below, or only their own.
create or replace function private.crm_visible(viewer jsonb,actor uuid,owner_id uuid,team text) returns boolean
language sql immutable set search_path='' as $$
  select coalesce(case viewer->>'scope'
    when 'workspace' then true
    when 'team' then viewer->'teams' ? team
    when 'assigned' then actor=owner_id
    else false end,false)
$$;
create or replace function private.crm_can_recycle(v jsonb,actor uuid,owner_id uuid,team text) returns boolean
language sql immutable set search_path='' as $$
  select coalesce((v->>'recycle')::boolean or (
    v->'permissions' ? 'delete' and private.crm_visible(v,actor,owner_id,team)
    and (actor=owner_id or v->'permissions' ? 'edit_team')),false)
$$;
select pg_temp.patch('private.crm_recycle(uuid,jsonb)',
  $q$(v->>'code'='crm_admin' or v->'permissions' ? 'delete')$q$,$q$((v->>'recycle')::boolean or v->'permissions' ? 'delete')$q$);

-- 6. Reading and changing access. Both now need the "roles" permission, so a limited settings level closes them too.
create or replace function private.crm_settings(wid uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if (private.crm_context(wid)->'permissions' ? 'roles') is not true then raise insufficient_privilege; end if;
  return jsonb_build_object(
    'revision',coalesce((select revision from private.crm_config where workspace_id=wid),'00000000-0000-0000-0000-000000000000'),
    'mode','assigned',
    'teams',(select jsonb_agg(jsonb_build_object('id',id,'name',name,'parent',parent_id) order by name) from private.teams where workspace_id=wid),
    'roles',(select jsonb_agg(r order by builtin desc,name) from private.crm_catalog(wid) r),
    'members',coalesce((select jsonb_agg(s order by name,id) from private.crm_staff(wid) s),'[]'),
    'history',coalesce((select jsonb_agg(h order by changed_at desc) from (
      select changed_at,actor,kind,subject,before_value,after_value from private.crm_history
      where workspace_id=wid order by changed_at desc limit 100) h),'[]')
  );
end $$;

create or replace function private.crm_update(wid uuid,expected uuid,change jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare
  cfg private.crm_config;
  action text:=change->>'kind';
  target uuid:=(change->>'id')::uuid;
  above uuid:=(change->>'parent')::uuid;
  code_arg text:=change->>'code';
  role_name text:=btrim(change->>'name');
  role_scope text:=change->>'scope';
  admin_target boolean;
  perms text[];
  groups_arg text[];
  before_data jsonb;
  after_data jsonb;
begin
  if (private.crm_context(wid)->'permissions' ? 'roles') is not true then raise insufficient_privilege; end if;
  insert into private.crm_config(workspace_id,revision) values(wid,'00000000-0000-0000-0000-000000000000')
    on conflict do nothing;
  select * into strict cfg from private.crm_config where workspace_id=wid for update;
  if cfg.revision is distinct from expected then raise sqlstate 'PT409'; end if;
  if (private.crm_context(wid)->'permissions' ? 'roles') is not true then raise insufficient_privilege; end if;

  if action='member' then
    admin_target:=private.crm_is_admin(wid,target);
    if (target=auth.uid() and not admin_target) or not exists(select from private.crm_staff(wid) s where s.id=target)
      or (admin_target and not private.crm_context(wid) ? 'administrator') then raise insufficient_privilege; end if;
    groups_arg:=array(select distinct btrim(t) from jsonb_array_elements_text(change->'teams') t order by 1);
    if not change ?& array['code','teams']
      or exists(select from unnest(groups_arg) g where not exists(select from private.teams t where t.workspace_id=wid and t.name=g))
      or (code_arg is not null and not exists(select from private.crm_catalog(wid) where code=code_arg))
      or (not admin_target and code_arg='team_leader' and cardinality(groups_arg)<>1)
      or (not admin_target and code_arg='sales_manager' and cardinality(groups_arg)=0) then raise check_violation; end if;
    before_data:=jsonb_build_object('teams',private.team_names(wid,target,false));
    after_data:=jsonb_build_object('teams',groups_arg);
    if admin_target then
      before_data:=before_data||jsonb_build_object('role_code',(select role_code from private.crm_admin_duties where workspace_id=wid and user_id=target));
      after_data:=after_data||jsonb_build_object('role_code',code_arg);
      insert into private.crm_admin_duties(workspace_id,user_id,role_code) values(wid,target,code_arg)
        on conflict(workspace_id,user_id) do update set role_code=excluded.role_code;
    elsif code_arg is null then
      delete from public.crm_workspace_access where workspace_id=wid and user_id=target;
    else
      insert into public.crm_workspace_access(workspace_id,user_id,role_code,custom_role_id)
        select wid,target,case when builtin then code else 'custom' end,
          case when not builtin then code::uuid end from private.crm_catalog(wid) where code=code_arg
        on conflict(workspace_id,user_id) do update set role_code=excluded.role_code,custom_role_id=excluded.custom_role_id;
    end if;
    delete from private.team_members m using private.teams t where m.workspace_id=wid and m.user_id=target
      and t.workspace_id=wid and t.id=m.team_id and not t.name=any(groups_arg);
    insert into private.team_members(workspace_id,team_id,user_id)
      select wid,id,target from private.teams where workspace_id=wid and name=any(groups_arg) on conflict do nothing;
    -- The trigger on crm_workspace_access records a changed role.
    if before_data=after_data then return; end if;
  elsif action='team' then
    if target is not null then
      select jsonb_build_object('name',t.name,'parent',p.name) into before_data from private.teams t
        left join private.teams p on p.workspace_id=wid and p.id=t.parent_id where t.workspace_id=wid and t.id=target;
      if not found then raise no_data_found; end if;
    end if;
    if (change->>'remove')::boolean then
      if before_data is null or lower(before_data->>'name')='general' then raise check_violation; end if;
      -- People and teams below are kept by foreign keys. These still hold the name of the team.
      if exists(select from public.crm_lead_records where workspace_id=wid and team=before_data->>'name')
        or exists(select from private.crm_targets where workspace_id=wid and team=before_data->>'name')
        or exists(select from private.crm_assignment_reviews where workspace_id=wid and destination=before_data->>'name')
        or exists(select from private.crm_routing_settings where workspace_id=wid and (config->>'fallback'=before_data->>'name'
          or config->'rules' @> jsonb_build_array(jsonb_build_object('team',before_data->>'name')))) then raise foreign_key_violation; end if;
      delete from private.teams where workspace_id=wid and id=target;
    elsif target is null then
      insert into private.teams(workspace_id,name,parent_id) values(wid,role_name,above) returning id into target;
    else
      -- shortcut: a team can move but not be renamed, until leads hold the team itself instead of its name (phase 2).
      if role_name is not null or exists(with recursive below(id) as (select target union
          select t.id from below join private.teams t on t.workspace_id=wid and t.parent_id=below.id)
        select from below where id=above) then raise check_violation; end if;
      update private.teams set parent_id=above where workspace_id=wid and id=target;
    end if;
    select jsonb_build_object('name',t.name,'parent',p.name) into after_data from private.teams t
      left join private.teams p on p.workspace_id=wid and p.id=t.parent_id where t.workspace_id=wid and t.id=target;
  elsif action='role' then
    perms := array(select distinct p from jsonb_array_elements_text(change->'permissions') p order by 1);
    if not (perms <@ array['create','reports','revenue','contacts','history','whatsapp','edit','edit_team','assign',
        'approve','export','delete','ai','settings','integrations','ai_budget','fields_manage','fields_view','fields_edit'])
      or ('create'=any(perms) and not 'contacts'=any(perms))
      or ('whatsapp'=any(perms) and not 'contacts'=any(perms))
      or ('fields_edit'=any(perms) and not 'fields_view'=any(perms))
      or ('edit_team'=any(perms) and not 'edit'=any(perms))
      or (role_scope='none' and perms && array['create','contacts','history','whatsapp','edit','assign','approve','export','delete','fields_view','fields_edit'])
      or exists(select from private.crm_catalog(wid) where builtin and lower(name)=lower(role_name))
      or role_name ~ '[[:cntrl:]]' then raise check_violation; end if;
    if target is null then
      insert into private.crm_roles(workspace_id,name,scope,permissions) values(wid,role_name,role_scope,perms)
        returning id into target;
    else
      select to_jsonb(r) into before_data from private.crm_roles r where workspace_id=wid and id=target;
      if not found then raise insufficient_privilege; end if;
      update private.crm_roles set name=role_name,scope=role_scope,permissions=perms
        where workspace_id=wid and id=target;
    end if;
    select to_jsonb(r) into after_data from private.crm_roles r where workspace_id=wid and id=target;
  else raise check_violation;
  end if;
  insert into private.crm_history(workspace_id,actor,kind,subject,before_value,after_value)
    values(wid,auth.uid(),action,target::text,before_data,after_data);
  update private.crm_config set revision=gen_random_uuid() where workspace_id=wid;
end $$;

-- A change of teams alone no longer writes an empty role change to the history.
select pg_temp.patch('private.crm_grant_log()','if exists(select from public.workspaces where id=wid) then',
  'if old is distinct from new and exists(select from public.workspaces where id=wid) then');

-- Someone who leaves a workspace leaves its teams. Owners now have the same extra CRM duty as admins, so it is cleared the same way.
create or replace function private.clear_workspace_admin_duties() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if tg_table_name='platform_administrators' then
    delete from private.workspace_admin_duties where user_id=old.user_id;
    delete from private.crm_admin_duties where user_id=old.user_id;
    delete from private.team_members t where t.user_id=old.user_id and not exists(select from public.workspace_members m
      where m.workspace_id=t.workspace_id and m.user_id=t.user_id);
  elsif not exists(select from private.platform_administrators where user_id=old.user_id) then
    if old.role='admin' then
      delete from private.workspace_admin_duties where workspace_id=old.workspace_id and user_id=old.user_id;
    end if;
    delete from private.crm_admin_duties where workspace_id=old.workspace_id and user_id=old.user_id;
    if new.workspace_id is distinct from old.workspace_id then
      delete from private.team_members where workspace_id=old.workspace_id and user_id=old.user_id;
    end if;
  end if;
  return null;
end $$;

-- 7. Remove the shared queue, "team visibility" and the typed team names, which section 2 already copied.
drop function public.crm_queue(uuid);
drop function public.crm_queue_action(uuid,uuid,text);
drop function private.crm_queue(uuid);
drop function private.crm_queue_action(uuid,uuid,text);
drop function private.crm_base_queue_action(uuid,uuid,text);
update public.crm_lead_records set released=false where released;
alter table private.crm_config drop column mode;
alter table public.crm_workspace_access drop column teams;
alter table private.crm_admin_duties drop column teams;

revoke all on function private.add_default_team(),private.team_names(uuid,uuid,boolean),private.crm_within_sections(uuid,uuid,jsonb)
  from public,anon,authenticated,service_role;
drop function pg_temp.patch(regprocedure,text,text);
notify pgrst,'reload schema';
