-- CRM authorization is independent of portal roles. No account is enrolled here.
set local lock_timeout = '3s';

create table private.crm_config (
  workspace_id uuid primary key references public.workspaces on delete cascade,
  mode text not null default 'assigned' check (mode in ('assigned','queue','team')),
  revision uuid not null default gen_random_uuid()
);
create table private.crm_roles (
  workspace_id uuid references public.workspaces on delete cascade,
  id uuid default gen_random_uuid(),
  name text not null check (length(name) between 1 and 60),
  scope text not null check (scope in ('none','assigned','team','workspace')),
  permissions text[] not null,
  primary key(workspace_id,id)
);
create unique index crm_role_names on private.crm_roles(workspace_id,lower(name));
create table private.crm_history (
  workspace_id uuid not null references public.workspaces on delete cascade,
  changed_at timestamptz not null default clock_timestamp(),
  actor uuid, kind text not null, subject text not null, before_value jsonb, after_value jsonb
);
create index crm_history_recent on private.crm_history(workspace_id,changed_at desc);

alter table public.crm_workspace_access
  drop constraint crm_workspace_access_role_code_check,
  add column teams text[] not null default '{}',
  add column custom_role_id uuid,
  add check (role_code in ('crm_admin','sales_manager','team_leader','sales_agent','marketing','management','custom')
    and (role_code='custom')=(custom_role_id is not null)),
  add foreign key (workspace_id,custom_role_id) references private.crm_roles(workspace_id,id);
create index crm_custom_grants on public.crm_workspace_access(workspace_id,custom_role_id);

create function private.crm_catalog(wid uuid)
returns table(code text,name text,scope text,permissions text[],builtin boolean)
language sql stable set search_path='' as $$
  values
    ('crm_admin','CRM Admin','none','{roles,settings,integrations,ai_budget,fields_manage}'::text[],true),
    ('sales_manager','Sales Manager','team','{contacts,history,assign,approve,edit,edit_team,fields_view,fields_edit,reports}',true),
    ('team_leader','Team Leader','team','{contacts,history,assign,edit,edit_team,fields_view,fields_edit}',true),
    ('sales_agent','Sales Agent','assigned','{contacts,history,whatsapp,edit,claim,fields_view,fields_edit}',true),
    ('marketing','Marketing','none','{reports}',true),
    ('management','Management / MD','none','{reports,revenue}',true)
  union all
  select id::text,name,scope,permissions,false from private.crm_roles where workspace_id=wid
$$;

-- Internal workers must supply the actual recipient. Browser-facing calls bind auth.uid().
create function private.crm_for_member(wid uuid, actor uuid)
returns jsonb language sql stable set search_path='' as $$
  select to_jsonb(r) || jsonb_build_object('teams',g.teams,'mode',coalesce(c.mode,'assigned'))
  from public.crm_workspace_access g
  join private.crm_catalog(wid) r on r.code=coalesce(g.custom_role_id::text,g.role_code)
  left join private.crm_config c using(workspace_id)
  join auth.users u on u.id=g.user_id
  where g.workspace_id=wid and g.user_id=actor and private.account_is_approved(actor)
    and (u.invited_at is null or coalesce(u.encrypted_password,'')<>'')
    and (u.banned_until is null or u.banned_until<=now())
$$;

