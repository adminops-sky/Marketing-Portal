-- Isolated migrated database only. All account IDs and test invitations are local.
begin;
create temporary table access_ids(name text primary key,id uuid default gen_random_uuid());
insert into access_ids(name) select unnest(array['org','wid','foreign','owner','admin','md','head','manager',
  'peer','lead','member','analyst','viewer','platform','invitee','stale','project','task','outside']);
create function pg_temp.access_id(key text) returns uuid language sql stable as $$
  select id from access_ids where name=key
$$;
grant select on access_ids to authenticated;
insert into auth.users(id,email,email_confirmed_at)
  select id,name||'@access.test',now() from access_ids where name not in ('org','wid','foreign','project','task');
update private.account_approvals set approved_at=now() where user_id in (select id from access_ids);
insert into public.organizations(id,name) values(pg_temp.access_id('org'),'Reporting');
insert into public.workspaces(id,name,organization_id) select id,name,pg_temp.access_id('org') from access_ids where name in ('wid','foreign');
insert into public.workspace_departments(workspace_id,code,name) values
  (pg_temp.access_id('wid'),'DG','Digital'),(pg_temp.access_id('wid'),'CR','Creative') on conflict do nothing;
insert into public.workspace_members(workspace_id,user_id,role,department_code,display_name)
  select pg_temp.access_id('wid'),id,case when name='peer' then 'manager' else name end,
    case when name in ('owner','admin','md') then null when name='analyst' then 'CR' else 'DG' end,name
  from access_ids where name in ('owner','admin','md','head','manager','peer','lead','member','analyst','viewer');
insert into public.workspace_members(workspace_id,user_id,role) values(pg_temp.access_id('foreign'),pg_temp.access_id('owner'),'owner');
insert into public.workspace_members(workspace_id,user_id,role,display_name) values
  (pg_temp.access_id('foreign'),pg_temp.access_id('outside'),'manager','Other supervisor'),
  (pg_temp.access_id('foreign'),pg_temp.access_id('member'),'member','Second team');
insert into private.platform_administrators(user_id) values(pg_temp.access_id('platform'));
insert into public.projects(workspace_id,id,name) values(pg_temp.access_id('wid'),pg_temp.access_id('project'),'Local');
insert into public.tasks(workspace_id,id,project_id,title,assignee,created_by)
  values(pg_temp.access_id('wid'),pg_temp.access_id('task'),pg_temp.access_id('project'),'Task',pg_temp.access_id('member'),pg_temp.access_id('owner'));

set local role authenticated;
do $$
declare
  wid uuid:=pg_temp.access_id('wid'); employee uuid:=pg_temp.access_id('member');
  manager uuid:=pg_temp.access_id('manager'); peer uuid:=pg_temp.access_id('peer'); owner_id uuid:=pg_temp.access_id('owner');
  editor uuid; deny_id uuid; foreign_group uuid; choice jsonb; pair jsonb; actor text; capabilities jsonb;
  timer uuid; code text; stale text; custom uuid; prior_access jsonb; blocked_actor text;
  other uuid:=pg_temp.access_id('foreign'); outside_id uuid:=pg_temp.access_id('outside');
  lead_id uuid:=pg_temp.access_id('lead'); result jsonb;
  edit_entries jsonb:='{"time":{"level":"editor","blocked":["time_entries.delete"]}}';
  protected_feature text;
  day date:=(now() at time zone 'Africa/Cairo')::date-2;
