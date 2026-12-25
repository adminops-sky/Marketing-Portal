-- An administrator's operational role and teams never replace their administrative authority.
set local lock_timeout='3s';
create table private.crm_admin_duties(
  workspace_id uuid references public.workspaces on delete cascade,
  user_id uuid references auth.users on delete cascade,
  role_code text, teams text[] not null default '{}',
  primary key(workspace_id,user_id)
);
create index crm_duties_user on private.crm_admin_duties(user_id);
revoke all on private.crm_admin_duties from public,anon,authenticated,service_role;
alter table private.crm_admin_duties enable row level security;

create function private.crm_is_admin(wid uuid,actor uuid) returns boolean
language sql stable set search_path='' as $$
  select private.is_platform_admin_actor(actor) or exists(select from public.workspace_members
    where workspace_id=wid and user_id=actor and role='admin' and custom_role_id is null)
$$;

create or replace function private.crm_catalog(wid uuid)
returns table(code text,name text,scope text,permissions text[],builtin boolean)
language sql stable set search_path='' as $$
  values
    ('crm_admin','CRM Admin','none','{roles,settings,integrations,ai_budget,fields_manage}'::text[],true),
    ('sales_manager','Sales Manager','team','{create,contacts,history,assign,approve,edit,edit_team,fields_view,fields_edit,reports}',true),
    ('team_leader','Team Leader','team','{create,contacts,history,assign,edit,edit_team,fields_view,fields_edit}',true),
    ('sales_agent','Sales Agent','assigned','{create,contacts,history,whatsapp,edit,claim,fields_view,fields_edit}',true),
    ('marketing','Marketing','none','{reports}',true),
    ('management','Management / MD','none','{reports,revenue}',true)
  union all
  select id::text,name,scope,permissions,false from private.crm_roles where workspace_id=wid
$$;

create function private.crm_staff(wid uuid)
returns table(id uuid,name text,code text,teams text[],administrator boolean)
language sql stable set search_path='' as $$
  select u.id,coalesce(nullif(m.display_name,''),u.email,u.id::text),
    case when a.admin then d.role_code else coalesce(g.custom_role_id::text,g.role_code) end,
    case when a.admin then coalesce(d.teams,'{}') else coalesce(g.teams,'{}') end,a.admin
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

create or replace function private.crm_for_member(wid uuid, actor uuid)
returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object('administrator',true,'code','crm_admin','builtin',true,'name',
    case when private.is_platform_admin_actor(actor) then 'Super Admin' else 'Admin' end,
    'duty',d.role_code,'scope','workspace','mode',coalesce(c.mode,'assigned'),'teams',coalesce(d.teams,'{}'),
    'permissions','["roles","settings","integrations","ai_budget","fields_manage","fields_view","fields_edit",
      "create","contacts","history","whatsapp","edit","edit_team","claim","assign","approve","export","delete","ai","reports","revenue"]'::jsonb)
  from public.workspaces w join auth.users u on u.id=actor
  left join private.crm_admin_duties d on d.workspace_id=w.id and d.user_id=actor
  left join private.crm_config c on c.workspace_id=w.id
  where w.id=wid and private.crm_is_admin(wid,actor) and private.account_is_approved(actor)
    and (u.invited_at is null or coalesce(u.encrypted_password,'')<>'')
    and (u.banned_until is null or u.banned_until<=now())
  union all
  select to_jsonb(r) || jsonb_build_object('teams',g.teams,'mode',coalesce(c.mode,'assigned'))
  from public.crm_workspace_access g
  join private.crm_catalog(wid) r on r.code=coalesce(g.custom_role_id::text,g.role_code)
  left join private.crm_config c using(workspace_id)
  join auth.users u on u.id=g.user_id
  where g.workspace_id=wid and g.user_id=actor and not private.crm_is_admin(wid,actor) and private.account_is_approved(actor)
    and (u.invited_at is null or coalesce(u.encrypted_password,'')<>'')
    and (u.banned_until is null or u.banned_until<=now())
$$;

