-- A second Owner and handing over, a CRM role that does not come back, who sets whose target, moved people, and no more "Create user".
begin;
create temp table people(name text primary key,id uuid default gen_random_uuid(),role text,crm text,teams text[] default '{}');
insert into people(name,role,crm,teams) values('super',null,null,'{}'),('owner','owner',null,'{}'),('admin','admin',null,'{}'),('md','md',null,'{}'),
  ('manager','member','sales_manager','{East}'),('other manager','member','sales_manager','{East}'),('leader','member','team_leader','{East}'),('other leader','member','team_leader','{East}'),
  ('agent','member','sales_agent','{East}'),('west agent','member','sales_agent','{West}'),('plain','member',null,'{}'),('waiting','member',null,'{}'),('unconfirmed','member',null,'{}'),
  ('rising','member','sales_manager','{West}'),('platform rising','member','sales_agent','{West}'),('wide','member','wide','{}'),('other wide','member','wide','{}'),('mover','member',null,'{}');
grant select on people to authenticated;
create function pg_temp.id(n text) returns uuid language sql as $$ select id from people where name=n $$;
create function pg_temp.is(got text,want text,label text) returns void language plpgsql as $$ begin
  if got is distinct from want then raise exception '%: got %, expected %',label,coalesce(got,'nothing'),coalesce(want,'nothing'); end if; end $$;
create function pg_temp.w() returns uuid language sql as $$ select 'b3200000-0000-4000-8000-000000000001'::uuid $$;
create function pg_temp.w2() returns uuid language sql as $$ select 'b3200000-0000-4000-8000-000000000002'::uuid $$;
create function pg_temp.ask(who text,call text) returns jsonb language plpgsql as $$
declare answer jsonb; begin
  perform set_config('request.jwt.claim.sub',pg_temp.id(who)::text,true); delete from private.api_rate_buckets; perform set_config('role','authenticated',true);
  begin execute 'select to_jsonb(('||call||'))' into answer; exception when others then answer:=jsonb_build_object('refused',sqlstate); end;
  perform set_config('role','none',true); return coalesce(answer,'null');
end $$;
create function pg_temp.make(who text,person text,new_role text,dept text default null) returns text language sql as $$
  select coalesce(pg_temp.ask(who,format('public.update_staff_access(%L,%L,%L,%L)',pg_temp.w(),pg_temp.id(person),new_role,dept))->>'refused','saved') $$;
create function pg_temp.role(person text) returns text language sql as $$ select role||':'||access_level from public.workspace_members where workspace_id=pg_temp.w() and user_id=pg_temp.id(person) $$;
create function pg_temp.org(person text) returns text language sql as $$ select role from public.organization_members where organization_id='b3100000-0000-4000-8000-000000000001' and user_id=pg_temp.id(person) $$;

insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data) select id,replace(name,' ','.')||'@owners.test',case when name<>'unconfirmed' then now() end,jsonb_build_object('display_name',initcap(name)) from people;
update private.account_approvals set approved_at=now() where user_id in (select id from people where name<>'waiting');
update private.account_approvals set approved_at=null where user_id=pg_temp.id('waiting');
insert into private.platform_administrators(user_id) values(pg_temp.id('super'));
insert into public.organizations(id,name) values('b3100000-0000-4000-8000-000000000001','Owners');
insert into public.workspaces(id,organization_id,name) values(pg_temp.w(),'b3100000-0000-4000-8000-000000000001','Owners'),(pg_temp.w2(),'b3100000-0000-4000-8000-000000000001','Second');
insert into public.organization_members(organization_id,user_id,role) select 'b3100000-0000-4000-8000-000000000001',id,case role when 'owner' then 'owner' else 'member' end from people where role is not null;
insert into public.workspace_departments(workspace_id,code,name) values(pg_temp.w(),'DG','Digital') on conflict do nothing;
insert into public.workspace_members(workspace_id,user_id,role,display_name) select pg_temp.w(),id,role,initcap(name) from people where role is not null;
insert into private.crm_roles(workspace_id,name,scope,permissions) values(pg_temp.w(),'Wide','workspace','{contacts,history,assign,reports,revenue}');
insert into tests.crm_access(workspace_id,user_id,role_code,teams) select pg_temp.w(),id,crm,teams from people where crm is not null and crm<>'wide';
insert into public.crm_workspace_access(workspace_id,user_id,role_code,custom_role_id) select pg_temp.w(),p.id,'custom',r.id from private.crm_roles r,people p where r.workspace_id=pg_temp.w() and r.name='Wide' and p.crm='wide';