begin
  foreach actor in array array['owner','admin','md','head','manager','lead','member','analyst','viewer','platform'] loop
    perform set_config('request.jwt.claim.sub',pg_temp.access_id(actor)::text,true);
    capabilities:=public.workspace_time_capabilities(wid);
    if (capabilities->>'start')::boolean is distinct from (actor not in ('md','viewer','platform'))
      or (capabilities->>'review')::boolean is distinct from (actor not in ('member','analyst','viewer'))
      then raise exception 'Wrong time authority % %',actor,capabilities; end if;
    if actor in ('viewer','platform','md') then
      begin
        perform public.log_account_cairo_time(wid,null,'No membership or write authority','meeting',day,'08:00','08:30',null,null);
        raise exception 'Bypassed time authority %',actor;
      exception when insufficient_privilege then null; end;
    end if;
  end loop;
  perform set_config('request.jwt.claim.sub',pg_temp.access_id('analyst')::text,true);
  select jsonb_object_agg(feature,jsonb_build_array(allowed,access_level)) into prior_access
    from public.workspace_feature_access(wid);
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  perform public.set_staff_supervisor(wid,lead_id,manager,null);
  begin
    perform public.set_staff_supervisor(wid,manager,manager,null);
    raise exception 'Self-supervision accepted';
  exception when sqlstate 'PT409' then null; end;
  begin
    perform public.set_staff_supervisor(wid,manager,lead_id,null);
    raise exception 'Cycle through a direct report accepted';
  exception when sqlstate 'PT409' then null; end;
  begin
    perform public.set_staff_supervisor(wid,employee,outside_id,null);
    raise exception 'Supervisor from another workspace accepted';
  exception when foreign_key_violation then null; end;
  begin
    perform public.set_staff_supervisor(wid,employee,pg_temp.access_id('viewer'),null);
    raise exception 'Ineligible supervisor accepted';
  exception when foreign_key_violation then null; end;
  perform public.set_staff_supervisor(other,employee,outside_id,null);
  perform public.set_staff_supervisor(wid,employee,manager,null);
  begin
    perform public.set_staff_supervisor(wid,pg_temp.access_id('analyst'),manager,null);
    raise exception 'Cross-department manager accepted';
  exception when foreign_key_violation then null; end;
  perform set_config('request.jwt.claim.sub',employee::text,true);
  if not exists(select 1 from public.workspace_reporting_lines(other,array[employee])
    where supervisor_name='Other supervisor') then raise exception 'Second workspace line lost'; end if;
  if not exists(select 1 from public.workspace_reporting_lines(wid,array[employee])
    where supervisor_name='manager' and supervisor_role='Marketing manager') then raise exception 'Supervisor missing'; end if;
  if exists(select 1 from public.workspace_reporting_lines(wid,array[peer])) then raise exception 'Unrelated personal reporting line'; end if;
  perform public.log_account_cairo_time(wid,null,'Team check-in','meeting',day,'10:00','10:30',null,null);
  perform set_config('request.jwt.claim.sub',manager::text,true);
  result:=public.time_log_duration(wid,'all','direct','all','all',1,null,null,false,5000);
  if result#>>'{summary,seconds}' is distinct from '1800' or result#>>'{summary,entries}' is distinct from '1'
    or jsonb_array_length(result->'rows') is distinct from 1 then raise exception 'Export scope mismatch'; end if;
  if exists(select 1 from public.workspace_reporting_lines(other,array[employee]))
    or public.time_log_duration(wid,'all','forged','all','all',1,null,null,false)#>>'{summary,entries}' is distinct from '0'
    then raise exception 'Forged report scope or workspace exposed data'; end if;
  if (public.time_log(wid,'all','direct','all','all',1)#>>'{summary,seconds}')::integer is distinct from 1800
    then raise exception 'Direct reports mismatch'; end if;
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  perform public.set_staff_supervisor(wid,employee,peer,manager);
  perform set_config('request.jwt.claim.sub',manager::text,true);
  if exists(select 1 from jsonb_array_elements(public.time_log(wid,'all','direct','all','all',1)->'rows'))
    then raise exception 'Reassignment stale'; end if;
  begin
    perform public.save_permission_group(wid,null,null,'Escalation','',edit_entries,false);
    raise exception 'Manager created a group';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  foreach protected_feature in array array['staff','integrations'] loop
    begin
      perform public.save_permission_group(wid,null,null,'Restricted','',
        jsonb_build_object(protected_feature,jsonb_build_object('level','full','blocked','[]'::jsonb)),false);
      raise exception 'Permission group granted %',protected_feature;
    exception when check_violation then null; end;
  end loop;
  editor:=public.save_permission_group(wid,null,null,'Editors','Own time',edit_entries,false);
  deny_id:=public.save_permission_group(wid,null,null,'Deny','', '{"time":{"level":"deny","blocked":[]}}',false);
  foreign_group:=public.save_permission_group(pg_temp.access_id('foreign'),null,null,'Foreign','',edit_entries,false);
  choice:=jsonb_build_object(editor,1);
  pair:=choice||jsonb_build_object(deny_id,1);
  perform set_config('request.jwt.claim.sub',pg_temp.access_id('admin')::text,true);
  perform public.member_permission_groups(wid,employee,choice,'{}',true);
  if not exists(select from public.workspace_permission_groups(wid,employee) where id=editor and assigned)
    then raise exception 'Admin could not assign a workspace group'; end if;
  perform public.member_permission_groups(wid,employee,'{}',choice,true);
  foreach blocked_actor in array array['md','head','manager','lead','member','analyst','viewer','outside'] loop
    perform set_config('request.jwt.claim.sub',pg_temp.access_id(blocked_actor)::text,true);
    begin
      perform public.member_permission_groups(wid,employee,choice,'{}',true);
      raise exception 'Unauthorized assignment by %',blocked_actor;
    exception when insufficient_privilege then null; end;
    begin
      perform public.workspace_permission_groups(wid,employee);
      raise exception 'Unauthorized inventory by %',blocked_actor;
    exception when insufficient_privilege then null; end;
  end loop;
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  begin
    perform public.member_permission_groups(wid,pg_temp.access_id('platform'),choice,'{}',true);
    raise exception 'Platform actor assigned a group';
  exception when insufficient_privilege then null; end;
  if not exists(select 1 from public.workspace_permission_groups(wid,employee) g where g.id=editor and not g.assigned)
    then raise exception 'Group inventory missing'; end if;
  begin
    perform public.member_permission_groups(wid,employee,jsonb_build_object(foreign_group,1),'{}',true);
    raise exception 'Foreign group selected';
  exception when sqlstate 'PT409' then null; end;
  begin
    perform public.member_permission_groups(wid,owner_id,choice,'{}',true);
    raise exception 'Owner assigned to a group';
  exception when insufficient_privilege then null; end;
  if not exists(select 1 from public.member_permission_groups(wid,employee,choice,'{}',false)
      where feature='time' and access_level='editor' and allowed) then raise exception 'Preview mismatch'; end if;
  perform public.member_permission_groups(wid,employee,choice,'{}',true);
  begin
    perform public.save_permission_group(wid,editor,1,'','','{}',true);
    raise exception 'Assigned group archived';
  exception when foreign_key_violation then null; end;
  begin
    perform public.member_permission_groups(wid,employee,pair,'{}',true);
    raise exception 'Stale assignment accepted';
  exception when sqlstate 'PT409' then null; end;
  perform set_config('request.jwt.claim.sub',employee::text,true);
  if public.workspace_time_capabilities(wid)->>'remove' is distinct from 'false' then raise exception 'Action block missing'; end if;
  timer:=(public.change_live_timer(wid,'start',null,pg_temp.access_id('task'),'','task',null)->>'id')::uuid;
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  perform public.member_permission_groups(wid,employee,pair,choice,true);
  if (select count(*) from public.workspace_permission_groups(wid,employee) where assigned)<>2
    then raise exception 'Both permission groups must be assigned'; end if;
  perform set_config('request.jwt.claim.sub',employee::text,true);
  if not exists(select 1 from public.workspace_members where workspace_id=wid and user_id=employee
      and role='member' and custom_role_id is null and department_code='DG')
    or not exists(select 1 from public.workspace_reporting_lines(wid,array[employee]) where supervisor_name='peer')
    or public.can_delete_workspace(wid) is not false
    or public.is_platform_admin() is not false
    then raise exception 'Extra duties changed primary role, supervisor or administrative authority'; end if;
  if exists(select 1 from public.workspace_feature_access(wid) where feature='time' and allowed)
    or exists(select 1 from public.time_entries where workspace_id=wid)
    then raise exception 'Deny did not reach navigation and RLS'; end if;
  begin
    perform public.change_live_timer(wid,'start',null,pg_temp.access_id('task'),'','task',null);
    raise exception 'Denied timer accepted';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  perform public.member_permission_groups(wid,employee,choice,pair,true);
  if not exists(select 1 from public.time_entries where id=timer and state='stopped') then raise exception 'Timer still active'; end if;
  perform public.save_staff_section_access(wid,employee,'{"time":false}','{}');
  if exists(select 1 from public.member_permission_groups(wid,employee,choice,choice,false) where feature='time' and allowed)
    then raise exception 'Individual block overridden'; end if;
  perform public.member_permission_groups(wid,employee,'{}',choice,true);
  code:=public.issue_group_invitation(wid,'invitee@access.test','member','DG','Invitee','',manager,false,choice);
  stale:=public.issue_group_invitation(wid,'stale@access.test','member','DG','Stale','',manager,false,choice);
  perform set_config('request.jwt.claim.sub',pg_temp.access_id('invitee')::text,true);
  perform public.redeem_workspace_invite(code);
  if not exists(select 1 from public.workspace_feature_access(wid) where feature='time' and access_level='editor' and allowed)
    then raise exception 'Invitation lost group assignment'; end if;
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  perform public.save_permission_group(wid,editor,1,'Editors','Changed',edit_entries,false);
  begin
    perform public.save_permission_group(wid,editor,1,'Editors','Stale',edit_entries,false);
    raise exception 'Stale revision accepted';
  exception when sqlstate 'PT409' then null; end;
  perform set_config('request.jwt.claim.sub',pg_temp.access_id('stale')::text,true);
  -- The invited person gets the group as it is now, like its current members.
  perform public.redeem_workspace_invite(stale);
  if not exists(select 1 from public.workspace_feature_access(wid) where feature='time' and access_level='editor' and allowed)
    then raise exception 'The edited group was lost'; end if;
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  perform public.save_permission_group(wid,deny_id,1,'','','{}',true);
  begin
    perform public.member_permission_groups(wid,employee,jsonb_build_object(deny_id,2),'{}',true);
    raise exception 'Archived assignment accepted';
  exception when sqlstate 'PT409' then null; end;
  custom:=public.save_workspace_custom_section_access(wid,null,'Restricted custom','view',array['tasks'],'{}',null);
  perform public.assign_workspace_custom_role(wid,employee,custom,null);
  perform set_config('request.jwt.claim.sub',employee::text,true);
  if not exists(select 1 from public.workspace_reporting_lines(wid,array[employee])
    where supervisor_name='peer' and supervisor_role='Marketing manager')
    then raise exception 'Custom role lost its supervisor'; end if;
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  if exists(select 1 from public.member_permission_groups(wid,employee,jsonb_build_object(editor,2),'{}',true)
    where feature='time' and allowed) then raise exception 'Custom role ceiling ignored'; end if;
  perform set_config('request.jwt.claim.sub',pg_temp.access_id('analyst')::text,true);
  if (select count(*) from jsonb_object_keys(prior_access)) <> 15 or prior_access is distinct from
    (select jsonb_object_agg(feature,jsonb_build_array(allowed,access_level)) from public.workspace_feature_access(wid))
    then raise exception 'Group operations changed an unrelated member'; end if;
end $$;
reset role;
-- Removing a supervisor must not affect the same employee's other workspace.
update auth.users set banned_until=now()+interval '1 day' where id=pg_temp.access_id('outside');
set local role authenticated;
select set_config('request.jwt.claim.sub',pg_temp.access_id('member')::text,true);
do $$ begin
  if not exists(select 1 from public.workspace_reporting_lines(pg_temp.access_id('foreign'),array[pg_temp.access_id('member')])
    where supervisor_name is null and supervisor_role is null) then raise exception 'Suspended supervisor still visible'; end if;
end $$;
reset role;
update auth.users set banned_until=null where id=pg_temp.access_id('outside');
delete from public.workspace_members where user_id=pg_temp.access_id('outside') and workspace_id=pg_temp.access_id('foreign');
set local role authenticated;
do $$
declare employee uuid:=pg_temp.access_id('member'); other uuid:=pg_temp.access_id('foreign');
begin
  if not exists(select 1 from public.workspace_reporting_lines(other,array[employee]) where supervisor_name is null)
    or not exists(select 1 from public.workspace_reporting_lines(pg_temp.access_id('wid'),array[employee])
      where supervisor_name='peer') then raise exception 'Departure changed the wrong team'; end if;
  perform set_config('request.jwt.claim.sub',pg_temp.access_id('owner')::text,true);
  begin
    perform public.set_staff_supervisor(other,employee,pg_temp.access_id('outside'),null);
    raise exception 'Departed supervisor accepted';
  exception when foreign_key_violation then null; end;
end $$;
reset role;
do $$ begin
  if not exists(select 1 from private.permission_group_audit where operation='enroll') then raise exception 'Enrollment not audited'; end if;
end $$;
rollback;