create or replace function private.crm_settings(wid uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if private.crm_context(wid)->>'code' is distinct from 'crm_admin' then
    raise insufficient_privilege;
  end if;
  return jsonb_build_object(
    'revision',coalesce((select revision from private.crm_config where workspace_id=wid),'00000000-0000-0000-0000-000000000000'),
    'mode',coalesce((select mode from private.crm_config where workspace_id=wid),'assigned'),
    'roles',(select jsonb_agg(r order by builtin desc,name) from private.crm_catalog(wid) r),
    'members',coalesce((select jsonb_agg(s order by name,id) from private.crm_staff(wid) s),'[]'),
    'history',coalesce((select jsonb_agg(h order by changed_at desc) from (
      select changed_at,actor,kind,subject,before_value,after_value from private.crm_history
      where workspace_id=wid order by changed_at desc limit 100) h),'[]')
  );
end $$;

create or replace function private.crm_update(wid uuid, expected uuid, change jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare
  cfg private.crm_config;
  action text := change->>'kind';
  target uuid := (change->>'id')::uuid;
  code_arg text := change->>'code';
  role_name text := btrim(change->>'name');
  role_scope text := change->>'scope';
  perms text[];
  groups_arg text[];
  before_data jsonb;
  after_data jsonb;
begin
  if private.crm_context(wid)->>'code' is distinct from 'crm_admin' then raise insufficient_privilege; end if;
  insert into private.crm_config(workspace_id,revision) values(wid,'00000000-0000-0000-0000-000000000000')
    on conflict do nothing;
  select * into strict cfg from private.crm_config where workspace_id=wid for update;
  if cfg.revision is distinct from expected then raise sqlstate 'PT409'; end if;
  if private.crm_context(wid)->>'code' is distinct from 'crm_admin' then raise insufficient_privilege; end if;

  if action='member' then
    if (target=auth.uid() and not private.crm_is_admin(wid,target)) or not exists(select from private.crm_staff(wid) s where s.id=target)
      then raise insufficient_privilege; end if;
    if private.crm_is_admin(wid,target) then
      if not (private.crm_context(wid) ? 'administrator') then raise insufficient_privilege; end if;
      groups_arg := array(select distinct btrim(t) from jsonb_array_elements_text(change->'teams') t order by 1);
      if cardinality(groups_arg)>30 or exists(select from unnest(groups_arg) t
        where t is null or length(t) not between 1 and 50 or t ~ '[,[:cntrl:]]')
        or (code_arg is not null and not exists(select from private.crm_catalog(wid) where code=code_arg))
        then raise check_violation; end if;
      select to_jsonb(x) into before_data from private.crm_admin_duties x where workspace_id=wid and user_id=target;
      insert into private.crm_admin_duties as d(workspace_id,user_id,role_code,teams) values(wid,target,code_arg,groups_arg)
        on conflict(workspace_id,user_id) do update set role_code=excluded.role_code,teams=excluded.teams
        returning to_jsonb(d) into after_data;
    elsif change->'code'='null'::jsonb then
      delete from public.crm_workspace_access where workspace_id=wid and user_id=target;
    else
      if not exists(select from private.crm_catalog(wid) where code=code_arg) then raise check_violation; end if;
      groups_arg := array(select distinct btrim(t) from jsonb_array_elements_text(change->'teams') t order by 1);
      if cardinality(groups_arg)>30 or exists(select from unnest(groups_arg) t
        where t is null or length(t) not between 1 and 50 or t ~ '[,[:cntrl:]]')
        or (code_arg='team_leader' and cardinality(groups_arg)<>1)
        or (code_arg='sales_manager' and cardinality(groups_arg)=0) then raise check_violation; end if;
      insert into public.crm_workspace_access(workspace_id,user_id,role_code,custom_role_id,teams)
        select wid,target,case when builtin then code else 'custom' end,
          case when not builtin then code::uuid end,groups_arg from private.crm_catalog(wid) where code=code_arg
        on conflict(workspace_id,user_id) do update set role_code=excluded.role_code,
          custom_role_id=excluded.custom_role_id,teams=excluded.teams;
    end if;
    if after_data is null then return; end if;
  elsif action='visibility' then
    before_data := to_jsonb(cfg.mode);
    update private.crm_config set mode=change->>'mode' where workspace_id=wid returning to_jsonb(mode) into after_data;
  elsif action='role' then
    perms := array(select distinct p from jsonb_array_elements_text(change->'permissions') p order by 1);
    if not (perms <@ array['create','reports','revenue','contacts','history','whatsapp','edit','edit_team','claim','assign',
        'approve','export','delete','ai','settings','integrations','ai_budget','fields_manage','fields_view','fields_edit'])
      or ('create'=any(perms) and not 'contacts'=any(perms))
      or ('whatsapp'=any(perms) and not 'contacts'=any(perms))
      or ('fields_edit'=any(perms) and not 'fields_view'=any(perms))
      or ('edit_team'=any(perms) and not 'edit'=any(perms))
      or (role_scope='none' and perms && array['create','contacts','history','whatsapp','edit','claim','assign','approve','export','delete','fields_view','fields_edit'])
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
    values(wid,auth.uid(),action,coalesce(target::text,'workspace'),before_data,after_data);
  update private.crm_config set revision=gen_random_uuid() where workspace_id=wid;
end $$;

create table private.crm_workflows(
  workspace_id uuid primary key references public.workspaces on delete cascade,
  config jsonb not null
);
create table private.crm_people(
  workspace_id uuid references public.workspaces on delete cascade,
  id uuid default gen_random_uuid(), name text not null, phone text not null,
  opt_out boolean not null default false, answers jsonb not null default '{}',
  customer_since timestamptz, converted_by text,
  primary key(workspace_id,id)
);
create index crm_people_phone on private.crm_people(workspace_id,phone);
create table private.crm_journeys(
  workspace_id uuid, lead_id uuid, person_id uuid not null, pipeline text not null, stage text not null,
  assigned_at timestamptz not null default now(), attempt timestamptz, connected timestamptz,
  review text, submitted_by uuid, qualified_at timestamptz, handoff_at timestamptz,
  closed text check(closed in ('won','lost','handoff')), deal jsonb,
  primary key(workspace_id,lead_id),
  foreign key(workspace_id,lead_id) references public.crm_leads on delete cascade,
  foreign key(workspace_id,person_id) references private.crm_people on delete cascade
);
create index crm_person_inquiries on private.crm_journeys(workspace_id,person_id);
create table private.crm_tasks(
  workspace_id uuid, id uuid default gen_random_uuid(), lead_id uuid not null,
  kind text not null check(kind in ('meeting','followup')), due timestamptz not null, note text,
  state text not null default 'scheduled' check(state in ('scheduled','held','no-show','cancelled','done')),
  feedback jsonb,
  primary key(workspace_id,id),
  foreign key(workspace_id,lead_id) references public.crm_leads on delete cascade
);
create index crm_tasks_inquiry on private.crm_tasks(workspace_id,lead_id,due);
create table private.crm_requests(
  workspace_id uuid references public.workspaces on delete cascade, actor uuid, token uuid, result jsonb,
  primary key(workspace_id,actor,token)
);
alter table private.crm_activity add column credited_to uuid, add column event jsonb not null default '{}';
revoke all on private.crm_workflows,private.crm_people,private.crm_journeys,private.crm_tasks,private.crm_requests
  from public,anon,authenticated,service_role;
alter table private.crm_workflows enable row level security;
alter table private.crm_people enable row level security;
alter table private.crm_journeys enable row level security;
alter table private.crm_tasks enable row level security;
alter table private.crm_requests enable row level security;

create function private.crm_rules(wid uuid) returns jsonb language sql stable set search_path='' as $$
  select coalesce((select config from private.crm_workflows where workspace_id=wid),'{
    "revision":"initial","method":"manual","selection":"automatic","conversion":"won",
    "attemptMinutes":15,"contactMinutes":60,"feedback":["Summary"],
    "outcomes":{"No answer":["due"],"Interested":["note","next"],"Not interested":["reason"],"Meeting scheduled":["due"],"Connected":[]},
    "fields":[],"pipelines":[{"name":"Sales","id":"sales","goal":"both","stages":[
      {"id":"new","name":"New","color":"#667085"},{"id":"working","name":"In progress","color":"#002FA7"},
      {"id":"qualified","name":"Qualified","color":"#FF4F00"}]}]}'::jsonb)
$$;

create function private.crm_field_allowed(f jsonb,v jsonb,writing boolean) returns boolean
language sql immutable set search_path='' as $$
  select coalesce(v->'permissions' ? 'fields_view' and (not writing or v->'permissions' ? 'fields_edit')
    and (v ? 'administrator' or (
      (coalesce(f->'read','[]')='[]'::jsonb or f->'read' ? (v->>'code')) and
      (not writing or coalesce(f->'write','[]')='[]'::jsonb or f->'write' ? (v->>'code')))),false)
$$;

create function private.crm_applies(f jsonb,answers jsonb) returns boolean
language sql immutable set search_path='' as $$
  select coalesce(f->'when' is null or answers->>(f#>>'{when,field}')=f#>>'{when,equals}'
    or (answers->(f#>>'{when,field}')) ? (f#>>'{when,equals}'),false)
$$;

create function private.crm_filter(cfg jsonb,v jsonb,answers jsonb) returns jsonb
language sql stable set search_path='' as $$
  select coalesce(jsonb_object_agg(f->>'id',answers->(f->>'id')),'{}')
  from jsonb_array_elements(cfg->'fields') f
  where answers ? (f->>'id') and private.crm_field_allowed(f,v,false)
    and private.crm_applies(f,answers) and (f->'when' is null or exists(
      select from jsonb_array_elements(cfg->'fields') parent where parent->>'id'=f#>>'{when,field}'
        and private.crm_field_allowed(parent,v,false)))
$$;

-- Keep all role and field checks in the same read path for links, search, exports and AI.
alter function private.crm_project(uuid,uuid,uuid,text) rename to crm_base_projection;
create function private.crm_project(wid uuid,actor uuid,lead uuid,purpose text) returns jsonb
language plpgsql stable set search_path='' as $$
declare
  base jsonb:=private.crm_base_projection(wid,actor,lead,purpose);
  v jsonb; cfg jsonb; j private.crm_journeys; person private.crm_people;
  answers jsonb; events jsonb; tasks jsonb;
begin
  if base is null or purpose in ('notification','background') then return base; end if;
  select * into j from private.crm_journeys where workspace_id=wid and lead_id=lead;
  if not found then
    -- Phase 02 list-only data has no validated profile definitions or sales workflow.
    if base ? 'timeline' then
      base:=jsonb_set(base,'{timeline}',coalesce((select jsonb_agg(e-'fields') from jsonb_array_elements(base->'timeline') e),'[]'));
    end if;
    return (base-'fields')||'{"legacy":true,"tasks":[]}'::jsonb;
  end if;
  select * into strict person from private.crm_people where workspace_id=wid and id=j.person_id;
  v:=private.crm_for_member(wid,actor);
  cfg:=private.crm_rules(wid);
  select fields||person.answers into answers from private.crm_details where workspace_id=wid and lead_id=lead;
  base:=(base-'fields'-'contact'-'timeline') || (to_jsonb(j)-'person_id'-'deal');
  if v->'permissions' ? 'contacts' then
    base:=base||jsonb_build_object('contact',jsonb_build_object('name',person.name,'phone',person.phone,'optOut',person.opt_out),
      'person',person.id,'customerSince',person.customer_since,'convertedBy',person.converted_by);
  end if;
  if v->'permissions' ? 'fields_view' then
    base:=base||jsonb_build_object('fields',private.crm_filter(cfg,v,answers));
  end if;
  if v->'permissions' ? 'history' and purpose<>'search' then
    select jsonb_agg(jsonb_build_object('kind',a.kind,'at',a.occurred_at,
      'author',coalesce(nullif(m.display_name,''),a.author_id::text),'credited',a.credited_to,
      'related',a.lead_id<>lead,'event',case
        when not v->'permissions' ? 'contacts' then '{}'::jsonb
        when a.kind in ('deal','won','lost') and not (v->'permissions' ? 'revenue' or
          (a.lead_id=lead and v->'permissions' ? 'edit' and (actor=(base->>'owner_id')::uuid or v->'permissions' ? 'edit_team')))
          then '{}'::jsonb
        else a.event end)
      ||case when v->'permissions' ? 'fields_view' then
        jsonb_build_object('fields',private.crm_filter(cfg,v,a.field_values)) else '{}' end
      order by a.occurred_at desc,a.id) into events
    from private.crm_activity a join private.crm_journeys h using(workspace_id,lead_id)
    left join public.workspace_members m on m.workspace_id=a.workspace_id and m.user_id=a.author_id
    where a.workspace_id=wid and h.person_id=person.id and
      (a.lead_id=lead or (base->>'owner_id')::uuid=actor or v->>'scope'='workspace');
    base:=base||jsonb_build_object('timeline',coalesce(events,'[]'));
  end if;
  select jsonb_agg((to_jsonb(t)-'workspace_id'-'lead_id') -
    (case when v->'permissions' ? 'contacts' then array[]::text[] else array['note','feedback'] end)
    order by due) into tasks from private.crm_tasks t where workspace_id=wid and lead_id=lead;
  return base||jsonb_build_object('deal',case when v->'permissions' ? 'revenue' or (v->'permissions' ? 'edit'
      and (actor=(base->>'owner_id')::uuid or v->'permissions' ? 'edit_team')) then j.deal end,
    'tasks',coalesce(tasks,'[]'));
end $$;

create function private.crm_desk(wid uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  v jsonb:=private.crm_context(wid); cfg jsonb:=private.crm_rules(wid);
  p jsonb:=v->'permissions'; leads jsonb; staff jsonb; roles jsonb; totals jsonb;
begin
  if v is null then raise insufficient_privilege; end if;
  if v->>'scope'<>'none' then
    select jsonb_agg(private.crm_project(wid,auth.uid(),l.id,'search') order by received_at desc,id)
      into leads from public.crm_leads l where workspace_id=wid and private.crm_visible(v,auth.uid(),owner_id,team);
    select jsonb_agg(jsonb_build_object('id',s.id,'name',case when s.name like '%@%' and not p ? 'assign'
      then left(s.name,1)||'…' else s.name end,'teams',s.teams) order by s.name) into staff
    from private.crm_staff(wid) s where (s.id=auth.uid() or (p ? 'assign' and
      (v->>'scope'='workspace' or v->'teams' ?| s.teams)))
      and private.crm_for_member(wid,s.id)->>'scope' in ('team','workspace','assigned');
  end if;
  if p ?| array['settings','fields_manage'] then
    select jsonb_agg(jsonb_build_object('code',code,'name',name)) into roles from private.crm_catalog(wid);
  else
    cfg:=jsonb_set(cfg,'{fields}',coalesce((select jsonb_agg((f-'read'-'write')||
      jsonb_build_object('readonly',not private.crm_field_allowed(f,v,true)) order by n)
      from jsonb_array_elements(cfg->'fields') with ordinality as ff(f,n)
      where private.crm_field_allowed(f,v,false) and (f->'when' is null or exists(
        select from jsonb_array_elements(cfg->'fields') parent where parent->>'id'=f#>>'{when,field}'
          and private.crm_field_allowed(parent,v,false)))),'[]'));
  end if;
  if p ? 'reports' then
    select jsonb_build_object('inquiries',count(*),'qualified',count(qualified_at),'handoffs',count(handoff_at),
      'won',count(*) filter(where closed='won')) into totals
    from private.crm_journeys j join public.crm_leads l on l.workspace_id=j.workspace_id and l.id=j.lead_id
    where j.workspace_id=wid and (v->>'scope'='none' or private.crm_visible(v,auth.uid(),l.owner_id,l.team));
    if p ? 'revenue' then
      select totals || jsonb_build_object('revenue',coalesce(jsonb_agg(t),'[]')) into totals from (
        select j.pipeline,j.deal->>'currency' as currency,sum((j.deal->>'value')::numeric) as amount
        from private.crm_journeys j join public.crm_leads l on l.workspace_id=j.workspace_id and l.id=j.lead_id
        where j.workspace_id=wid and j.closed='won'
          and (v->>'scope'='none' or private.crm_visible(v,auth.uid(),l.owner_id,l.team))
        group by 1,2 order by 1,2) t;
    end if;
  end if;
  return jsonb_build_object('config',cfg,'staff',coalesce(staff,'[]'),'roles',coalesce(roles,'[]'),
    'leads',coalesce(leads,'[]'),'totals',totals);
end $$;

create function private.crm_publish(wid uuid,v jsonb,cfg jsonb) returns void
language plpgsql set search_path='' as $$
declare
  prev jsonb; f jsonb; pl jsonb; st jsonb; k text;
begin
  perform pg_advisory_xact_lock(hashtextextended(wid::text,310));
  prev:=private.crm_rules(wid);
  if prev->>'revision' is distinct from cfg->>'revision' then raise sqlstate 'PT409'; end if;
  if (not v->'permissions' ? 'settings' and cfg-'fields'<>prev-'fields')
    or (not v->'permissions' ? 'fields_manage' and cfg->'fields' is distinct from prev->'fields')
    or not v->'permissions' ?| array['settings','fields_manage'] then raise insufficient_privilege; end if;
  if (jsonb_typeof(cfg->'fields')='array' and jsonb_array_length(cfg->'pipelines') between 1 and 40
    and jsonb_array_length(cfg->'fields')<=200 and cfg->>'method' in ('manual','criteria','review')
    and cfg->>'selection' in ('manual','default','automatic') and cfg->>'conversion' in ('won','manual','stage')
    and (cfg->>'attemptMinutes')::int between 1 and 525600 and (cfg->>'contactMinutes')::int between 1 and 525600
    and jsonb_typeof(cfg->'feedback')='array' and jsonb_typeof(cfg->'outcomes')='object'
    and cfg->'outcomes' ?& array['No answer','Connected','Interested','Not interested','Meeting scheduled']) is not true
    then raise check_violation using message='Check workflow settings'; end if;
  for k in select jsonb_object_keys(cfg->'outcomes') loop
    if k not in ('No answer','Connected','Interested','Not interested','Meeting scheduled')
      or exists(select from jsonb_array_elements_text(cfg->'outcomes'->k) q where q not in ('note','due','reason','next'))
      then raise check_violation; end if;
  end loop;
  for f in select * from jsonb_array_elements(cfg->'fields') loop
    if (f->>'id' ~ '^[A-Za-z0-9_-]{1,64}$' and length(btrim(f->>'label')) between 1 and 100
      and f->>'target' in ('contact','lead') and f->>'type' in ('text','number','date','checkbox','select','multi')
      and (f->>'type' not in ('select','multi') or jsonb_array_length(f->'choices')>0)) is not true
      or (select count(*) from jsonb_array_elements(cfg->'fields') other where other->>'id'=f->>'id')<>1
      or (f ? 'when' and not exists(select from jsonb_array_elements(cfg->'fields') parent
        where parent->>'id'=f#>>'{when,field}' and not parent ? 'when' and
          (parent->>'target'='contact' or f->>'target'='lead')))
      then raise check_violation using message='Check profile fields and visibility rules'; end if;
  end loop;
  if exists(select from jsonb_array_elements(prev->'fields') old where not exists(
    select from jsonb_array_elements(cfg->'fields') f2 where f2->>'id'=old->>'id'
      and f2->>'type'=old->>'type' and f2->>'target'=old->>'target')) then
    raise check_violation using message='Archive published fields instead of deleting them'; end if;
  for pl in select * from jsonb_array_elements(cfg->'pipelines') loop
    if (pl->>'id' ~ '^[A-Za-z0-9_-]{1,64}$' and length(trim(pl->>'name'))>0
      and pl->>'goal' in ('handoff','sale','both') and pl#>>'{stages,0,id}'='new'
      and pl#>>'{stages,-1,id}'='qualified' and coalesce(pl->>'method',cfg->>'method') in ('manual','review','criteria'))
      is not true or (select count(*) from jsonb_array_elements(cfg->'pipelines') x where x->>'id'=pl->>'id')<>1
      then raise check_violation using message='Check pipeline and qualification settings'; end if;
    for st in select * from jsonb_array_elements(pl->'stages') loop
      if (st->>'id' ~ '^[A-Za-z0-9_-]{1,64}$' and length(trim(st->>'name'))>0) is not true
        or (select count(*) from jsonb_array_elements(pl->'stages') x where x->>'id'=st->>'id')<>1
        then raise check_violation; end if;
    end loop;
  end loop;
  if exists(select from private.crm_journeys j where j.workspace_id=wid and not exists(
    select from jsonb_array_elements(cfg->'pipelines') x,jsonb_array_elements(x->'stages') y
    where x->>'id'=j.pipeline and y->>'id'=j.stage))
    then raise check_violation using message='Move active leads before removing a stage'; end if;
  if cfg->>'conversion'='stage' and not exists(select from jsonb_array_elements(cfg->'pipelines') x,
    jsonb_array_elements(x->'stages') y where x->>'id'=cfg->>'conversionPipeline' and y->>'id'=cfg->>'conversionStage')
    then raise check_violation; end if;
  insert into private.crm_workflows values(wid,cfg||jsonb_build_object('revision',gen_random_uuid()))
    on conflict(workspace_id) do update set config=excluded.config;
  insert into private.crm_history(workspace_id,actor,kind,subject,before_value,after_value)
    values(wid,auth.uid(),'workflow','workflow',prev->'revision',to_jsonb('Published'::text));
end $$;
create function public.crm_desk(wid uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
  select private.crm_desk(wid)
$$;
revoke all on function public.crm_desk(uuid),private.crm_desk(uuid) from public,anon,authenticated,service_role;
grant execute on function public.crm_desk(uuid),private.crm_desk(uuid) to authenticated;

create function private.crm_profile(wid uuid,lead uuid,v jsonb,cfg jsonb,changes jsonb) returns jsonb
language plpgsql set search_path='' as $$
declare
  pid uuid; individual jsonb; inquiry jsonb; f jsonb; k text; val jsonb; all_values jsonb;
begin
  select d.customer_id,d.fields,p.answers into strict pid,inquiry,individual
    from private.crm_details d join private.crm_people p on p.workspace_id=d.workspace_id and p.id=d.customer_id
    where d.workspace_id=wid and d.lead_id=lead for update of d,p;
  all_values:=individual||inquiry||changes;
  for k,val in select * from jsonb_each(changes) loop
    select x into f from jsonb_array_elements(cfg->'fields') x where x->>'id'=k;
    if not found or coalesce((f->>'archived')::boolean,false) or not private.crm_field_allowed(f,v,true)
      or not private.crm_applies(f,all_values) or (f ? 'when' and not exists(
        select from jsonb_array_elements(cfg->'fields') parent where parent->>'id'=f#>>'{when,field}'
          and private.crm_field_allowed(parent,v,false))) then raise insufficient_privilege; end if;
    if val not in ('null'::jsonb,'""'::jsonb) and not (case f->>'type'
      when 'number' then jsonb_typeof(val)='number'
      when 'checkbox' then jsonb_typeof(val)='boolean'
      when 'date' then (val#>>'{}')::date is not null
      when 'select' then f->'choices' ? (val#>>'{}')
      when 'multi' then jsonb_typeof(val)='array' and f->'choices' @> val
      else jsonb_typeof(val)='string' end) then raise check_violation using message='Check profile field values'; end if;
    if f->>'target'='contact' then individual:=jsonb_set(individual,array[k],val);
    else inquiry:=jsonb_set(inquiry,array[k],val); end if;
  end loop;
  update private.crm_details set fields=inquiry where workspace_id=wid and lead_id=lead;
  update private.crm_people set answers=individual where workspace_id=wid and id=pid;
  return all_values;
end $$;

create function private.crm_requirements(cfg jsonb,pl jsonb,stage_id text,answers jsonb) returns boolean
language plpgsql immutable set search_path='' as $$
declare st jsonb; f jsonb; c jsonb; val jsonb;
begin
  select x into st from jsonb_array_elements(pl->'stages') x where x->>'id'=stage_id;
  if not found then return false; end if;
  for f in select * from jsonb_array_elements(cfg->'fields') loop
    val:=answers->(f->>'id');
    if not coalesce((f->>'archived')::boolean,false) and private.crm_applies(f,answers)
      and ((stage_id='qualified' and (f->>'required')::boolean) or st->'required' ? (f->>'id'))
      and (val is null or val in ('null'::jsonb,'[]'::jsonb) or btrim(val#>>'{}')='') then return false; end if;
  end loop;
  if stage_id='qualified' and coalesce(pl->>'method',cfg->>'method')='criteria' then
    if coalesce(jsonb_array_length(pl->'criteria'),0)=0 then return false; end if;
    for c in select * from jsonb_array_elements(pl->'criteria') loop
      select x into f from jsonb_array_elements(cfg->'fields') x where x->>'id'=c->>'field';
      if not found or not private.crm_applies(f,answers) or (f->>'archived')::boolean then return false; end if;
      val:=answers->(c->>'field');
      if nullif(btrim(val#>>'{}'),'') is null or (c->>'op' in ('gte','lte') and jsonb_typeof(val)<>'number')
        then return false; end if;
      if (case c->>'op' when 'eq' then (val#>>'{}')=c->>'value' or val ? (c->>'value')
        when 'gte' then (val#>>'{}')::numeric >= (c->>'value')::numeric
        when 'lte' then (val#>>'{}')::numeric <= (c->>'value')::numeric else false end) is not true
        then return false; end if;
    end loop;
  end if;
  return true;
end $$;

create function private.crm_command(wid uuid,token uuid,cmd jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=auth.uid(); v jsonb:=private.crm_context(wid); perms jsonb:=v->'permissions';
  op text:=cmd->>'kind'; cfg jsonb; pl jsonb; pipe_id text:=nullif(cmd->>'pipeline','');
  owner_arg uuid:=coalesce(nullif(cmd->>'owner','')::uuid,actor);
  team_arg text:=coalesce(nullif(btrim(cmd->>'team'),''),v#>>'{teams,0}','General');
  person_id_arg uuid:=nullif(cmd->>'person','')::uuid; lid uuid:=nullif(cmd->>'id','')::uuid;
  l public.crm_leads; j private.crm_journeys; task private.crm_tasks; person private.crm_people;
  req text; result jsonb; event_data jsonb:='{}'; values_arg jsonb:='{}'; answers jsonb;
  outcome text:=cmd->>'outcome'; due_at timestamptz:=nullif(cmd->>'due','')::timestamptz;
  goal text; method text; stage_arg text:=cmd->>'stage'; credit uuid:=actor;
  can_edit boolean; eligible jsonb; matches text[]; convert_reason text; qualified_now boolean:=false;
  event_kind text:=op; old_owner uuid; performed_at timestamptz:=clock_timestamp();
begin
  if v is null or op is null or token is null or octet_length(cmd::text)>262144 then raise insufficient_privilege; end if;
  insert into private.crm_requests(workspace_id,actor,token) values(wid,actor,token) on conflict do nothing;
  if not found then
    select r.result into result from private.crm_requests r where r.workspace_id=wid and r.actor=auth.uid() and r.token=$2;
    if result->>'id' is not null and private.crm_project(wid,actor,(result->>'id')::uuid,'search') is null
      then raise insufficient_privilege; end if;
    return result;
  end if;
  if op='configure' then
    perform private.crm_publish(wid,v,cmd->'config');
    update private.crm_requests r set result='{}' where r.workspace_id=wid and r.actor=auth.uid() and r.token=$2;
    return '{}'::jsonb;
  end if;
  perform pg_advisory_xact_lock_shared(hashtextextended(wid::text,310));
  cfg:=private.crm_rules(wid);
  if op='create' then
    if not perms ? 'create' or not perms ? 'contacts' or v->>'scope'='none' or (owner_arg<>actor and not perms ? 'assign')
      then raise insufficient_privilege; end if;
    if nullif(btrim(cmd->>'interest'),'') is null then raise check_violation using message='Enter the inquiry interest'; end if;
    if cfg->>'selection'='manual' and (pipe_id is null or not perms ? 'assign') then
      raise check_violation using message='A manager must select the pipeline'; end if;
    if not perms ? 'assign' then pipe_id:=null; end if;
    if pipe_id is null and cfg->>'selection'='automatic' then
      select array_agg(distinct x->>'id') into matches from jsonb_array_elements(cfg->'pipelines') x,
        jsonb_array_elements_text(x->'matches') term
        where lower(term) in (lower(cmd->>'source'),lower(cmd->>'interest'),lower(cmd->>'campaign'),lower(cmd->>'form'));
      if cardinality(matches)>1 then raise check_violation using message='Multiple pipelines match. Ask a manager to select one.'; end if;
      pipe_id:=matches[1];
    end if;
    pipe_id:=coalesce(pipe_id,cfg#>>'{pipelines,0,id}');
    if person_id_arg is null then
      if nullif(btrim(cmd->>'name'),'') is null or coalesce(cmd->>'phone','') !~ '^[+]?[0-9]{6,15}$'
        then raise check_violation using message='Enter a name and valid phone number'; end if;
      insert into private.crm_people(workspace_id,name,phone) values(wid,btrim(cmd->>'name'),cmd->>'phone') returning id into person_id_arg;
    elsif not exists(select from private.crm_journeys h join public.crm_leads src
      on src.workspace_id=h.workspace_id and src.id=h.lead_id
      where h.workspace_id=wid and h.person_id=person_id_arg and private.crm_visible(v,actor,src.owner_id,src.team))
      then raise insufficient_privilege; end if;
    insert into public.crm_leads(workspace_id,owner_id,team,interest,source)
      values(wid,owner_arg,team_arg,btrim(cmd->>'interest'),coalesce(nullif(trim(cmd->>'source'),''),'Manual')) returning * into l;
    lid:=l.id;
    insert into private.crm_details(workspace_id,lead_id,customer_id) values(wid,lid,person_id_arg);
    insert into private.crm_journeys(workspace_id,lead_id,person_id,pipeline,stage)
      values(wid,lid,person_id_arg,pipe_id,'new') returning * into j;
    event_data:=jsonb_build_object('owner',owner_arg,'source',l.source,'campaign',cmd->>'campaign','form',cmd->>'form');
  else
    select * into l from public.crm_leads where workspace_id=wid and id=lid for update;
    if not found or not private.crm_visible(v,actor,l.owner_id,l.team) then raise insufficient_privilege; end if;
    select * into strict j from private.crm_journeys where workspace_id=wid and lead_id=lid for update;
    can_edit:=perms ? 'edit' and (actor=l.owner_id or perms ? 'edit_team');
    if op in ('approve','return') then
      if not perms ? 'approve' or j.review is distinct from 'pending' or actor=j.submitted_by then raise insufficient_privilege; end if;
    elsif op in ('transfer','pipeline','accept') then
      if not perms ? 'assign' then raise insufficient_privilege; end if;
    elsif not coalesce(can_edit,false) then raise insufficient_privilege; end if;
    if j.closed is not null and op not in ('note','task','transfer','convert','profile') then
      raise check_violation using message='This inquiry is closed'; end if;
    if op='pipeline' then
      if j.qualified_at is not null or j.review='pending' then raise check_violation; end if;
      event_data:=jsonb_build_object('previous',j.pipeline,'pipeline',pipe_id);
      j.pipeline:=pipe_id; j.stage:='new';
    end if;
  end if;
  if op in ('create','transfer') then
    eligible:=private.crm_for_member(wid,owner_arg);
    if (owner_arg<>actor and private.is_platform_admin_actor(owner_arg) and not private.is_platform_admin())
      or eligible is null or eligible->>'scope'='none' or length(team_arg)>50
      or (v->>'scope'='team' and not v->'teams' ? team_arg)
      or (not (eligible ? 'administrator') and not eligible->'teams' ? team_arg
        and (jsonb_array_length(eligible->'teams')>0 or team_arg<>'General' or eligible->>'scope'='team'))
      then raise insufficient_privilege; end if;
    if op='transfer' then
      old_owner:=l.owner_id;
      update public.crm_leads set owner_id=owner_arg,team=team_arg,released=false
        where workspace_id=wid and id=lid and not pending;
      if not found then raise check_violation; end if;
      event_data:=jsonb_build_object('previous',old_owner,'owner',owner_arg,'team',team_arg);
      if j.attempt is null then j.assigned_at:=now(); end if;
    end if;
  end if;
  select x into pl from jsonb_array_elements(cfg->'pipelines') x where x->>'id'=j.pipeline;
  if not found then raise check_violation using message='Select an active pipeline'; end if;
  goal:=pl->>'goal'; method:=coalesce(pl->>'method',cfg->>'method');
  select * into strict person from private.crm_people where workspace_id=wid and id=j.person_id for update;
  select fields||person.answers into answers from private.crm_details where workspace_id=wid and lead_id=lid;

  if op in ('profile','create') then
    values_arg:=coalesce(cmd->'values','{}');
    if op='profile' and cmd ? 'name' then
      if not perms ? 'contacts' or nullif(trim(cmd->>'name'),'') is null or coalesce(cmd->>'phone','') !~ '^[+]?[0-9]{6,15}$'
        then raise check_violation; end if;
      update private.crm_people set name=trim(cmd->>'name'),phone=cmd->>'phone',
        opt_out=coalesce((cmd->>'optOut')::boolean,opt_out) where workspace_id=wid and id=j.person_id;
    end if;
    answers:=private.crm_profile(wid,lid,v,cfg,values_arg);
  elsif op='call' or op='whatsapp' then
    if not perms ? 'contacts' or person.opt_out or (actor is distinct from l.owner_id and not v ? 'administrator')
      or (op='whatsapp' and not perms ? 'whatsapp') then raise insufficient_privilege; end if;
    if op='call' then
      if outcome is null or not (cfg->'outcomes' ? outcome) then raise check_violation; end if;
      for req in select jsonb_array_elements_text(cfg->'outcomes'->outcome) loop
        if nullif(btrim(cmd->>req),'') is null then raise check_violation using message='Complete all required call details'; end if;
      end loop;
    elsif outcome is null or outcome not in ('Sent','Reply','Failed') then raise check_violation; end if;
    if outcome<>'Failed' and outcome<>'Reply' then j.attempt:=coalesce(j.attempt,performed_at); end if;
    if outcome not in ('Failed','Sent','No answer') then j.connected:=coalesce(j.connected,performed_at); end if;
    event_data:=jsonb_build_object('outcome',outcome,'note',cmd->>'note','reason',cmd->>'reason','next',cmd->>'next','due',due_at);
  elsif op='note' then
    if nullif(trim(cmd->>'note'),'') is null then raise check_violation; end if;
    event_data:=jsonb_build_object('note',cmd->>'note');
  elsif op in ('meeting','followup') then
    event_data:=jsonb_build_object('note',cmd->>'note','due',due_at);
  elsif op='task' then
    select * into task from private.crm_tasks where workspace_id=wid and lead_id=lid and id=(cmd->>'task')::uuid for update;
    if not found or (task.state<>'scheduled' and not (task.state='held' and task.feedback is null and cmd->>'state'='done'))
      or (task.kind='followup' and cmd->>'state' not in ('done','cancelled','scheduled'))
      or (task.kind='meeting' and cmd->>'state'='done' and task.state<>'held') then raise check_violation; end if;
    if cmd->>'state'='scheduled' and due_at is null then raise check_violation; end if;
    if task.kind='meeting' and cmd->>'state'='done' and exists(select from jsonb_array_elements_text(cfg->'feedback') q
      where nullif(trim(cmd->'feedback'->>q),'') is null) then raise check_violation using message='Complete meeting feedback'; end if;
    update private.crm_tasks set state=cmd->>'state',due=coalesce(due_at,due),
      feedback=case when task.kind='meeting' and cmd->>'state'='done' then cmd->'feedback' end
      where workspace_id=wid and id=task.id;
    event_kind:=task.kind||' '||(cmd->>'state');
    event_data:=jsonb_build_object('due',coalesce(due_at,task.due),'feedback',cmd->'feedback');
  elsif op='move' then
    if stage_arg is null or stage_arg='qualified' or not private.crm_requirements(cfg,pl,stage_arg,answers)
      or j.review='pending' or j.qualified_at is not null then raise check_violation using message='Check required stage fields or qualification'; end if;
    j.stage:=stage_arg; event_data:=jsonb_build_object('stage',stage_arg);
  elsif op='return' then
    if nullif(trim(cmd->>'reason'),'') is null then raise check_violation; end if;
    j.review:='returned'; event_data:=jsonb_build_object('reason',cmd->>'reason');
  elsif op in ('qualify','approve') then
    if j.qualified_at is not null or (op='qualify' and j.review='pending') or not private.crm_requirements(cfg,pl,'qualified',answers)
      then raise check_violation using message='Check required fields and qualification criteria'; end if;
    if method='review' and op='qualify' then
      j.review:='pending'; j.submitted_by:=actor; event_kind:='review requested';
    else
      qualified_now:=true;
      if op='approve' then credit:=j.submitted_by; end if;
    end if;
  elsif op='accept' then
    if goal='sale' or j.handoff_at is not null or j.qualified_at is null then raise check_violation; end if;
    j.handoff_at:=performed_at;
    if goal='handoff' then j.closed:='handoff'; end if;
  elsif op in ('won','lost','deal') then
    if (op='lost' and j.review='pending') or goal='handoff' or (op='won' and j.qualified_at is null) or
      (op='lost' and nullif(trim(cmd->>'reason'),'') is null) then raise check_violation; end if;
    if op<>'lost' and (coalesce(cmd->>'value','') !~ '^[0-9]{1,14}([.][0-9]{1,2})?$' or coalesce(cmd->>'currency','') !~ '^[A-Z]{3}$')
      then raise check_violation using message='Enter a valid amount and three-letter currency'; end if;
    j.deal:=jsonb_build_object('value',nullif(cmd->>'value','')::numeric,'currency',cmd->>'currency',
      'expected',nullif(cmd->>'expected','')::date,'reason',cmd->>'reason');
    if op<>'deal' then j.closed:=op; j.deal:=j.deal||jsonb_build_object('actual',performed_at); end if;
    event_data:=j.deal;
  elsif op='convert' then
    if cfg->>'conversion'<>'manual' or not perms ? 'contacts' or person.customer_since is not null then raise check_violation; end if;
    convert_reason:='manual';
  elsif op not in ('transfer','pipeline') then raise check_violation;
  end if;

  if op in ('followup','meeting') or (op='call' and (due_at is not null or outcome='Meeting scheduled')) then
    if due_at is null or not isfinite(due_at) then raise check_violation; end if;
    insert into private.crm_tasks(workspace_id,lead_id,kind,due,note)
      values(wid,lid,case when op='meeting' or outcome='Meeting scheduled' then 'meeting' else 'followup' end,
        due_at,coalesce(nullif(cmd->>'next',''),cmd->>'note'));
  end if;
  if op in ('create','profile') and method='criteria' and j.qualified_at is null and j.closed is null
    and j.review is distinct from 'pending' and private.crm_requirements(cfg,pl,'qualified',answers) then
    qualified_now:=true; credit:=l.owner_id;
  end if;
  if op not in ('approve','qualify') or not qualified_now then
    insert into private.crm_activity(workspace_id,lead_id,author_id,credited_to,kind,event,field_values)
      values(wid,lid,actor,actor,event_kind,jsonb_strip_nulls(event_data),values_arg);
  end if;
  if qualified_now then
    j.qualified_at:=performed_at; j.review:=null; j.stage:='qualified';
    insert into private.crm_activity(workspace_id,lead_id,author_id,credited_to,kind,event,field_values)
      values(wid,lid,actor,credit,'qualified',jsonb_build_object('method',method,'automated',op in ('profile','create'),
        'submittedBy',j.submitted_by),answers);
  end if;
  if cfg->>'conversion'='won' and op='won' then convert_reason:='won';
  elsif cfg->>'conversion'='stage' and j.pipeline=cfg->>'conversionPipeline' and j.stage=cfg->>'conversionStage'
    and (op in ('move','create','pipeline') or qualified_now) then convert_reason:='stage'; end if;
  if convert_reason is not null and person.customer_since is null then
    update private.crm_people set customer_since=performed_at,converted_by=convert_reason where workspace_id=wid and id=j.person_id;
    if op<>'convert' then
      insert into private.crm_activity(workspace_id,lead_id,author_id,kind,event)
        values(wid,lid,actor,'converted',jsonb_build_object('method',convert_reason,'automated',true));
    end if;
  end if;
  update private.crm_journeys set pipeline=j.pipeline,stage=j.stage,review=j.review,submitted_by=j.submitted_by,
    assigned_at=j.assigned_at,attempt=j.attempt,connected=j.connected,qualified_at=j.qualified_at,
    handoff_at=j.handoff_at,closed=j.closed,deal=j.deal where workspace_id=wid and lead_id=lid;
  result:=jsonb_build_object('id',lid);
  update private.crm_requests r set result=jsonb_build_object('id',lid) where r.workspace_id=wid and r.actor=auth.uid() and r.token=$2;
  return result;
end $$;

revoke all on function private.crm_is_admin(uuid,uuid),private.crm_staff(uuid),private.crm_rules(uuid),
  private.crm_field_allowed(jsonb,jsonb,boolean),private.crm_applies(jsonb,jsonb),private.crm_filter(jsonb,jsonb,jsonb),
  private.crm_project(uuid,uuid,uuid,text),private.crm_publish(uuid,jsonb,jsonb),
  private.crm_profile(uuid,uuid,jsonb,jsonb,jsonb),private.crm_requirements(jsonb,jsonb,text,jsonb)
  from public,anon,authenticated,service_role;

create function public.crm_command(wid uuid,token uuid,cmd jsonb) returns jsonb
language sql security invoker set search_path='' as $$
  select private.crm_command(wid,token,cmd)
$$;
revoke all on function public.crm_command(uuid,uuid,jsonb),private.crm_command(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.crm_command(uuid,uuid,jsonb),private.crm_command(uuid,uuid,jsonb) to authenticated;