-- An Owner creates workspaces and deletes the own account, as an Admin does. The own demo gives nobody that right.
do $$ begin
  perform pg_temp.is((select string_agg(who||' '||pg_temp.ask(who,'public.can_administer_accounts()')::text,',' order by n)
    from unnest(array['super','owner','admin','md','manager']) with ordinality x(who,n)),'super true,owner true,admin true,md true,manager false','who administers accounts');
  begin
    perform pg_temp.is(pg_temp.ask('admin','public.create_demo_workspace()')->>'refused',null,'a demo of the Admin');
    perform pg_temp.is(pg_temp.make('owner','admin','member'),'saved','a Member afterwards');
    perform pg_temp.is(pg_temp.ask('admin','public.can_administer_accounts()')::text,'false','the Owner of nothing but a demo');
    perform pg_temp.is(pg_temp.ask('owner','public.delete_my_account(''owner@owners.test'')')->>'refused','PT409','the only Owner stays');
    perform pg_temp.is(pg_temp.make('owner','md','owner'),'saved','a second Owner');
    perform pg_temp.is(pg_temp.ask('owner','public.delete_my_account(''owner@owners.test'')')->>'refused',null,'an Owner deletes the own account');
    perform pg_temp.is((select count(*)::text from auth.users where id=pg_temp.id('owner')),'0','the account of that Owner');
    perform pg_temp.is(pg_temp.ask('md','public.create_workspace(''Made by an Owner'')')->>'refused',null,'an Owner creates a workspace');
    raise sqlstate 'PT499';
  exception when sqlstate 'PT499' then null; end;
end $$;

-- 2. Who sets whose target. Every try is undone.
create function pg_temp.aim(who text,subject text) returns text language sql as $$ select coalesce(pg_temp.ask(who,format('public.crm_targets(%L,%L)',pg_temp.w(),
  jsonb_build_object('kind','save','period','month','measure','calls','amount',5)||case when subject in ('East','West') then jsonb_build_object('team',subject) else jsonb_build_object('owner',pg_temp.id(subject)) end))->>'refused','saved') $$;
do $$ declare r record; who text; got text; want text; mine uuid; begin
  for r in select * from (values('manager','owner,admin,wide'),('leader','owner,admin,manager,other manager,wide'),('agent','owner,admin,manager,other manager,leader,other leader,wide'),
    ('west agent','owner,admin,wide'),('admin','owner,admin'),('wide','owner,admin'),('East','owner,admin,manager,other manager,wide'),('West','owner,admin,wide')) x(subject,want) loop
    r.want:=replace(r.want,'wide','wide,other wide');
    foreach want in array array['save','delete'] loop
      got:='';
      foreach who in array array['owner','admin','manager','other manager','leader','other leader','agent','wide','other wide'] loop
        begin
          if want='save' then if pg_temp.aim(who,r.subject)='saved' then got:=concat_ws(',',nullif(got,''),who); end if;
          else
            perform pg_temp.is(pg_temp.aim('owner',r.subject),'saved','the target of '||r.subject);
            select id into strict mine from private.crm_targets where workspace_id=pg_temp.w() and coalesce(team,'')=case when r.subject in ('East','West') then r.subject else '' end
              and owner is not distinct from case when r.subject not in ('East','West') then pg_temp.id(r.subject) end;
            if pg_temp.ask(who,format('public.crm_targets(%L,%L)',pg_temp.w(),jsonb_build_object('kind','delete','id',mine)))->>'refused' is null then got:=concat_ws(',',nullif(got,''),who); end if;
          end if;
          raise sqlstate 'PT499';
        exception when sqlstate 'PT499' then null; end;
      end loop;
      perform pg_temp.is(got,r.want,'who may '||want||' the target of '||r.subject);
    end loop;
  end loop;
