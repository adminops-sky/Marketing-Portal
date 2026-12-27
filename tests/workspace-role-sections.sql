-- Role settings restrict current decisions. The fixtures are rolled back.
begin;
create temporary table role_section_ids(name text primary key,id uuid default gen_random_uuid());
insert into role_section_ids(name) select unnest(array['org','team','other','owner','operator','employee','project','task','timer']);
create function pg_temp.rid(key text) returns uuid language sql stable as $$
  select id from role_section_ids where name=key
$$;
grant select on role_section_ids to authenticated;
insert into auth.users(id,email,email_confirmed_at)
  select id,name||'@role-sections.test',now() from role_section_ids where name in ('owner','operator','employee');
update private.account_approvals set approved_at=now() where user_id in (select id from role_section_ids);
insert into public.organizations(id,name) values(pg_temp.rid('org'),'Role sections');
insert into public.workspaces(id,organization_id,name)
  select id,pg_temp.rid('org'),name from role_section_ids where name in ('team','other');
insert into public.workspace_members(workspace_id,user_id,role,access_level)
  select w.id,m.id,m.name,'full' from role_section_ids w cross join role_section_ids m
    where w.name in ('team','other') and m.name='owner'
  union all select w.id,pg_temp.rid('employee'),'member','full' from role_section_ids w where w.name in ('team','other');
insert into private.platform_administrators(user_id) values(pg_temp.rid('operator'));
insert into public.projects(id,workspace_id,name) values(pg_temp.rid('project'),pg_temp.rid('team'),'Local campaign');
insert into public.tasks(id,workspace_id,project_id,title,assignee,created_by)
  values(pg_temp.rid('task'),pg_temp.rid('team'),pg_temp.rid('project'),'Local task',pg_temp.rid('employee'),pg_temp.rid('owner'));
insert into public.time_entries(id,workspace_id,task_id,user_id,state,started_at,resumed_at,entry_kind)
  values(pg_temp.rid('timer'),pg_temp.rid('team'),pg_temp.rid('task'),pg_temp.rid('employee'),
    'running',now()-interval '1 minute',now()-interval '1 minute','task');
set local role authenticated;
do $$
declare
  wid uuid:=pg_temp.rid('team'); other uuid:=pg_temp.rid('other');
  employee uuid:=pg_temp.rid('employee'); snapshot jsonb; saved uuid; group_id uuid;
