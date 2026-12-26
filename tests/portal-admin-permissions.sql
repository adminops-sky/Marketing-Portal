begin;
do $$
declare
  wid uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); boss uuid:=gen_random_uuid();
  operator uuid:=gen_random_uuid(); employee uuid:=gen_random_uuid(); peer uuid:=gen_random_uuid();
  custom uuid; reviewers uuid; selection jsonb; snapshot jsonb;
  empty_duties jsonb:='{"role":null,"groups":{}}';
begin
  insert into auth.users(id,email,email_confirmed_at)
    select id,id::text||'@portal-admin.test',now() from unnest(array[boss,operator,employee,peer]) id;
  update private.account_approvals set approved_at=now() where user_id in (boss,operator,employee,peer);
  insert into private.platform_administrators(user_id) values(operator);
  insert into public.organizations(id,name) values(wid,'Portal');
  insert into public.workspaces(id,organization_id,name) values(wid,wid,'Local'),(other,wid,'Other');
  insert into public.workspace_members(workspace_id,user_id,role) values
    (wid,boss,'admin'),(other,boss,'member'),(wid,employee,'member'),(wid,peer,'admin');
  insert into private.workspace_feature_overrides(workspace_id,user_id,settings) values(wid,boss,'{"reports":false}');
  update auth.users set invited_at=now(),encrypted_password='' where id=boss;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',boss::text,true);
  begin
    perform public.workspace_admin_assignments(wid);
    raise exception 'password setup bypass';
  exception when insufficient_privilege then null; end;
  reset role;
  update auth.users set invited_at=null where id=boss;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',boss::text,true);
  if (select count(*) from public.workspace_feature_access(wid) where allowed)<>15
    or exists(select from public.workspace_admin_assignments(wid) where member_id=operator)
    then raise exception 'Admin visibility or platform directory leakage'; end if;
  reviewers:=public.save_permission_group(wid,null,null,'Reviewers','',
    '{"tasks":{"level":"deny","blocked":["tasks.insert"]}}',false);
  selection:=jsonb_build_object(reviewers,1);
  custom:=public.save_workspace_custom_section_access(wid,null,'Content QA','view',array['tasks'],'{}',null);
  snapshot:=public.read_workspace_builtin_permissions(wid,'member');
  perform public.save_workspace_builtin_section_access(wid,'member','{}',false,'{"projects":"editor"}',snapshot);
  perform public.save_staff_function_access(wid,employee,'{"campaigns":false}','{"tasks":"view"}','{"tasks.delete":true}');
  if not exists(select from public.staff_function_access(wid,employee) where target='tasks' and 'delete'=any(blocked))
    or not exists(select from public.staff_section_access(wid,employee) where feature='tasks' and access_level='view')
    then raise exception 'Individual permission change missing'; end if;
  perform public.assign_workspace_custom_role(wid,employee,custom,null);
  perform public.update_staff_access(wid,employee,'member',null);
  perform public.save_workspace_admin_assignment(wid,boss,custom::text,selection,empty_duties);
  if not exists(select from public.workspace_admin_assignments(wid) where member_id=boss
      and duties->>'role'=custom::text and duties->'groups'=selection)
    or not exists(select from public.workspace_feature_access(wid) where feature='tasks' and allowed and access_level='full')
    or not exists(select from public.workspace_custom_roles(wid) where role_id=custom and member_count=1)
    or public.is_platform_admin() then raise exception 'Admin duties changed authority or failed to save'; end if;
  begin
    perform public.save_workspace_admin_assignment(wid,boss,null,'{}',empty_duties);
    raise exception 'Stale assignment accepted';
  exception when sqlstate 'PT409' then null; end;
  begin
    perform public.save_workspace_admin_assignment(wid,operator,'member',selection,empty_duties);
    raise exception 'Local Admin edited a platform account';
  exception when insufficient_privilege then null; end;
  begin
    perform public.save_workspace_admin_assignment(wid,peer,'admin',selection,empty_duties);
    raise exception 'Privileged role accepted as an operational role';
  exception when check_violation then null; end;
  begin
    perform public.assign_workspace_custom_role(wid,peer,custom,null);
    raise exception 'Peer admin demoted';
  exception when insufficient_privilege then null; end;
  begin
    perform public.save_workspace_builtin_permissions(wid,'admin','{}',true);
    raise exception 'Admin edited own role policy';
  exception when insufficient_privilege then null; end;
  begin
    perform public.workspace_admin_assignments(other);
    raise exception 'Admin crossed workspace boundary';
  exception when insufficient_privilege then null; end;
  begin
    perform public.save_permission_group(wid,reviewers,1,'','','{}',true);
    raise exception 'Assigned group archived';
  exception when foreign_key_violation then null; end;
  perform set_config('request.jwt.claim.sub',operator::text,true);
  perform public.save_workspace_admin_assignment(wid,operator,'lead',selection,empty_duties);
  if not exists(select from public.workspace_admin_assignments(wid) where member_id=operator and duties->>'role'='lead')
    or not exists(select from public.workspace_permission_groups(wid,null) where id=reviewers and member_count=2)
    or exists(select from public.workspace_members where workspace_id=wid and user_id=operator)
    or not public.is_platform_admin() then raise exception 'Super Admin identity or assignments changed'; end if;
  begin
    perform public.save_workspace_admin_assignment(other,operator,'lead',selection,empty_duties);
    raise exception 'Foreign group accepted';
  exception when sqlstate 'PT409' then null; end;
  perform set_config('request.jwt.claims','{"client_id":"external"}',true);
  begin
    perform public.workspace_admin_assignments(wid);
    raise exception 'OAuth client reached assignment directory';
  exception when insufficient_privilege then null; end;
  reset role;
  perform set_config('request.jwt.claims','{}',true);
  perform set_config('request.jwt.claim.sub','',true);
  delete from private.platform_administrators where user_id=operator;
  update public.workspace_members set role='member' where user_id=boss and workspace_id=wid;
  if exists(select from private.workspace_admin_duties where workspace_id=wid)
    or exists(select from private.workspace_admin_groups where workspace_id=wid)
    or (select count(*) from private.permission_group_audit where workspace_id=wid and operation='admin_assignment')<>2
    then raise exception 'Assignment cleanup or audit failed'; end if;
end $$;
rollback;