end $$;
-- The page offers exactly these people and teams, still names every row, and marks the ones the viewer may delete.
do $$ declare r record; data jsonb; begin
  perform pg_temp.is(string_agg(pg_temp.aim('owner',s),','),'saved,saved,saved','the targets') from unnest(array['manager','agent','East']) s;
  for r in select * from (values('owner','true','true',null,'Agent true,East true,Manager true'),('manager','true','false','Agent,Leader,Other Leader / East','Agent true,East true,Manager false'),
    ('leader','true','false','Agent / ','Agent true,East false,Manager false'),('agent','false','false',' / ','Agent false,East false'),
    ('wide','true','false',null,'Agent true,East true,Manager true')) x(who,manages,own,offered,listed) loop
    data:=pg_temp.ask(r.who,format('public.crm_targets(%L,''{"kind":"data"}'')',pg_temp.w()));
    perform pg_temp.is(data->>'canManage',r.manages,r.who||' sets targets');
    perform pg_temp.is(data->>'own',r.own,r.who||' sets the own target');
    if r.offered is not null then perform pg_temp.is((select coalesce(string_agg(p->>'name',',' order by p->>'name'),'') from jsonb_array_elements(data->'people') p)||' / '||(select coalesce(string_agg(g,',' order by g),'') from jsonb_array_elements_text(data->'groups') g),
      r.offered,'offered to the '||r.who); end if;
    perform pg_temp.is((select string_agg((x->>'name')||' '||(x->>'manage'),',' order by x->>'name') from jsonb_array_elements(data->'rows') x),r.listed,'the rows of the '||r.who);
  end loop;
end $$;

-- An administrator with a working role in the CRM keeps it from Admin to Owner and back, and loses it below that.
do $$ declare r record; begin
  perform pg_temp.is(pg_temp.ask('owner',format('public.crm_update(%L,%L,%L)',pg_temp.w(),(select revision from private.crm_config where workspace_id=pg_temp.w()),jsonb_build_object('kind','member','id',pg_temp.id('admin'),'code','sales_agent','teams',array['East'])))->>'refused',null,'a working role for the Admin');
  for r in select * from (values('owner','1'),('admin','1'),('member','0')) x(new_role,want) loop
    perform pg_temp.is(pg_temp.make('owner','admin',r.new_role),'saved','the Admin becomes '||r.new_role);
    perform pg_temp.is((select count(*) from private.crm_admin_duties where user_id=pg_temp.id('admin'))::text,r.want,'the working role as '||r.new_role);
  end loop;
  perform pg_temp.is(pg_temp.make('owner','admin','admin'),'saved','an Admin again');
  -- An Owner who only loses the Super Admin right stays an administrator here.
  insert into private.platform_administrators(user_id) values(pg_temp.id('owner'));
  insert into private.crm_admin_duties(workspace_id,user_id,role_code) values(pg_temp.w(),pg_temp.id('owner'),'sales_agent');
  delete from private.platform_administrators where user_id=pg_temp.id('owner');
  perform pg_temp.is((select count(*) from private.crm_admin_duties where user_id=pg_temp.id('owner'))::text,'1','the working role of an Owner who was a Super Admin');
end $$;