create function private.crm_context(wid uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select private.crm_for_member(wid,auth.uid()) where auth.jwt()->>'client_id' is null
    and private.current_account_is_approved()
$$;

-- Capture membership cascades and operator provisioning as well as in-app changes.
create function private.crm_grant_log() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  wid uuid := coalesce(new.workspace_id,old.workspace_id);
begin
  if exists(select from public.workspaces where id=wid) then
    insert into private.crm_history(workspace_id,actor,kind,subject,before_value,after_value)
      values(wid,auth.uid(),'member',coalesce(new.user_id,old.user_id)::text,to_jsonb(old),to_jsonb(new));
    insert into private.crm_config(workspace_id) values(wid)
      on conflict(workspace_id) do update set revision=gen_random_uuid();
  end if;
  return null;
end $$;
create trigger crm_grant_log after insert or update or delete on public.crm_workspace_access
  for each row execute function private.crm_grant_log();

create function private.crm_settings(wid uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if private.crm_context(wid)->>'code' is distinct from 'crm_admin' then
    raise insufficient_privilege;
  end if;
  return jsonb_build_object(
    'revision',coalesce((select revision from private.crm_config where workspace_id=wid),'00000000-0000-0000-0000-000000000000'),
    'mode',coalesce((select mode from private.crm_config where workspace_id=wid),'assigned'),
    'roles',(select jsonb_agg(r order by builtin desc,name) from private.crm_catalog(wid) r),
    'members',coalesce((select jsonb_agg(jsonb_build_object(
      'id',m.user_id,'name',coalesce(nullif(m.display_name,''),nullif(u.email,''),m.user_id::text),
      'code',coalesce(g.custom_role_id::text,g.role_code),'teams',coalesce(g.teams,'{}'))
      order by m.display_name,m.user_id)
      from public.workspace_members m join auth.users u on u.id=m.user_id
      left join public.crm_workspace_access g using(workspace_id,user_id)
      where m.workspace_id=wid),'[]'),
    'history',coalesce((select jsonb_agg(h order by changed_at desc) from (
      select changed_at,actor,kind,subject,before_value,after_value from private.crm_history
      where workspace_id=wid order by changed_at desc limit 100) h),'[]')
  );
end $$;

create function private.crm_update(wid uuid, expected uuid, change jsonb) returns void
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
    if target=auth.uid() or not exists(select from public.workspace_members where workspace_id=wid and user_id=target)
      then raise insufficient_privilege; end if;
    if change->'code'='null'::jsonb then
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
    return;
  elsif action='visibility' then
    before_data := to_jsonb(cfg.mode);
    update private.crm_config set mode=change->>'mode' where workspace_id=wid returning to_jsonb(mode) into after_data;
  elsif action='role' then
    perms := array(select distinct p from jsonb_array_elements_text(change->'permissions') p order by 1);
    if not (perms <@ array['reports','revenue','contacts','history','whatsapp','edit','edit_team','claim','assign',
        'approve','export','delete','ai','settings','integrations','ai_budget','fields_manage','fields_view','fields_edit'])
      or ('whatsapp'=any(perms) and not 'contacts'=any(perms))
      or ('fields_edit'=any(perms) and not 'fields_view'=any(perms))
      or ('edit_team'=any(perms) and not 'edit'=any(perms))
      or (role_scope='none' and perms && array['contacts','history','whatsapp','edit','claim','assign','approve','export','delete','fields_view','fields_edit'])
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

-- Only list-safe attributes live on the searchable relation. Queue rows have a separate projection.
create table public.crm_leads (
  workspace_id uuid references public.workspaces on delete cascade,
  id uuid default gen_random_uuid(),
  team text not null, owner_id uuid,
  source text not null, interest text, received_at timestamptz not null default now(),
  released boolean not null default false, pending boolean not null default false,
  primary key(workspace_id,id),
  check (not released or (owner_id is null and not pending))
);
create index crm_owned on public.crm_leads(workspace_id,owner_id);
create index crm_team on public.crm_leads(workspace_id,team,received_at);
create table private.crm_details (
  workspace_id uuid, lead_id uuid, customer_id uuid, -- Set only for a confirmed customer.
  contact jsonb not null default '{}', fields jsonb not null default '{}',
  primary key(workspace_id,lead_id),
  foreign key(workspace_id,lead_id) references public.crm_leads on delete cascade
);
create index crm_customer_history on private.crm_details(workspace_id,customer_id);
create table private.crm_activity (
  workspace_id uuid not null, lead_id uuid not null, author_id uuid not null,
  occurred_at timestamptz not null default clock_timestamp(),
  kind text not null, field_values jsonb not null default '{}',
  foreign key(workspace_id,lead_id) references public.crm_leads on delete cascade
);
create index crm_lead_activity on private.crm_activity(workspace_id,lead_id,occurred_at);

create function private.crm_visible(viewer jsonb,actor uuid,owner_id uuid,team text)
returns boolean language sql immutable set search_path='' as $$
  select coalesce(case viewer->>'scope'
    when 'workspace' then true
    when 'team' then viewer->'teams' ? team
    when 'assigned' then actor=owner_id or
      (owner_id is not null and viewer->>'mode'='team' and viewer->'teams' ? team)
    else false end,false)
$$;

alter table public.crm_leads enable row level security;
revoke all on public.crm_leads,private.crm_details,private.crm_activity,private.crm_config,
  private.crm_history,private.crm_roles from public,anon,authenticated,service_role;
grant select on public.crm_leads to authenticated;
create policy require_approved_account on public.crm_leads as restrictive for select to authenticated
  using ((select private.current_account_is_approved()));
create policy crm_visible_records on public.crm_leads for select to authenticated
  using (private.crm_visible(private.crm_context(workspace_id),(select auth.uid()),owner_id,team));

-- Recompute at the point of use. No stored authorization snapshots or caller-selected user IDs in browser RPCs.
create function private.crm_project(wid uuid,actor uuid,lead uuid,purpose text) returns jsonb
language plpgsql stable set search_path='' as $$
declare
  viewer jsonb := private.crm_for_member(wid,actor);
  perms jsonb := viewer->'permissions';
  item public.crm_leads;
  details private.crm_details;
  result jsonb;
  timeline jsonb;
begin
  select * into item from public.crm_leads where workspace_id=wid and id=lead;
  if not found or not private.crm_visible(viewer,actor,item.owner_id,item.team) then return null; end if;
  if purpose in ('export','ai','whatsapp','edit','fields_edit','delete','assign','approve') then
    if not perms ? purpose then return null; end if;
    if purpose='whatsapp' and (not perms ? 'contacts' or item.owner_id is distinct from actor) then return null; end if;
    if purpose in ('edit','fields_edit','delete') and item.owner_id is distinct from actor
      and not perms ? 'edit_team' then return null; end if;
  elsif purpose in ('notification','background') then
    if item.owner_id is distinct from actor then return null; end if;
    return jsonb_build_object('id',lead,'workspace_id',wid);
  elsif purpose is distinct from 'read' and purpose is distinct from 'search' then return null;
  end if;

  result := to_jsonb(item);
  select * into details from private.crm_details where workspace_id=wid and lead_id=lead;
  if perms ? 'contacts' then result := result || jsonb_build_object('contact',details.contact); end if;
  if perms ? 'fields_view' then result := result || jsonb_build_object('fields',details.fields); end if;
  if perms ? 'history' and purpose<>'search' then
    select jsonb_agg(jsonb_build_object('kind',h.kind,'author',h.author_id,'at',h.occurred_at)
      || case when perms ? 'fields_view' then jsonb_build_object('fields',h.field_values) else '{}'::jsonb end
      order by h.occurred_at desc) into timeline
    from private.crm_activity h
    where h.workspace_id=wid and (h.lead_id=lead or (item.owner_id=actor and h.lead_id in (
      select d.lead_id from private.crm_details d where d.workspace_id=wid and d.customer_id=details.customer_id)));
    result := result || jsonb_build_object('timeline',coalesce(timeline,'[]'));
  end if;
  return result;
end $$;

create function private.crm_record(wid uuid,lead uuid,purpose text) returns jsonb
language sql stable security definer set search_path='' as $$
  select private.crm_project(wid,auth.uid(),lead,purpose)
    where auth.jwt()->>'client_id' is null and private.current_account_is_approved()
$$;

create function private.crm_queue(wid uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  with viewer as materialized (select private.crm_context(wid) v)
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'source',source,'interest',interest,
    'received_at',received_at) order by received_at,id),'[]')
  from public.crm_leads,viewer where workspace_id=wid and owner_id is null and released and not pending
    and v->>'mode'='queue' and v->>'scope'<>'none' and v->'permissions' ? 'claim' and v->'teams' ? team
