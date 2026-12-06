set local lock_timeout='5s';

create table private.workspace_member_section_levels (
  workspace_id uuid not null,
  user_id uuid not null,
  levels jsonb not null check (jsonb_typeof(levels)='object'),
  primary key(workspace_id,user_id),
  foreign key(workspace_id,user_id) references public.workspace_members(workspace_id,user_id) on delete cascade
);
alter table private.workspace_member_section_levels enable row level security;
revoke all on private.workspace_member_section_levels from public,anon,authenticated,service_role;

create function private.reset_member_section_levels()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  delete from private.workspace_member_section_levels where workspace_id=new.workspace_id and user_id=new.user_id;
  return new;
end $$;
create trigger reset_member_section_levels after update of custom_role_id on public.workspace_members
  for each row when (old.custom_role_id is distinct from new.custom_role_id)
  execute function private.reset_member_section_levels();

create function private.member_section_level(wid uuid,actor uuid,feature_name text)
returns text language sql stable security definer set search_path='' as $$
  select case when private.is_platform_admin_actor(actor) then 'full'
    else (select case when m.role='owner' then 'full' when b.read_only then 'view'
      else coalesce(s.levels->>feature_name,m.access_level) end
      from public.workspace_members m
      left join private.workspace_member_section_levels s on s.workspace_id=m.workspace_id and s.user_id=m.user_id and m.custom_role_id is null
      left join private.workspace_builtin_permissions b on b.workspace_id=m.workspace_id and b.role_code=m.role and m.custom_role_id is null
      where m.workspace_id=wid and m.user_id=actor) end
$$;
create or replace function private.workspace_feature_write_for(wid uuid,actor uuid,feature_name text)
returns boolean language sql stable security definer set search_path='' as $$
  select private.workspace_feature_for(wid,actor,feature_name) and coalesce(private.member_section_level(wid,actor,feature_name)<>'view',false)
$$;
create or replace function private.can_manage_workspace_feature(wid uuid,feature_name text)
returns boolean language sql stable security definer set search_path='' as $$
  select private.can_edit_workspace_feature(wid,feature_name) and private.member_section_level(wid,(select auth.uid()),feature_name)='full'
$$;
create or replace function private.agent_management_allowed(wid uuid,actor uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select private.account_is_approved(actor)
    and exists (select 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=actor and m.role in ('owner','admin'))
    and private.member_section_level(wid,actor,'integrations')='full' and private.workspace_feature_for(wid,actor,'integrations')
$$;

create function private.current_section_access(wid uuid)
returns table(feature text,allowed boolean,access_level text)
language sql stable security definer set search_path='' as $$
  select f.feature,f.allowed,private.member_section_level(wid,(select auth.uid()),f.feature) from private.workspace_feature_access(wid) f
$$;
create or replace function public.workspace_feature_access(wid uuid)
returns table(feature text,allowed boolean,access_level text)
language sql stable security invoker set search_path='' as $$
  select * from private.current_section_access(wid)
$$;

create function private.staff_section_access(wid uuid,member uuid)
returns table(feature text,allowed boolean,override boolean,level_override text,access_level text,default_level text)
language sql stable security definer set search_path='' as $$
  select f.feature,f.allowed,f.override,s.levels->>f.feature,private.member_section_level(wid,member,f.feature),private.effective_workspace_access(wid,member)
  from private.staff_feature_access(wid,member) f
  left join private.workspace_member_section_levels s on s.workspace_id=wid and s.user_id=member
$$;
create function public.staff_section_access(wid uuid,member uuid)
returns table(feature text,allowed boolean,override boolean,level_override text,access_level text,default_level text)
language sql stable security invoker set search_path='' as $$
  select * from private.staff_section_access(wid,member)
$$;

create function private.save_staff_section_access(wid uuid,member uuid,overrides jsonb,levels jsonb)
returns void language plpgsql security definer set search_path='' as $$
begin
  if not private.can_manage_workspace_feature(wid,'staff') or not private.can_edit_workspace_features(wid,member)
    then raise insufficient_privilege; end if;
  if levels is not null and private.workspace_role(wid) is distinct from 'owner' then raise insufficient_privilege; end if;
  if levels is not null then
    if jsonb_typeof(levels)<>'object' then raise check_violation; end if;
    if exists (select 1 from jsonb_each(levels) e where not(e.key=any(private.workspace_feature_names()))
      or e.value not in ('"view"'::jsonb,'"editor"'::jsonb,'"full"'::jsonb)) then raise check_violation; end if;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,38));
  perform pg_advisory_xact_lock(hashtextextended(member::text,5));
  perform private.set_staff_feature_access(wid,member,overrides);
  if not private.can_manage_workspace_feature(wid,'staff') then raise insufficient_privilege; end if;
  if levels is not null then
    if private.workspace_role(wid) is distinct from 'owner' then raise insufficient_privilege; end if;
    insert into private.workspace_member_section_levels(workspace_id,user_id,levels) values(wid,member,levels)
      on conflict(workspace_id,user_id) do update set levels=excluded.levels;
  end if;
  if not private.workspace_feature_write_for(wid,member,'time') then perform private.stop_custom_role_timers(wid,array[member]); end if;
end $$;
create function public.save_staff_section_access(wid uuid,member uuid,overrides jsonb,levels jsonb default null)
returns void language sql security invoker set search_path='' as $$
  select private.save_staff_section_access(wid,member,overrides,levels)
$$;

-- Table triggers cover direct writes and older RPCs as well as server actions.
-- Use the same relation-to-feature mapping for insert, update, and delete.
do $$
declare definition text; updated text;
begin
  definition:=pg_get_functiondef('private.enforce_workspace_access_level()'::regprocedure);
  updated:=replace(definition,'actor_level:=private.effective_workspace_access(wid,actor);',
    $change$actor_level:=private.member_section_level(wid,actor,case
      when tg_table_name in ('workspace_members','workspace_departments') and exists(select 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=actor and m.role='md') then 'team'
      when tg_table_name in ('workspace_members','workspace_departments','workspace_feature_overrides','workspace_invites','workspace_staff_settings') then 'staff'
      when tg_table_name in ('report_drafts','reports') then 'reports'
      when tg_table_name in ('sources','signals','sync_runs','workspace_signal_keywords') then 'listening'
      when tg_table_name in ('workspace_provider_credentials','collection_credit_limits') then 'integrations'
      when tg_table_name in ('meta_portfolios','workspace_meta_credentials') then 'portfolio'
      when tg_table_name in ('time_accounts','time_account_groups','time_account_assignments') then 'accounts'
      when tg_table_name in ('time_entries','time_entry_notes') then 'time'
      when tg_table_name='workspace_assets' then 'assets'
      when tg_table_name in ('tasks','projects','campaigns') then tg_table_name
      else null end);$change$);
  if updated=definition then raise exception 'Expected workspace access trigger'; end if;
  execute updated;
end $$;

revoke all on function private.reset_member_section_levels(),private.member_section_level(uuid,uuid,text),
  private.current_section_access(uuid),private.staff_section_access(uuid,uuid),private.save_staff_section_access(uuid,uuid,jsonb,jsonb),
  public.staff_section_access(uuid,uuid),public.save_staff_section_access(uuid,uuid,jsonb,jsonb) from public,anon,authenticated,service_role;
grant execute on function private.current_section_access(uuid),private.staff_section_access(uuid,uuid),private.save_staff_section_access(uuid,uuid,jsonb,jsonb),
  public.staff_section_access(uuid,uuid),public.save_staff_section_access(uuid,uuid,jsonb,jsonb) to authenticated;
notify pgrst,'reload schema';