-- 1. A CRM role ends when its person becomes an administrator, on both ways, and does not come back.
do $$ declare lead uuid; r record; begin
  for r in select * from (values('rising'),('platform rising')) x(person) loop
    lead:=(pg_temp.ask('owner',format('public.crm_command(%L,gen_random_uuid(),%L)',pg_temp.w(),jsonb_build_object('kind','create','name','Lead of '||r.person,'phone','+2010000000'||length(r.person),'interest','Villa','owner',pg_temp.id(r.person),'team','West','source','Meta')))->>'id')::uuid;
    if r.person='rising' then perform pg_temp.is(pg_temp.make('owner',r.person,'admin'),'saved','promotion');
    else perform pg_temp.is(pg_temp.make('super',r.person,'super_admin'),'saved','promotion to Super Admin'); end if;
    perform pg_temp.is((select count(*) from public.crm_workspace_access where user_id=pg_temp.id(r.person))::text,'0','the old CRM role of '||r.person);
    perform pg_temp.is((select owner_id from public.crm_lead_records where id=lead)::text,pg_temp.id(r.person)::text,'an administrator keeps the lead');
    if r.person='rising' then perform pg_temp.is(pg_temp.make('owner',r.person,'member'),'saved','demotion');
    else perform pg_temp.is(pg_temp.ask('super',format('public.revoke_platform_administrator(%L,%L)',pg_temp.id(r.person),'platform.rising@owners.test'))->>'refused',null,'revoked'); end if;
    perform pg_temp.is(private.crm_for_member(pg_temp.w(),pg_temp.id(r.person))::text,null,'CRM access after the demotion of '||r.person);
    perform pg_temp.is((select count(*) from private.crm_assignment_reviews where lead_id=lead)::text,'1','the lead waits for a new owner');
  end loop;
  perform pg_temp.is((select count(*) from public.crm_workspace_access where workspace_id=pg_temp.w() and user_id=pg_temp.id('agent'))::text,'1','everybody else keeps the role');
  perform pg_temp.is(pg_temp.make('owner','agent','lead','DG'),'saved','another role below Admin');
  perform pg_temp.is((select count(*) from public.crm_workspace_access where user_id=pg_temp.id('agent'))::text,'1','which keeps the CRM role');
end $$;

-- 3. Only an Owner or Super Admin makes an Owner, of somebody who can sign in.
do $$ declare who text; got text:=''; begin
  foreach who in array array['super','owner','admin','md','manager'] loop
    begin
      if pg_temp.make(who,'plain','owner')='saved' then got:=concat_ws(',',nullif(got,''),who); end if;
      raise sqlstate 'PT499';
    exception when sqlstate 'PT499' then null; end;
  end loop;
  perform pg_temp.is(got,'super,owner','who makes an Owner');
  perform pg_temp.is(pg_temp.make('owner','plain','owner','DG'),'23514','an Owner has no department');
  perform pg_temp.is(pg_temp.make('owner','waiting','owner'),'PT403','an account that waits for approval');
  perform pg_temp.is(pg_temp.make('owner','unconfirmed','owner'),'PT403','an email that is not confirmed');
  perform pg_temp.is(pg_temp.make('super','owner','admin'),'PT412','the only Owner stays');
  perform pg_temp.is(pg_temp.make('owner','owner','admin'),'42501','nobody changes the own role');