$$;

create function private.crm_queue_action(wid uuid,lead uuid,action text) returns boolean
language plpgsql security definer set search_path='' as $$
declare
  viewer jsonb;
begin
  if private.crm_context(wid) is null then return false; end if;
  perform 1 from private.crm_config where workspace_id=wid for share;
  viewer := private.crm_context(wid);
  if viewer is null or viewer->>'mode'<>'queue' or viewer->>'scope'='none' then return false; end if;
  if action='claim' and viewer->'permissions' ? 'claim' then
    update public.crm_leads set owner_id=auth.uid(),released=false
      where workspace_id=wid and id=lead and owner_id is null and released and not pending
        and viewer->'teams' ? team;
  elsif action='release' and viewer->'permissions' ? 'assign' then
    update public.crm_leads set released=true where workspace_id=wid and id=lead and owner_id is null
      and not released and not pending and private.crm_visible(viewer,auth.uid(),owner_id,team);
  else return false;
  end if;
  if not found then return false; end if;
  insert into private.crm_activity(workspace_id,lead_id,author_id,kind) values(wid,lead,auth.uid(),action);
  return true;
end $$;

revoke all on function private.crm_catalog(uuid),private.crm_for_member(uuid,uuid),private.crm_grant_log(),
  private.crm_project(uuid,uuid,uuid,text),private.crm_visible(jsonb,uuid,uuid,text)
  from public,anon,authenticated,service_role;
