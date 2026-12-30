begin;
-- Changes one CRM access setting as the signed-in person, with the current revision.
create function pg_temp.change(wid uuid,change jsonb) returns void language sql as
  $$ select public.crm_update(wid,(public.crm_settings(wid)->>'revision')::uuid,change) $$;
create function pg_temp.as_user(id uuid) returns void language sql as $$ select set_config('request.jwt.claim.sub',id::text,true) $$;
create function pg_temp.refused(wid uuid,change jsonb,code text) returns void language plpgsql as $$ begin
  begin perform pg_temp.change(wid,change);
  exception when others then
    if sqlstate=code then return; end if;
    raise exception '% gave % %, expected %',change,sqlstate,sqlerrm,code; end;
  raise exception '% was accepted',change;
end $$;

do $$
declare
  a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid();
  boss uuid:=gen_random_uuid(); admin_id uuid:=gen_random_uuid(); mgr uuid:=gen_random_uuid(); leader uuid:=gen_random_uuid();
  rep uuid:=gen_random_uuid(); beside uuid:=gen_random_uuid(); designer uuid:=gen_random_uuid(); watcher uuid:=gen_random_uuid();
  keeper uuid:=gen_random_uuid(); root uuid:=gen_random_uuid();
  tree jsonb; other_team uuid; lid uuid; place text; gid uuid; v jsonb; seen int;