begin
  perform set_config('request.jwt.claim.sub',pg_temp.rid('owner')::text,true);
  -- An owner may change every built-in role except their own, in their own workspace.
  perform public.save_workspace_builtin_section_access(wid,'member','{}',false,'{"time":"view"}',public.read_workspace_builtin_permissions(wid,'member'));
  perform public.save_workspace_builtin_section_access(wid,'admin','{}',true,'{}',public.read_workspace_builtin_permissions(wid,'admin'));
  if (public.read_workspace_builtin_permissions(wid,'admin')->>'readOnly')::boolean is not true then raise exception 'Owner could not change the Admin role'; end if;
  perform public.save_workspace_builtin_section_access(wid,'admin','{}',false,'{}',public.read_workspace_builtin_permissions(wid,'admin'));
  perform public.save_workspace_builtin_section_access(wid,'member','{}',false,'{}',public.read_workspace_builtin_permissions(wid,'member'));
  begin
    perform public.save_workspace_builtin_permissions(wid,'owner','{}',true);
    raise exception 'Owner changed the Owner role';
  exception when insufficient_privilege then null; end;
  group_id:=public.save_permission_group(wid,null,null,'Time collaborators','', '{"time":{"level":"full","blocked":[]}}',false);
  perform public.member_permission_groups(wid,employee,jsonb_build_object(group_id,1),'{}',true);

  perform set_config('request.jwt.claim.sub',pg_temp.rid('operator')::text,true);
  snapshot:=public.read_workspace_builtin_permissions(wid,'member');
  perform public.save_workspace_builtin_section_access(wid,'member','{"campaigns":false}',false,'{"time":"view","tasks":"editor"}',snapshot);
  if (select default_level from public.staff_section_access(wid,employee) where feature='time') is distinct from 'view'
    then raise exception 'Individual editor did not reflect the role section limit'; end if;
  begin
    perform public.save_workspace_builtin_section_access(wid,'member','{}',false,'{}',snapshot);
    raise exception 'Stale role editor overwrote a committed change';
  exception when sqlstate 'PT409' then null; end;
  begin
    perform public.save_workspace_builtin_section_access(wid,'owner','{}',false,'{}',null);
    raise exception 'Protected owner role editable';
  exception when insufficient_privilege then null; end;

  perform set_config('request.jwt.claim.sub',employee::text,true);
  if (select access_level from public.workspace_feature_access(wid) where feature='time' and allowed) is distinct from 'view'
    or (select access_level from public.workspace_feature_access(wid) where feature='tasks' and allowed) is distinct from 'editor'
    or (select access_level from public.workspace_feature_access(other) where feature='time' and allowed) is distinct from 'full'
    or exists(select from public.workspace_feature_access(wid) where feature='campaigns' and allowed)
    or (public.workspace_time_capabilities(wid)->>'start')::boolean is distinct from false
    then raise exception 'Member levels, visibility or workspace isolation mismatch'; end if;
  if not exists(select from public.time_entries where id=pg_temp.rid('timer') and state='stopped' and ended_at is not null)
    then raise exception 'Role cap left an active timer'; end if;

  perform set_config('request.jwt.claim.sub',pg_temp.rid('operator')::text,true);
  perform public.save_workspace_builtin_section_access(wid,'member','{}',false,'{}',public.read_workspace_builtin_permissions(wid,'member'));
  perform set_config('request.jwt.claim.sub',pg_temp.rid('owner')::text,true);
  saved:=public.save_workspace_custom_section_access(wid,null,'Reading and delivery','editor',
    array['time','tasks'],'{"time":"view"}',null);
  snapshot:=public.read_workspace_custom_role_editor(wid,saved);
  if snapshot->'levels'->>'time' is distinct from 'view' or public.read_workspace_custom_role_editor(other,saved) is not null
    then raise exception 'Wrong custom role settings or foreign lookup'; end if;
  begin
    perform public.save_workspace_custom_section_access(wid,saved,'Above ceiling','editor',array['tasks'],'{"tasks":"full"}',snapshot);
    raise exception 'Custom sections exceeded the role capability ceiling';
  exception when check_violation then null; end;
  perform public.assign_workspace_custom_role(wid,employee,saved,null);

  perform set_config('request.jwt.claim.sub',employee::text,true);
  if (select access_level from public.workspace_feature_access(wid) where feature='time' and allowed) is distinct from 'view'
    or (select access_level from public.workspace_feature_access(wid) where feature='tasks' and allowed) is distinct from 'editor'
    or public.read_workspace_custom_role_editor(wid,saved) is not null then
    raise exception 'Custom section policy did not match its assigned scope'; end if;
  perform set_config('request.jwt.claim.sub',pg_temp.rid('owner')::text,true);
  perform public.save_workspace_custom_section_access(wid,saved,'Reading and delivery','editor',array['tasks'],'{}',snapshot);
  perform set_config('request.jwt.claim.sub',employee::text,true);
  if (public.workspace_time_capabilities(wid) is not null) then raise exception 'Custom role hide did not revoke Time'; end if;
end $$;
reset role;
do $$ begin
  if (select count(*) from private.workspace_role_access_audit where workspace_id=pg_temp.rid('team'))<>8
    or not exists(select from private.workspace_role_access_audit where workspace_id=pg_temp.rid('team')
      and actor_id=pg_temp.rid('operator') and role_key='member'
      and before_settings->'levels'='{}'::jsonb and after_settings->'levels'->>'time'='view')
    then raise exception 'Role changes missing audit history'; end if;
end $$;
rollback;
