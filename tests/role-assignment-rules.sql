begin;
create temp table people(name text primary key,id uuid not null default gen_random_uuid());
insert into people(name) values('boss'),('admin'),('md'),('manager'),('lead'),('agent'),('viewer'),('blocked'),('custom');
grant select on people to authenticated;
create function pg_temp.p(who text) returns uuid language sql stable as $$ select id from people where name=who $$;
insert into auth.users(id,email,email_confirmed_at) select id,name||'@rules.test',now() from people;
update private.account_approvals set approved_at=now() where user_id in (select id from people);
insert into public.organizations(id,name) values('c1000000-0000-4000-8000-000000000001','Rules');
insert into public.workspaces(id,organization_id,name) values('c1000000-0000-4000-8000-000000000001','c1000000-0000-4000-8000-000000000001','Rules');
insert into public.workspace_departments(workspace_id,code,name) values('c1000000-0000-4000-8000-000000000001','DG','Digital') on conflict do nothing;
insert into public.workspace_members(workspace_id,user_id,role,department_code)
  select 'c1000000-0000-4000-8000-000000000001',id,case name when 'boss' then 'owner' when 'agent' then 'member' when 'blocked' then 'member' when 'custom' then 'member' else name end,
    case when name not in ('boss','admin','md') then 'DG' end from people;
insert into private.workspace_feature_overrides(workspace_id,user_id,settings) values('c1000000-0000-4000-8000-000000000001',pg_temp.p('blocked'),'{"tasks":false}');
insert into tests.crm_access(workspace_id,user_id,role_code,teams) values('c1000000-0000-4000-8000-000000000001',pg_temp.p('agent'),'sales_agent','{East}');
insert into public.projects(id,workspace_id,name) values('c1000000-0000-4000-8000-000000000002','c1000000-0000-4000-8000-000000000001','Work');
insert into public.tasks(id,workspace_id,project_id,title,assignee,created_by,status) values
  ('c1000000-0000-4000-8000-000000000003','c1000000-0000-4000-8000-000000000001','c1000000-0000-4000-8000-000000000002','Own work',pg_temp.p('manager'),pg_temp.p('manager'),'review');
insert into private.workspace_custom_roles(id,workspace_id,name,access_level,features) values
  ('c1000000-0000-4000-8000-000000000004','c1000000-0000-4000-8000-000000000001','Reader','view','{tasks}');
do $$
declare w uuid:='c1000000-0000-4000-8000-000000000001'; task uuid:='c1000000-0000-4000-8000-000000000003'; lead uuid; won uuid; who text; step record; saved uuid;
begin
  -- Tasks: no self-approval, and no assignee who cannot work on them.
  perform set_config('request.jwt.claim.sub',pg_temp.p('manager')::text,true);
  set local role authenticated;
  begin perform public.move_task(w,task,'approved'); raise exception 'Approved their own task';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',pg_temp.p('admin')::text,true);
  foreach who in array array['viewer','blocked'] loop
    begin perform public.assign_workspace_task(w,task,pg_temp.p(who)); raise exception 'Assigned a task to %',who;
    exception when check_violation then null; end;
    if exists(select from public.task_assignees(w) id where id=pg_temp.p(who)) then raise exception 'Offered %',who; end if;
  end loop;
  if not exists(select from public.task_assignees(w) id where id=pg_temp.p('agent')) then raise exception 'Agent missing'; end if;
  perform public.move_task(w,task,'approved');
  perform public.assign_workspace_task(w,task,pg_temp.p('agent'));

  -- Roles: an Admin cannot edit the Managing director role, and a built-in role drops a custom role's access.
  begin perform public.save_workspace_builtin_role(w,'md','Director',false); raise exception 'Admin renamed the MD role';
  exception when insufficient_privilege then null; end;
  begin perform public.save_workspace_builtin_permissions(w,'md','{}',true); raise exception 'Admin limited the MD role';
  exception when insufficient_privilege then null; end;
  -- The screen calls Full access "Works like: Manager" and every other level "Member". A lower level for Tasks does not change that.
  for step in select * from (values('full','full',true),('full','view',true),('editor','editor',false),('view','view',false)) v(role_level,tasks_level,sees_team) loop
    saved:=public.save_workspace_custom_section_access(w,null,'Works '||step.role_level||' '||step.tasks_level,step.role_level,'{tasks}',jsonb_build_object('tasks',step.tasks_level),null);
    perform public.assign_workspace_custom_role(w,pg_temp.p('custom'),saved,'DG');
    perform set_config('request.jwt.claim.sub',pg_temp.p('custom')::text,true);
    if exists(select from public.tasks where id=task) is distinct from step.sees_team then
      raise exception 'A custom role with % and Tasks at % does not work like the screen says',step.role_level,step.tasks_level; end if;
    perform set_config('request.jwt.claim.sub',pg_temp.p('admin')::text,true);
  end loop;
  perform public.assign_workspace_custom_role(w,pg_temp.p('custom'),'c1000000-0000-4000-8000-000000000004','DG');
  perform public.update_staff_access(w,pg_temp.p('custom'),'member','DG');
  if (select access_level from public.workspace_members where workspace_id=w and user_id=pg_temp.p('custom'))<>'full' then raise exception 'Kept the custom level'; end if;

  -- Reporting lines point upwards.
  perform public.set_staff_supervisor(w,pg_temp.p('lead'),pg_temp.p('manager'),null);
  begin perform public.set_staff_supervisor(w,pg_temp.p('manager'),pg_temp.p('lead'),null); raise exception 'Manager reports to a lead';
  exception when foreign_key_violation or sqlstate 'PT409' then null; end;
  begin perform public.set_staff_supervisor(w,pg_temp.p('agent'),pg_temp.p('custom'),null); raise exception 'Member reports to a member';
  exception when foreign_key_violation then null; end;

  -- Leads: losing CRM access sends open leads to approval, closed leads keep their owner.
  perform set_config('request.jwt.claim.sub',pg_temp.p('agent')::text,true);
  lead:=(public.crm_command(w,gen_random_uuid(),'{"kind":"create","name":"Open","phone":"+201000000001","interest":"One","team":"East"}')->>'id')::uuid;
  won:=(public.crm_command(w,gen_random_uuid(),'{"kind":"create","name":"Won","phone":"+201000000002","interest":"Two","team":"East"}')->>'id')::uuid;
  perform public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','deal','name','Deal','stage','won','id',won,'value',5,'currency','EGP'));
  perform set_config('request.jwt.claim.sub',pg_temp.p('admin')::text,true);
  perform public.remove_workspace_staff(w,pg_temp.p('agent'));
  reset role;
  if not exists(select from public.crm_leads where id=lead and owner_id is null and pending)
    or not exists(select from private.crm_assignment_reviews where lead_id=lead and reason='Owner left' and destination='East') then raise exception 'Open lead stranded'; end if;
  if not exists(select from public.crm_leads where id=won and owner_id=pg_temp.p('agent')) then raise exception 'Closed lead lost its owner'; end if;
  -- Deleting the whole workspace still works.
  insert into tests.crm_access(workspace_id,user_id,role_code,teams) values(w,pg_temp.p('lead'),'sales_agent','{East}');
  update public.crm_leads set owner_id=pg_temp.p('lead') where id=lead;
  delete from public.tasks where workspace_id=w; delete from public.projects where workspace_id=w;
  delete from public.workspaces where id=w;
end $$;
rollback;