end $$;
insert into private.workspace_creators(workspace_id,user_id) values(pg_temp.w(),pg_temp.id('owner'));
insert into private.workspace_staff_settings(workspace_id,user_id,reports_to) values(pg_temp.w(),pg_temp.id('plain'),pg_temp.id('admin')) on conflict(workspace_id,user_id) do update set reports_to=excluded.reports_to;
update public.workspace_members set access_level='view' where user_id=pg_temp.id('plain');
insert into private.workspace_member_section_levels(workspace_id,user_id,levels) values(pg_temp.w(),pg_temp.id('plain'),'{"staff":"view"}');
do $$ begin
  perform pg_temp.is(pg_temp.make('owner','plain','owner'),'saved','a second Owner');
  perform pg_temp.is(pg_temp.role('plain')||' '||pg_temp.org('plain'),'owner:full owner','the workspace and the organization');
  perform pg_temp.is((select reports_to from private.workspace_staff_settings where user_id=pg_temp.id('plain'))::text,null,'an Owner does not report to an Admin');
  -- A block for one person does not stop an Owner.
  perform pg_temp.is(pg_temp.ask('plain',format('private.can_manage_workspace_feature(%L,''staff'')',pg_temp.w()))::text,'true','the new Owner manages the staff');
  perform pg_temp.is(pg_temp.make('admin','plain','member'),'42501','an Admin does not change an Owner');
  -- Handing over: the new Owner changes the role of the first one, who stays in the workspace.
  perform pg_temp.is(pg_temp.make('plain','owner','admin'),'saved','the first Owner becomes an Admin');
  perform pg_temp.is(pg_temp.role('owner')||' '||pg_temp.org('owner'),'admin:full member','and owns nothing any more');
  perform pg_temp.is(pg_temp.ask('owner',format('private.can_delete_workspace(%L)',pg_temp.w()))::text,'false','nor deletes the workspace they created');
  perform pg_temp.is(pg_temp.make('owner','plain','admin'),'42501','the first Owner has no say any more');
  perform pg_temp.is(pg_temp.make('plain','owner','owner'),'saved','back again');
  -- An Owner who cannot sign in does not count as the one who stays.
  update private.account_approvals set approved_at=null where user_id=pg_temp.id('plain');
  perform pg_temp.is(pg_temp.make('super','owner','member'),'PT412','the other Owner is not approved');
  update private.account_approvals set approved_at=now() where user_id=pg_temp.id('plain');
  -- Somebody who owns another workspace of the organization keeps that.
  insert into public.workspace_members(workspace_id,user_id,role) values(pg_temp.w2(),pg_temp.id('plain'),'owner');
  perform pg_temp.is(pg_temp.make('owner','plain','manager','DG'),'saved','the second Owner becomes a manager');
  perform pg_temp.is(pg_temp.role('plain')||' '||pg_temp.org('plain'),'manager:full owner','still an Owner elsewhere');
  delete from public.workspace_members where workspace_id=pg_temp.w2();
  -- Somebody who owned the workspace, was removed and comes back as a Member owns nothing either.
  perform pg_temp.is(pg_temp.make('owner','plain','owner'),'saved','an Owner once more');
  insert into private.workspace_creators(workspace_id,user_id) values(pg_temp.w(),pg_temp.id('plain'));
  perform pg_temp.is(pg_temp.ask('owner',format('public.remove_workspace_staff(%L,%L)',pg_temp.w(),pg_temp.id('plain')))->>'refused',null,'an Owner removes the other one');
  perform pg_temp.is(pg_temp.org('plain'),null,'the organization after a removal');
  insert into public.workspace_members(workspace_id,user_id,role) values(pg_temp.w(),pg_temp.id('plain'),'admin');
  perform pg_temp.is(pg_temp.ask('plain',format('private.can_delete_workspace(%L)',pg_temp.w()))::text,'false','the creator who comes back as an Admin');
  perform pg_temp.is(pg_temp.make('owner','plain','member'),'saved','a Member');
  -- The former Owner can be deleted like anybody else.
  insert into private.workspace_staff_settings(workspace_id,user_id,reports_to) values(pg_temp.w(),pg_temp.id('plain'),pg_temp.id('owner'));
  perform pg_temp.is(pg_temp.make('owner','plain','owner'),'saved','once more');
  perform pg_temp.is((select reports_to from private.workspace_staff_settings where user_id=pg_temp.id('plain'))::text,pg_temp.id('owner')::text,'an Owner may report to another Owner');
  perform pg_temp.is(pg_temp.make('owner','plain','member'),'saved','and back');
  perform pg_temp.is(pg_temp.ask('owner',format('public.delete_staff_account(%L,%L,''plain@owners.test'')',pg_temp.w(),pg_temp.id('plain')))->>'refused',null,'the account of a former Owner');
end $$;

