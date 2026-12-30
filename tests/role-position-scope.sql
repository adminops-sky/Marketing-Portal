-- Run only against a scratch database after all migrations.
begin;
create temporary table fixture_ids(name text primary key,id uuid not null);
insert into fixture_ids select name,gen_random_uuid() from unnest(array[
  'workspace','foreign_workspace','org','foreign_org','project',
  'owner1','owner2','admin1','admin2','md1','md2','head1','head2',
  'manager1','manager2','lead1','lead2','member1','member2','analyst','viewer','foreign_owner','super1','super2'
]) name;
create function pg_temp.fixture_id(key text) returns uuid language sql stable as $$
  select id from fixture_ids where name=key
$$;
grant select on fixture_ids to authenticated;

insert into auth.users(id,email,email_confirmed_at)
select id,name||'@role-scope.test',now() from fixture_ids
where name not in ('workspace','foreign_workspace','org','foreign_org','project');
update private.account_approvals set approved_at=now() where user_id in (select id from fixture_ids);
insert into private.platform_administrators(user_id) values
  (pg_temp.fixture_id('super1')),(pg_temp.fixture_id('super2'));
insert into public.organizations(id,name) values
  (pg_temp.fixture_id('org'),'Role scope'),(pg_temp.fixture_id('foreign_org'),'Foreign scope');
insert into public.workspaces(id,organization_id,name) values
  (pg_temp.fixture_id('workspace'),pg_temp.fixture_id('org'),'Role scope'),
  (pg_temp.fixture_id('foreign_workspace'),pg_temp.fixture_id('foreign_org'),'Role scope');
insert into public.workspace_departments(workspace_id,code,name,is_core) values
  (pg_temp.fixture_id('workspace'),'DG','Digital',true),
  (pg_temp.fixture_id('workspace'),'CR','Creative',true) on conflict do nothing;
insert into public.workspace_members(workspace_id,user_id,role,department_code)
select pg_temp.fixture_id('workspace'),id,
  regexp_replace(name,'[0-9]+$',''),
  case when name like 'head%' or name like 'manager%' or name like 'lead%' or name in ('member1','analyst') then 'DG'
       when name='member2' or name='viewer' then 'CR' end
from fixture_ids where name ~ '^(owner|admin|md|head|manager|lead|member)[12]$' or name in ('analyst','viewer');
insert into public.workspace_members(workspace_id,user_id,role)
values(pg_temp.fixture_id('foreign_workspace'),pg_temp.fixture_id('foreign_owner'),'owner');
insert into private.workspace_staff_settings(workspace_id,user_id,reports_to)
values(pg_temp.fixture_id('workspace'),pg_temp.fixture_id('member1'),pg_temp.fixture_id('lead1'))
on conflict(workspace_id,user_id) do update set reports_to=excluded.reports_to;
insert into public.projects(id,workspace_id,name) values(pg_temp.fixture_id('project'),pg_temp.fixture_id('workspace'),'Shared project');
insert into public.tasks(workspace_id,project_id,title,assignee,created_by,status) values
  (pg_temp.fixture_id('workspace'),pg_temp.fixture_id('project'),'Digital task',pg_temp.fixture_id('member1'),pg_temp.fixture_id('owner1'),'doing'),
  (pg_temp.fixture_id('workspace'),pg_temp.fixture_id('project'),'Creative task',pg_temp.fixture_id('member2'),pg_temp.fixture_id('owner1'),'doing');

set local role authenticated;
do $$
declare
  wid uuid:=pg_temp.fixture_id('workspace');
  foreign_wid uuid:=pg_temp.fixture_id('foreign_workspace');
  pair text[];
  custom uuid;
  original_page jsonb;
  original_dashboard jsonb;
  original_access jsonb;
  current_page jsonb;
  current_dashboard jsonb;
  today date:=(statement_timestamp() at time zone 'Africa/Cairo')::date;