begin
  insert into auth.users(id,email,email_confirmed_at)
    select id,id::text||'@teams.test',now() from unnest(array[boss,admin_id,mgr,leader,rep,beside,designer,watcher,keeper,root]) id;
  update private.account_approvals set approved_at=now() where approved_at is null;
  insert into private.platform_administrators(user_id) values(root);
  insert into public.organizations(id,name) values(a,'Teams');
  insert into public.workspaces(id,organization_id,name) values(a,a,'One'),(b,a,'Two');
  insert into public.workspace_members(workspace_id,user_id,role) values(a,boss,'owner'),(a,admin_id,'admin'),(a,mgr,'member'),
    (a,leader,'member'),(a,rep,'member'),(a,beside,'member'),(a,designer,'member'),(a,watcher,'viewer'),(a,keeper,'member'),(b,boss,'owner');

  -- An owner has the same CRM access as an admin, and only in their own workspaces.
  perform pg_temp.as_user(boss);
  v:=public.crm_context(a);
  if v->>'name' is distinct from 'Owner' or not v ? 'administrator' then raise exception 'Owner has no CRM access %',v; end if;
  perform pg_temp.as_user(admin_id);
  if public.crm_context(a)->'permissions' is distinct from v->'permissions' then raise exception 'Owner and admin differ'; end if;
  if public.crm_context(b) is not null then raise exception 'Admin crossed workspaces'; end if;

  -- Every workspace starts with the default team.
  perform pg_temp.as_user(boss);
  if public.crm_settings(a)#>>'{teams,0,name}' is distinct from 'General' then raise exception 'No default team'; end if;

  -- Sales > North > Deep, and Sales > South.
  perform pg_temp.change(a,'{"kind":"team","name":" Sales "}');
  tree:=(select jsonb_object_agg(t->>'name',t->>'id') from jsonb_array_elements(public.crm_settings(a)->'teams') t);
  perform pg_temp.change(a,jsonb_build_object('kind','team','name','North','parent',tree->>'Sales'));
  perform pg_temp.change(a,jsonb_build_object('kind','team','name','South','parent',tree->>'Sales'));
  tree:=(select jsonb_object_agg(t->>'name',t->>'id') from jsonb_array_elements(public.crm_settings(a)->'teams') t);
  perform pg_temp.change(a,jsonb_build_object('kind','team','name','Deep','parent',tree->>'North'));
  perform pg_temp.change(a,'{"kind":"team","name":"Empty"}');
  tree:=(select jsonb_object_agg(t->>'name',t->>'id') from jsonb_array_elements(public.crm_settings(a)->'teams') t);
  select id into strict other_team from private.teams where workspace_id=b;
  perform pg_temp.refused(a,jsonb_build_object('kind','team','id',tree->>'Sales','parent',tree->>'Deep'),'23514');
  perform pg_temp.refused(a,jsonb_build_object('kind','team','id',tree->>'Sales','parent',tree->>'Sales'),'23514');
  perform pg_temp.refused(a,jsonb_build_object('kind','team','name','Foreign','parent',other_team),'23503');
  perform pg_temp.refused(a,jsonb_build_object('kind','team','id',other_team,'parent',null),'P0002');
  perform pg_temp.refused(a,'{"kind":"team","name":"north"}','23505');
  perform pg_temp.refused(a,'{"kind":"team","name":"East, West"}','23514');
  perform pg_temp.refused(a,'{"kind":"team","name":" "}','23514');

  -- People join by team name. Someone without a CRM role can be in a team too.
  perform pg_temp.change(a,jsonb_build_object('kind','member','id',mgr,'code','sales_manager','teams',array['North']));
  perform pg_temp.change(a,jsonb_build_object('kind','member','id',leader,'code','team_leader','teams',array['North']));
  perform pg_temp.change(a,jsonb_build_object('kind','member','id',rep,'code','sales_agent','teams',array['Deep','South']));
  perform pg_temp.change(a,jsonb_build_object('kind','member','id',beside,'code','sales_manager','teams',array['South']));
  perform pg_temp.change(a,jsonb_build_object('kind','member','id',designer,'code',null,'teams',array['North']));
  perform pg_temp.change(a,jsonb_build_object('kind','member','id',watcher,'code','sales_agent','teams',array['South']));
  perform pg_temp.change(a,jsonb_build_object('kind','member','id',keeper,'code','crm_admin','teams','[]'::jsonb));
  perform pg_temp.refused(a,jsonb_build_object('kind','member','id',rep,'code','sales_agent','teams',array['Nowhere']),'23514');
  perform pg_temp.refused(a,jsonb_build_object('kind','member','id',leader,'code','team_leader','teams',array['North','South']),'23514');
  perform pg_temp.refused(a,jsonb_build_object('kind','member','id',mgr,'code','sales_manager','teams','[]'::jsonb),'23514');
  if not exists(select from jsonb_array_elements(public.crm_settings(a)->'members') m
    where m->>'id'=designer::text and m->'teams'='["North"]' and m->>'code' is null) then raise exception 'Team without a CRM role'; end if;
  if not exists(select from jsonb_array_elements(public.crm_change_log(a,0,100)->'rows') h
    where h->>'subject'=rep::text and h->'after_value'->'teams'='["Deep","South"]') then raise exception 'Team change not recorded'; end if;

  foreach place in array array['Sales','North','Deep','South','General'] loop
    lid:=gen_random_uuid();
    insert into public.crm_leads(workspace_id,id,team,owner_id,source,interest) values(a,lid,place,case when place='Deep' then rep end,'Web',place);
    insert into private.crm_people(workspace_id,id,name,phone) values(a,lid,place,'+12025550100');
    insert into private.crm_details(workspace_id,lead_id,customer_id) values(a,lid,lid);
    insert into private.crm_journeys(workspace_id,lead_id,person_id,pipeline,stage) values(a,lid,lid,'sales','new');
  end loop;

  -- A manager and a team leader see their team and every team below it, not the one above or beside.
  foreach lid in array array[mgr,leader] loop
    perform pg_temp.as_user(lid);
    v:=public.crm_context(a);
    if v->'teams' is distinct from '["North","Deep"]' then raise exception 'Own team first, then below %',v->'teams'; end if;
    set local role authenticated;
    if (select string_agg(team,',' order by team) from public.crm_leads where workspace_id=a) is distinct from 'Deep,North' then
      raise exception 'Team tree visibility'; end if;
    reset role;
    if public.crm_report(a,'{"by":"stage"}',false)->'teams' is distinct from '["Deep","North"]' then raise exception 'Report left the team'; end if;
  end loop;
  if v->'permissions' ? 'revenue' then raise exception 'Team leader sees revenue'; end if;
  perform pg_temp.as_user(mgr);
  if not public.crm_context(a)->'permissions' ? 'revenue' then raise exception 'Manager has no revenue'; end if;
  begin perform public.crm_settings(a); raise exception 'Manager opened access settings';
  exception when insufficient_privilege then null; end;
  begin perform public.crm_update(a,gen_random_uuid(),'{"kind":"team","name":"Mine"}'); raise exception 'Manager created a team';
  exception when insufficient_privilege then null; end;
  perform pg_temp.as_user(beside);
  set local role authenticated;
  if (select string_agg(team,',') from public.crm_leads where workspace_id=a) is distinct from 'South' then raise exception 'Team beside'; end if;
  reset role;

  -- Sales and Telesales see their own leads only. The shared queue and team visibility are gone.
  perform pg_temp.as_user(rep);
  set local role authenticated;
  select count(*) into seen from public.crm_leads where workspace_id=a;
  reset role;
  if seen<>1 then raise exception 'Sales sees % leads',seen; end if;
  if public.crm_context(a)->'permissions' ? 'claim' then raise exception 'Claim remains'; end if;
  if to_regprocedure('public.crm_queue(uuid)') is not null or to_regprocedure('public.crm_queue_action(uuid,uuid,text)') is not null
    then raise exception 'Queue functions remain'; end if;
  perform pg_temp.as_user(boss);
  perform pg_temp.refused(a,'{"kind":"visibility","mode":"team"}','23514');
  perform pg_temp.refused(a,'{"kind":"role","name":"Old","scope":"assigned","permissions":["claim"]}','23514');

  -- A team in use stays. An empty one can go. The default team always stays.
  perform pg_temp.refused(a,jsonb_build_object('kind','team','id',tree->>'North','remove',true),'23503');
  perform pg_temp.refused(a,jsonb_build_object('kind','team','id',tree->>'Sales','remove',true),'23503');
  perform pg_temp.refused(a,jsonb_build_object('kind','team','id',tree->>'General','remove',true),'23514');
  perform pg_temp.change(a,jsonb_build_object('kind','team','id',tree->>'Empty','remove',true));
  if exists(select from private.teams where workspace_id=a and name='Empty') then raise exception 'Empty team stayed'; end if;

  -- Nobody reads the tables directly.
  if has_table_privilege('authenticated','private.teams','select,insert,update,delete') or has_table_privilege('anon','private.teams','select')
    or has_table_privilege('authenticated','private.team_members','select,insert,update,delete') or has_table_privilege('anon','private.team_members','select')
    or not (select bool_and(relrowsecurity) from pg_class where oid in ('private.teams'::regclass,'private.team_members'::regclass))
    then raise exception 'Team tables are exposed'; end if;

  -- CRM sections. The portal role does not limit the CRM role unless someone sets a level.
  perform pg_temp.as_user(watcher);
  if not public.crm_context(a)->'permissions' ? 'edit' then raise exception 'Portal viewer lost CRM editing'; end if;
  insert into private.workspace_builtin_permissions(workspace_id,role_code,section_access,read_only,section_levels) values
    (a,'viewer','{}',true,'{}'),(a,'member','{}',false,'{"crm_leads":"view"}');
  if not public.crm_context(a)->'permissions' ? 'edit' then raise exception 'A read-only portal role limited the CRM'; end if;
  perform pg_temp.as_user(rep);
  v:=public.crm_context(a);
  if v->>'scope'<>'assigned' or v->'permissions' ?| array['create','edit','whatsapp','fields_edit'] or not v->'permissions' ? 'contacts'
    then raise exception 'View level %',v; end if;
  update private.workspace_builtin_permissions set section_levels='{}',section_access='{"crm_leads":false,"crm_reports":false}' where role_code='member';
  v:=public.crm_context(a);
  if v->>'scope'<>'none' or v->'permissions'<>'[]' then raise exception 'Leads section off %',v; end if;
  perform pg_temp.as_user(mgr);
  if public.crm_context(a)->'permissions' ? 'reports' then raise exception 'Reports section off'; end if;
  -- Reports of a role that sees leads cover only those leads. With Leads closed there is no report, never the whole workspace.
  update private.workspace_builtin_permissions set section_access='{"crm_leads":false}' where role_code='member';
  begin perform public.crm_report(a,'{"by":"team"}',false); raise exception 'Closing Leads opened the whole workspace report';
  exception when insufficient_privilege then null; end;
  begin perform public.crm_reports(a); raise exception 'Closing Leads opened the whole workspace totals';
  exception when insufficient_privilege then null; end;
  update private.workspace_builtin_permissions set section_access='{"crm_settings":false}' where role_code='member';
  perform pg_temp.as_user(keeper);
  if public.crm_context(a)->'permissions'<>'[]' then raise exception 'Settings section off'; end if;
  begin perform public.crm_settings(a); raise exception 'Settings opened without the section';
  exception when insufficient_privilege then null; end;
  update private.workspace_builtin_permissions set section_access='{}',section_levels='{"crm_settings":"editor"}' where role_code='member';
  if not public.crm_context(a)->'permissions' ? 'settings' or public.crm_context(a)->'permissions' ? 'roles' then raise exception 'Settings editor'; end if;
  delete from private.workspace_builtin_permissions where workspace_id=a;

  -- The same for one person, and for a custom portal role.
  insert into private.workspace_feature_overrides(workspace_id,user_id,settings,updated_by) values(a,rep,'{"crm_leads":false}',boss);
  perform pg_temp.as_user(rep);
  if public.crm_context(a)->>'scope'<>'none' then raise exception 'Personal block'; end if;
  perform pg_temp.as_user(boss);
  if (select string_agg(m->>'id',',') from jsonb_array_elements(public.crm_settings(a)->'members') m where (m->>'closed')::boolean) is distinct from rep::text
    then raise exception 'The access page does not say who is blocked %',public.crm_settings(a)->'members'; end if;
  perform pg_temp.as_user(rep);
  delete from private.workspace_feature_overrides where workspace_id=a;
  insert into private.workspace_member_section_levels(workspace_id,user_id,levels) values(a,rep,'{"crm_leads":"view"}');
  if public.crm_context(a)->'permissions' ? 'edit' then raise exception 'Personal level'; end if;
  delete from private.workspace_member_section_levels where workspace_id=a;
  insert into private.workspace_custom_roles(workspace_id,name,access_level,features) values(a,'Designer','full','{tasks}') returning id into gid;
  perform pg_temp.as_user(boss);
  perform public.assign_workspace_custom_role(a,rep,gid,null);
  perform pg_temp.as_user(rep);
  if public.crm_context(a)->>'scope'<>'none' then raise exception 'Custom portal role without CRM'; end if;
  perform pg_temp.as_user(boss);
  perform public.update_staff_access(a,rep,'member',null);
  perform pg_temp.as_user(rep);
  if not public.crm_context(a)->'permissions' ? 'edit' then raise exception 'CRM did not come back'; end if;

  -- A permission group can close a CRM section for the people in it.
  insert into private.permission_groups(workspace_id,name,purpose,created_by) values(a,'No CRM','Fixture',boss) returning id into gid;
  insert into private.permission_group_permissions(workspace_id,group_id,feature,access_level,blocked_functions) values(a,gid,'crm_leads','deny','{}');
  insert into private.workspace_member_permission_groups(workspace_id,user_id,group_id,assigned_by) values(a,watcher,gid,boss);
  perform pg_temp.as_user(watcher);
  if public.crm_context(a)->>'scope'<>'none' then raise exception 'Group did not close leads'; end if;
  update private.permission_group_permissions set access_level='full' where group_id=gid;
  if not public.crm_context(a)->'permissions' ? 'edit' then raise exception 'Group level was cut by the portal role'; end if;

  -- An admin with a limited section loses the administrator shortcuts, including restore and delete.
  insert into private.workspace_builtin_permissions(workspace_id,role_code,section_access,read_only,section_levels)
    values(a,'admin','{}',false,'{"crm_leads":"view"}');
  perform pg_temp.as_user(admin_id);
  v:=public.crm_context(a);
  if v ? 'administrator' or v->'permissions' ?| array['edit','delete','export'] or private.crm_can_recycle(v,admin_id,null,'North')
    then raise exception 'Limited admin %',v; end if;
  delete from private.workspace_builtin_permissions where workspace_id=a;

  -- A super admin who is not a member can still take leads for a team. Leaving ends every team membership.
  perform pg_temp.as_user(root);
  perform pg_temp.change(a,jsonb_build_object('kind','member','id',root,'code','sales_agent','teams',array['South']));
  if public.crm_context(a)->'teams' is distinct from '["South"]' then raise exception 'Super admin team'; end if;
  perform set_config('request.jwt.claim.sub','',true);
  delete from private.platform_administrators where user_id=root;
  delete from public.workspace_members where workspace_id=a and user_id in (rep,designer);
  if exists(select from private.team_members where user_id in (root,rep,designer)) then raise exception 'Team membership survived leaving'; end if;
  update public.workspace_members set role='member' where workspace_id=a and user_id=admin_id;
  if private.crm_for_member(a,admin_id) is not null then raise exception 'Former admin kept CRM access'; end if;
  delete from public.workspaces where id=a;
  if exists(select from private.teams where workspace_id=a) then raise exception 'Teams outlived the workspace'; end if;
end $$;
rollback;