-- A Managing director reports to a Super Admin, whatever that person is in this workspace.
do $$ declare code text; begin
  perform pg_temp.is(pg_temp.ask('owner',format('public.set_staff_supervisor(%L,%L,%L,null)',pg_temp.w(),pg_temp.id('md'),pg_temp.id('other leader')))->>'refused','23514','a Member as the manager');
  insert into private.platform_administrators(user_id) values(pg_temp.id('other leader'));
  perform pg_temp.is(pg_temp.ask('owner',format('public.set_staff_supervisor(%L,%L,%L,null)',pg_temp.w(),pg_temp.id('md'),pg_temp.id('other leader')))->>'refused',null,'a Super Admin as the manager');
  code:=pg_temp.ask('owner',format('public.issue_staff_invitation(%L,''next.md@owners.test'',''md'',null,''Next'','''',%L,false)',pg_temp.w(),pg_temp.id('other leader')))#>>'{}';
  insert into auth.users(id,email,email_confirmed_at,encrypted_password) values('b3300000-0000-4000-8000-000000000001','next.md@owners.test',now(),'x');
  insert into people(name,id) values('next md','b3300000-0000-4000-8000-000000000001');
  perform pg_temp.is(pg_temp.ask('next md',format('public.redeem_workspace_invite(%L)',code))->>'refused',null,'the invitation is accepted');
  perform pg_temp.is((select reports_to from private.workspace_staff_settings where user_id=pg_temp.id('next md'))::text,pg_temp.id('other leader')::text,'and the new one reports to them');
  delete from private.platform_administrators where user_id=pg_temp.id('other leader');
end $$;

-- A Super Admin who removes the only Owner names the next one, who then has no department and no manager below them.
do $$ begin
  perform pg_temp.is(pg_temp.make('owner','leader','head','DG'),'saved','a department head');
  insert into private.workspace_staff_settings(workspace_id,user_id,reports_to) values(pg_temp.w(),pg_temp.id('leader'),pg_temp.id('md'));
  -- Deleting the own account does not leave an Owner who cannot sign in either.
  insert into public.workspace_members(workspace_id,user_id,role) values(pg_temp.w2(),pg_temp.id('waiting'),'owner'),(pg_temp.w2(),pg_temp.id('unconfirmed'),'owner');
  perform set_config('request.jwt.claim.sub',pg_temp.id('unconfirmed')::text,true);
  begin
    perform public.delete_own_account(pg_temp.id('unconfirmed'),'unconfirmed@owners.test'); raise exception 'Only an unapproved Owner stayed';
  exception when sqlstate 'PT409' then null; end;
  delete from public.workspace_members where workspace_id=pg_temp.w2();
  begin
    perform pg_temp.is(pg_temp.ask('super',format('public.remove_workspace_access(%L,%L,%L)',pg_temp.w(),pg_temp.id('owner'),pg_temp.id('leader')))->>'refused',null,'the next Owner');
    perform pg_temp.is((select role||coalesce(department_code,' without a department')||coalesce((select ' '||reports_to from private.workspace_staff_settings s where s.user_id=m.user_id and s.workspace_id=m.workspace_id),' and manager') from public.workspace_members m where workspace_id=pg_temp.w() and user_id=pg_temp.id('leader')),
      'owner without a department and manager','the successor');
    raise sqlstate 'PT499';
  exception when sqlstate 'PT499' then null; end;
end $$;

-- 5. Somebody who moves works like any other Member, and an old View level does not outlive a new role.
insert into public.workspace_members(workspace_id,user_id,role) values(pg_temp.w2(),pg_temp.id('owner'),'owner');
do $$ begin
  perform pg_temp.is(pg_temp.ask('owner',format('public.move_workspace_member(%L,%L,%L)',pg_temp.w(),pg_temp.id('mover'),pg_temp.w2()))->>'refused',null,'the move');
  perform pg_temp.is((select role||':'||access_level from public.workspace_members where workspace_id=pg_temp.w2() and user_id=pg_temp.id('mover')),'member:full','the level after the move');
  perform set_config('request.jwt.claim.sub',pg_temp.id('mover')::text,true); set local role authenticated;
  insert into public.tasks(workspace_id,title,created_by,assignee) values(pg_temp.w2(),'first task',pg_temp.id('mover'),pg_temp.id('mover'));
  reset role;
  update public.workspace_members set access_level='view' where workspace_id=pg_temp.w() and user_id=pg_temp.id('west agent');
  perform pg_temp.is(pg_temp.make('owner','west agent','viewer')||' '||pg_temp.role('west agent'),'saved viewer:view','a Viewer');
  perform pg_temp.is(pg_temp.make('owner','west agent','manager')||' '||pg_temp.role('west agent'),'saved manager:full','a manager again');
end $$;

-- 4. Nobody creates an account with a password for somebody else.
select pg_temp.is((select string_agg(proname,',') from pg_proc where proname ~ '(platform|workspace)_user_creation|set_workspace_access_level'),null,'functions of "Create user"');
rollback;