begin
  foreach pair slice 1 in array array[
    array['owner1','owner2'],array['admin1','admin2'],array['md1','md2'],
    array['head1','head2'],array['manager1','manager2'],array['lead1','lead2'],
    array['super1','super2']
  ] loop
    perform set_config('request.jwt.claim.sub',pg_temp.fixture_id(pair[1])::text,true);
    original_page:=public.command_center_task_page(wid,null,'all',1);
    original_dashboard:=public.command_center_period_analytics(wid,'month',today);
    select jsonb_object_agg(feature, jsonb_build_array(allowed, access_level))
      into original_access from public.workspace_feature_access(wid);
    if (select count(distinct feature) from public.workspace_feature_access(wid)
        where allowed is not null and access_level in ('view','editor','full')) <> 15 then
      raise exception 'Incomplete section permissions for %',pair[1]; end if;
    perform set_config('request.jwt.claim.sub',pg_temp.fixture_id(pair[2])::text,true);
    if original_access is distinct from (select jsonb_object_agg(feature, jsonb_build_array(allowed, access_level))
        from public.workspace_feature_access(wid)) then
      raise exception 'Equivalent role and scope produced different permissions for %',pair; end if;
    current_page:=public.command_center_task_page(wid,null,'all',1);
    current_dashboard:=public.command_center_period_analytics(wid,'month',today);
    -- Compare the same shared work while checking that the private self row follows the actor.
    if pair[1] in ('head1','manager1','lead1') then
      if not original_dashboard->'members' @> jsonb_build_array(jsonb_build_object('id',pg_temp.fixture_id(pair[1])))
        or not current_dashboard->'members' @> jsonb_build_array(jsonb_build_object('id',pg_temp.fixture_id(pair[2])))
        or original_dashboard->'members' @> jsonb_build_array(jsonb_build_object('id',pg_temp.fixture_id(pair[2])))
        or current_dashboard->'members' @> jsonb_build_array(jsonb_build_object('id',pg_temp.fixture_id(pair[1])))
        then raise exception 'Peer or self mismatch for %', pair; end if;
      original_dashboard:=jsonb_set(original_dashboard,'{members}',(
        select jsonb_agg(row order by row->>'id') from jsonb_array_elements(original_dashboard->'members') row
        where row->>'id'<>pg_temp.fixture_id(pair[1])::text));
      current_dashboard:=jsonb_set(current_dashboard,'{members}',(
        select jsonb_agg(row order by row->>'id') from jsonb_array_elements(current_dashboard->'members') row
        where row->>'id'<>pg_temp.fixture_id(pair[2])::text));
    end if;
    if original_page is distinct from current_page or original_dashboard is distinct from current_dashboard
      or (current_page->>'total')::int <> (case when pair[1] in ('head1','manager1','lead1') then 1 else 2 end)
      then raise exception 'Unequal shared dashboard for %',pair; end if;
    if pair[1] like 'super%' then
      if public.is_platform_admin() is not true
        or exists(select 1 from public.workspace_members where workspace_id=wid and user_id=auth.uid())
        or exists(select 1 from public.workspace_feature_access(wid) where not allowed or access_level<>'full')
        then raise exception 'Platform access must work without owner membership'; end if;
    else
      if public.is_platform_admin() is not false or exists(select 1 from public.workspace_feature_access(foreign_wid))
        then raise exception 'Platform or foreign access granted to %',pair[2]; end if;
      begin
        perform public.command_center_task_page(foreign_wid,null,'all',1);
        raise exception 'Foreign workspace access granted to %',pair[2];
      exception when insufficient_privilege then null; end;
    end if;
  end loop;
  perform set_config('request.jwt.claim.sub',pg_temp.fixture_id('analyst')::text,true);
  if exists(select 1 from public.tasks where workspace_id=wid) then raise exception 'Analyst saw unrelated tasks'; end if;
  perform set_config('request.jwt.claim.sub',pg_temp.fixture_id('viewer')::text,true);
  if (select array_agg(title) from public.tasks where workspace_id=wid) is distinct from array['Creative task'] then raise exception 'Viewer did not read exactly the tasks of the own department'; end if;
  begin
    perform public.move_task(wid,(select id from public.tasks where workspace_id=wid limit 1),'review');
    raise exception 'Viewer moved a task';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',pg_temp.fixture_id('member2')::text,true);
  if (select count(*) from public.tasks where workspace_id=wid)<>1 then
    raise exception 'Member personal task boundary changed'; end if;
  perform set_config('request.jwt.claim.sub',pg_temp.fixture_id('super1')::text,true);
  if not exists(select 1 from public.platform_user_accounts(wid) where member_id=pg_temp.fixture_id('owner2') and deletable)
    or not exists(select 1 from public.platform_user_accounts(wid) where member_id=pg_temp.fixture_id('admin2') and deletable)
    or not exists(select 1 from public.platform_user_accounts(null) where member_id=pg_temp.fixture_id('super2') and deletable)
    then raise exception 'Super Admin cannot delete eligible accounts'; end if;
  if exists(select 1 from public.platform_user_accounts(null) where member_id=pg_temp.fixture_id('super1') and deletable)
    or exists(select 1 from public.platform_user_accounts(foreign_wid) where member_id=pg_temp.fixture_id('foreign_owner') and deletable)
    then raise exception 'Self or last workspace owner deletion was enabled'; end if;
  custom:=public.save_workspace_custom_section_access(wid,null,'Fixture custom role','view',array['tasks'],'{}',null);
  perform public.assign_workspace_custom_role(wid,pg_temp.fixture_id('member2'),custom,null);
  perform set_config('request.jwt.claim.sub',pg_temp.fixture_id('member2')::text,true);
  if (select array_agg(feature) from public.workspace_feature_access(wid) where allowed)
      is distinct from array['tasks']::text[]
    or not exists(select 1 from public.workspace_feature_access(wid) where feature='tasks' and access_level='view')
    or exists(select 1 from public.projects where workspace_id=wid) then
    raise exception 'Task-only custom role retained unrelated access'; end if;
  perform set_config('request.jwt.claim.sub',pg_temp.fixture_id('super1')::text,true);
  begin
    perform public.delete_workspace_custom_role(wid,custom);
    raise exception 'Custom role deleted while membership depended on it';
  exception when foreign_key_violation then null; end;
  begin
    perform public.delete_workspace_custom_role(wid,pg_temp.fixture_id('owner1'));
    raise exception 'A non-custom identifier deleted a built-in role';
  exception when no_data_found then null; end;
  perform public.remove_workspace_access(wid,pg_temp.fixture_id('member2'),null);
  perform set_config('request.jwt.claim.sub',pg_temp.fixture_id('member2')::text,true);
  if exists(select 1 from public.workspace_feature_access(wid))
    or exists(select 1 from public.tasks where workspace_id=wid)
    or exists(select 1 from public.workspaces where id=wid) then
    raise exception 'Removed member retained access'; end if;
  perform set_config('request.jwt.claim.sub',pg_temp.fixture_id('super1')::text,true);
  perform public.delete_workspace_custom_role(wid,custom);
  perform public.remove_workspace_access(wid,pg_temp.fixture_id('manager2'),null);
  perform public.remove_workspace_access(wid,pg_temp.fixture_id('viewer'),null);
  if exists(select 1 from public.workspace_members where workspace_id=wid and user_id in
    (pg_temp.fixture_id('member2'),pg_temp.fixture_id('manager2'),pg_temp.fixture_id('viewer')))
    then raise exception 'Super Admin did not remove every targeted membership'; end if;
  perform public.delete_platform_user(wid,pg_temp.fixture_id('owner2'),'owner2@role-scope.test');
  if exists(select 1 from public.platform_user_accounts(wid) where member_id=pg_temp.fixture_id('owner2'))
    then raise exception 'Eligible owner deletion did not complete'; end if;
end $$;
rollback;