grant execute on function private.crm_visible(jsonb,uuid,uuid,text) to authenticated;

create function public.crm_context(wid uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
  select private.crm_context(wid)
$$;
revoke all on function public.crm_context(uuid),private.crm_context(uuid) from public,anon,authenticated,service_role;
grant execute on function public.crm_context(uuid),private.crm_context(uuid) to authenticated;

create function public.crm_settings(wid uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
  select private.crm_settings(wid)
$$;
revoke all on function public.crm_settings(uuid),private.crm_settings(uuid) from public,anon,authenticated,service_role;
grant execute on function public.crm_settings(uuid),private.crm_settings(uuid) to authenticated;

create function public.crm_update(wid uuid,expected uuid,change jsonb) returns void
language sql security invoker set search_path='' as $$
  select private.crm_update(wid,expected,change)
$$;
revoke all on function public.crm_update(uuid,uuid,jsonb),private.crm_update(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.crm_update(uuid,uuid,jsonb),private.crm_update(uuid,uuid,jsonb) to authenticated;

create function public.crm_record(wid uuid,lead uuid,purpose text) returns jsonb
language sql stable security invoker set search_path='' as $$
  select private.crm_record(wid,lead,purpose)
$$;
revoke all on function public.crm_record(uuid,uuid,text),private.crm_record(uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.crm_record(uuid,uuid,text),private.crm_record(uuid,uuid,text) to authenticated;

create function public.crm_queue(wid uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
  select private.crm_queue(wid)
$$;
revoke all on function public.crm_queue(uuid),private.crm_queue(uuid) from public,anon,authenticated,service_role;
grant execute on function public.crm_queue(uuid),private.crm_queue(uuid) to authenticated;

create function public.crm_queue_action(wid uuid,lead uuid,action text) returns boolean
language sql security invoker set search_path='' as $$
  select private.crm_queue_action(wid,lead,action)
$$;
revoke all on function public.crm_queue_action(uuid,uuid,text),private.crm_queue_action(uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.crm_queue_action(uuid,uuid,text),private.crm_queue_action(uuid,uuid,text) to authenticated;
