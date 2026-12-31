-- Who approves whose hours and is told, former members in the reports, "Reports to" without a department, the Viewer, and a new role.
begin;
create temp table people(name text primary key,id uuid default gen_random_uuid(),role text,dept text);
insert into people(name,role,dept) values('super',null,null),('owner','owner',null),('admin','admin',null),('admin two','admin',null),('md','md',null),('head','head','DG'),
  ('manager','manager','DG'),('lead','lead','DG'),('member','member','DG'),('free manager','manager',null),('free member','member',null),('free helper','member',null),
  ('artist','member','CR'),('promoted','member','DG'),('far lead','lead','DG'),('far helper','member','DG'),('risen helper','member','DG'),('viewer','viewer','DG'),('free viewer','viewer',null),('leaver','member','DG'),('mover','member','DG'),('new md','head','DG');
grant select on people to authenticated;
create function pg_temp.id(n text) returns uuid language sql as $$ select id from people where name=n $$;
create function pg_temp.is(got text,want text,label text) returns void language plpgsql as $$ begin
  if got is distinct from want then raise exception '%: got %, expected %',label,coalesce(got,'nothing'),coalesce(want,'nothing'); end if; end $$;
create function pg_temp.w() returns uuid language sql as $$ select 'af200000-0000-4000-8000-000000000001'::uuid $$;
create function pg_temp.ask(who text,call text) returns jsonb language plpgsql as $$
declare answer jsonb; begin
  perform set_config('request.jwt.claim.sub',pg_temp.id(who)::text,true); delete from private.api_rate_buckets; perform set_config('role','authenticated',true);
  begin execute 'select to_jsonb(('||call||'))' into answer; exception when others then answer:=jsonb_build_object('refused',sqlstate); end;
  perform set_config('role','none',true); return coalesce(answer,'null');
end $$;
insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data) select id,replace(name,' ','.')||'@team.test',now(),jsonb_build_object('display_name',initcap(name)) from people;
update private.account_approvals set approved_at=now() where user_id in (select id from people);
insert into private.platform_administrators(user_id) values(pg_temp.id('super'));
insert into public.organizations(id,name) values('af100000-0000-4000-8000-000000000001','Team rules');
insert into public.workspaces(id,organization_id,name) values(pg_temp.w(),'af100000-0000-4000-8000-000000000001','Team rules');
insert into public.workspace_departments(workspace_id,code,name) values(pg_temp.w(),'DG','Digital'),(pg_temp.w(),'CR','Creative') on conflict do nothing;
insert into public.workspace_members(workspace_id,user_id,role,department_code,display_name) select pg_temp.w(),id,role,dept,initcap(name) from people where role is not null;
-- Later the mover leaves the lead's department, the far lead leaves it between the manager and the far helper, and the promoted one outranks the lead.
insert into private.workspace_staff_settings(workspace_id,user_id,reports_to) select pg_temp.w(),pg_temp.id(a),pg_temp.id(b)
  from (values('member','lead'),('mover','lead'),('free member','free manager'),('free helper','free manager'),('admin two','owner'),('promoted','lead'),('far lead','manager'),('far helper','far lead'),('risen helper','manager')) x(a,b)
  on conflict(workspace_id,user_id) do update set reports_to=excluded.reports_to;
-- Such lines end by themselves now, but `line_reports` must not depend on that.
alter table public.workspace_members disable trigger end_broken_reporting_lines;
update public.workspace_members set department_code='CR' where user_id in (pg_temp.id('mover'),pg_temp.id('far lead'));
update public.workspace_members set department_code=null where user_id=pg_temp.id('far helper');
update public.workspace_members set role='manager' where user_id=pg_temp.id('promoted');
alter table public.workspace_members enable trigger end_broken_reporting_lines;
update private.workspace_staff_settings set reports_to=pg_temp.id('promoted') where user_id=pg_temp.id('risen helper');
insert into public.time_entries(workspace_id,user_id,started_at,ended_at,state,elapsed_seconds,note)
  select pg_temp.w(),id,greatest(now()-interval '2 hours',midnight),greatest(now()-interval '1 hour',midnight),'stopped',3600,name
  from people,(select date_trunc('day',now() at time zone 'Africa/Cairo') at time zone 'Africa/Cairo') today(midnight) where role in ('owner','admin','md','head','manager','lead','member') and name not in ('md','new md');

-- "Reports to" ends when a new role or department makes it impossible. Every try is undone.
create function pg_temp.boss(person text) returns text language sql as $$ select coalesce((select p.name from private.workspace_staff_settings s join people p on p.id=s.reports_to where s.workspace_id=pg_temp.w() and s.user_id=pg_temp.id(person)),'nobody') $$;
do $$ declare r record; begin
  for r in select * from (values
    ('md','public.set_member_department(%1$L,%2$L,''CR'')','member','member','lead','nobody','the person moves'),
    ('owner','public.set_member_department(%1$L,%2$L,null)','member','member','lead','lead','the person has no department any more'),
    ('owner','public.update_staff_access(%1$L,%2$L,''lead'',''CR'')','lead','member','lead','nobody','the manager moves'),
    ('owner','public.update_staff_access(%1$L,%2$L,''member'',''DG'')','lead','member','lead','nobody','the manager becomes a Member'),
    ('owner','public.update_staff_access(%1$L,%2$L,''manager'',''DG'')','member','member','lead','nobody','the person outranks the manager'),
    ('owner','public.update_staff_access(%1$L,%2$L,''lead'',''DG'')','member','member','manager','manager','a promotion below the manager'),
    ('owner','public.update_staff_access(%1$L,%2$L,''member'',''CR'')','member','member','head','nobody','the person leaves the department of the head'),
    ('owner','public.update_staff_access(%1$L,%2$L,''lead'',''CR'')','artist','artist','head','head','a head of another department, chosen on purpose'),
    ('admin','public.edit_platform_user(%1$L,%2$L,''Lead'','''',''lead'',''CR'')','lead','member','lead','nobody','a move on the platform page'),
    ('super','public.update_staff_access(%1$L,%2$L,''super_admin'',null)','member','member','lead','nobody','the person becomes a Super Admin'),
    ('super','public.update_staff_access(%1$L,%2$L,''super_admin'',null)','lead','member','lead','lead','the manager becomes a Super Admin')) x(who,call,changed,person,boss,want,label) loop
    begin
      perform set_config('request.jwt.claim.sub',pg_temp.id('owner')::text,true);
      insert into private.workspace_staff_settings(workspace_id,user_id,reports_to) values(pg_temp.w(),pg_temp.id(r.person),pg_temp.id(r.boss)) on conflict(workspace_id,user_id) do update set reports_to=excluded.reports_to;
      perform pg_temp.is(pg_temp.ask(r.who,format(r.call,pg_temp.w(),pg_temp.id(r.changed)))->>'refused',null,r.label);
      perform pg_temp.is(pg_temp.boss(r.person),r.want,'"Reports to" after '||r.label);
      perform pg_temp.is(pg_temp.ask('owner',format('public.save_owner_staff_details(%L,%L,''Somebody'','''',%L,null)',pg_temp.w(),pg_temp.id(r.person),(select reports_to from private.workspace_staff_settings where workspace_id=pg_temp.w() and user_id=pg_temp.id(r.person))))->>'refused',null,'the details can be saved after '||r.label);
      raise sqlstate 'PT499';
    exception when sqlstate 'PT499' then null; end;
  end loop;
end $$;
do $$ declare role_id uuid; code text; how text; begin
  begin
    -- The end of the Super Admin right is looked at too, although the role changes while the person still has it.
    insert into private.platform_administrators(user_id) values(pg_temp.id('free helper'));
    update private.workspace_staff_settings set reports_to=pg_temp.id('free helper') where user_id=pg_temp.id('member');
    perform pg_temp.is(pg_temp.ask('super',format('public.revoke_platform_administrator(%L,''free.helper@team.test'')',pg_temp.id('free helper')))->>'refused',null,'the manager is a Super Admin no more');
    perform pg_temp.is(pg_temp.boss('member'),'nobody','"Reports to" after that');
    raise sqlstate 'PT499';
  exception when sqlstate 'PT499' then null; end;
  begin
    -- Whoever may move somebody needs no other right for the end of the line: an Admin who may not edit staff details, a Managing director who only reads Staff.
    insert into private.workspace_member_section_levels(workspace_id,user_id,levels,blocked_functions) values(pg_temp.w(),pg_temp.id('admin'),'{}','{workspace_staff_settings.update}'),(pg_temp.w(),pg_temp.id('md'),'{"staff":"view"}','{}');
    perform pg_temp.is(pg_temp.ask('admin',format('public.update_staff_access(%L,%L,''member'',''CR'')',pg_temp.w(),pg_temp.id('member')))->>'refused',null,'the Admin moves the member');
    perform pg_temp.is(pg_temp.boss('member'),'nobody','"Reports to" then');
    perform set_config('request.jwt.claim.sub',pg_temp.id('owner')::text,true);
    insert into private.workspace_staff_settings(workspace_id,user_id,reports_to) values(pg_temp.w(),pg_temp.id('leaver'),pg_temp.id('lead')) on conflict(workspace_id,user_id) do update set reports_to=excluded.reports_to;
    perform pg_temp.is(pg_temp.ask('md',format('public.set_member_department(%L,%L,''CR'')',pg_temp.w(),pg_temp.id('leaver')))->>'refused',null,'the Managing director moves somebody');
    perform pg_temp.is(pg_temp.boss('leaver'),'nobody','"Reports to" then');
    perform pg_temp.is((select count(*) from private.member_lifecycle_transactions)::text,'0','nothing is left behind');
    raise sqlstate 'PT499';
  exception when sqlstate 'PT499' then null; end;
  begin
    -- An invitation can be accepted when its manager moved, changed role or left. The person joins without one.
    foreach how in array array['public.update_staff_access(%L,%L,''lead'',''CR'')','public.update_staff_access(%L,%L,''member'',''DG'')','public.remove_workspace_staff(%L,%L)'] loop begin
    code:=pg_temp.ask('owner',format('public.issue_staff_invitation(%L,''invited@team.test'',''member'',''DG'',''Invited'','''',%L,true)',pg_temp.w(),pg_temp.id('lead')))#>>'{}';
    perform pg_temp.is(pg_temp.ask('owner',format(how,pg_temp.w(),pg_temp.id('lead')))->>'refused',null,'the lead: '||how);
    -- Its email is still sent.
    perform pg_temp.is(pg_temp.ask('owner',format('public.enqueue_staff_invitation_delivery(%L,%L,%L)',pg_temp.w(),code,repeat('A',123)))#>>'{}','true','the email waits');
    perform pg_temp.is((select recipient from private.claim_staff_invitation_deliveries()),'invited@team.test','the email goes out');
    insert into people(name,id) values('invited',gen_random_uuid());
    insert into auth.users(id,email,email_confirmed_at,encrypted_password) values(pg_temp.id('invited'),'invited@team.test',now(),'x');
    perform pg_temp.is(pg_temp.ask('invited',format('public.redeem_workspace_invite(%L)',code))->>'refused',null,'the invited person joins');
    perform pg_temp.is(pg_temp.boss('invited'),'nobody','without a manager');
    raise sqlstate 'PT499';
    exception when sqlstate 'PT499' then null; end; end loop;
    -- A manager who still fits stays.
    code:=pg_temp.ask('owner',format('public.issue_staff_invitation(%L,''invited@team.test'',''member'',''DG'',''Invited'','''',%L,false)',pg_temp.w(),pg_temp.id('lead')))#>>'{}';
    insert into people(name,id) values('invited',gen_random_uuid());
    insert into auth.users(id,email,email_confirmed_at,encrypted_password) values(pg_temp.id('invited'),'invited@team.test',now(),'x');
    perform pg_temp.is(pg_temp.ask('invited',format('public.redeem_workspace_invite(%L)',code))->>'refused',null,'the invited person joins the lead');
    perform pg_temp.is(pg_temp.boss('invited'),'lead','with the manager');
    raise sqlstate 'PT499';
  exception when sqlstate 'PT499' then null; end;
  begin
    -- A Super Admin reports to nobody but another one, also when that one still is the Owner here.
    insert into private.platform_administrators(user_id) values(pg_temp.id('free helper')),(pg_temp.id('owner'));
    update private.workspace_staff_settings set reports_to=pg_temp.id('owner') where user_id=pg_temp.id('free helper');
    delete from private.platform_administrators where user_id=pg_temp.id('owner');
    perform pg_temp.is(pg_temp.boss('free helper'),'nobody','"Reports to" of a Super Admin');
    raise sqlstate 'PT499';
  exception when sqlstate 'PT499' then null; end;
  begin
    role_id:=(pg_temp.ask('owner',format('public.save_workspace_custom_section_access(%L,null,''Coordinator'',''full'',array[''tasks''],''{}'',null)',pg_temp.w()))#>>'{}')::uuid;
    perform pg_temp.is(pg_temp.ask('owner',format('public.assign_workspace_custom_role(%L,%L,%L,''DG'')',pg_temp.w(),pg_temp.id('lead'),role_id))->>'refused',null,'a custom role that works like a manager');
    perform pg_temp.is(pg_temp.boss('member'),'lead','"Reports to" with it');
    perform pg_temp.is(pg_temp.ask('owner',format('public.save_workspace_custom_section_access(%1$L,%2$L,''Coordinator'',''editor'',array[''tasks''],''{}'',public.read_workspace_custom_role_editor(%1$L,%2$L))',pg_temp.w(),role_id))->>'refused',null,'the role now works like a member');
    perform pg_temp.is(pg_temp.boss('member'),'nobody','"Reports to" after that');
    raise sqlstate 'PT499';
  exception when sqlstate 'PT499' then null; end;
end $$;

-- Open invitations: an inviter who may no longer invite, a changed group, and a head who moved. Every try is undone.
do $$ declare r record; code text; target uuid; grp text; entries text:='{"time":{"level":"editor","blocked":[]}}'; begin
  insert into people(name,id) values('invited',gen_random_uuid());
  insert into auth.users(id,email,email_confirmed_at,encrypted_password) values(pg_temp.id('invited'),'invited@team.test',now(),'x');
  -- Whoever may invite for that role renews it and becomes the inviter.
  for r in select * from (values('public.update_staff_access(%L,%L,''member'',''DG'')','a demotion'),('public.remove_workspace_staff(%L,%L)','a removal')) x(call,label) loop begin
    code:=pg_temp.ask('admin two',format('public.issue_staff_invitation(%L,''invited@team.test'',''member'',''DG'',''Invited'','''',null,false)',pg_temp.w()))#>>'{}';
    select invitation_id into strict target from private.workspace_invites where email='invited@team.test';
    perform pg_temp.is(pg_temp.ask('owner',format(r.call,pg_temp.w(),pg_temp.id('admin two')))->>'refused',null,r.label);
    perform pg_temp.is(pg_temp.ask('invited',format('public.redeem_workspace_invite(%L)',code))->>'refused','42501','the old link after '||r.label);
    perform pg_temp.is(pg_temp.ask('md',format('(select can_resend from public.staff_invitation_delivery_lifecycle(%L) where invitation_id=%L)',pg_temp.w(),target))::text,'true','the Team list after '||r.label);
    perform pg_temp.is(pg_temp.ask('super',format('(select can_resend from public.platform_pending_invitations(%L,''all'','''',1) where invitation_id=%L)',pg_temp.w(),target))::text,'true','the Platform list after '||r.label);
    code:=pg_temp.ask('md',format('public.rotate_staff_setup_invitation(%L,%L,false)',pg_temp.w(),target))#>>'{}';
    perform pg_temp.is((select p.name from private.workspace_invites i join people p on p.id=i.invited_by where i.invitation_id=target),'md','the inviter after '||r.label);
    perform pg_temp.is(pg_temp.ask('invited',format('public.redeem_workspace_invite(%L)',code))->>'refused',null,'the new link after '||r.label);
    raise sqlstate 'PT499';
  exception when sqlstate 'PT499' then null; end; end loop;
  -- A group applies as it is now, and an archived one no longer counts. Only somebody who gives groups takes such an invitation over.
  for r in select * from (values('edited',false,'1'),('archived',true,'0')) x(label,archive,want) loop begin
    grp:=pg_temp.ask('owner',format('public.save_permission_group(%L,null,null,''Editors'',''Own time'',%L,false)',pg_temp.w(),entries))#>>'{}';
    code:=pg_temp.ask('admin two',format('public.issue_group_invitation(%L,''invited@team.test'',''member'',''DG'',''Invited'','''',null,false,%L)',pg_temp.w(),jsonb_build_object(grp,1)))#>>'{}';
    select invitation_id into strict target from private.workspace_invites where email='invited@team.test';
    perform pg_temp.is(pg_temp.ask('owner',format('public.save_permission_group(%L,%L,1,''Editors'',''Renamed'',%L,%L)',pg_temp.w(),grp,entries,r.archive))->>'refused',null,'the group is '||r.label);
    perform pg_temp.is(pg_temp.ask('owner',format('public.update_staff_access(%L,%L,''md'',null)',pg_temp.w(),pg_temp.id('admin two')))->>'refused',null,'the inviter becomes a Managing director');
    perform pg_temp.is(pg_temp.ask('md',format('(select can_resend from public.staff_invitation_delivery_lifecycle(%L) where invitation_id=%L)',pg_temp.w(),target))::text,'false','a Managing director is not offered it');
    perform pg_temp.is(pg_temp.ask('md',format('public.rotate_staff_setup_invitation(%L,%L,false)',pg_temp.w(),target))->>'refused','42501','and cannot renew it');
    code:=pg_temp.ask('owner',format('public.rotate_staff_setup_invitation(%L,%L,false)',pg_temp.w(),target))#>>'{}';
    perform pg_temp.is(pg_temp.ask('invited',format('public.redeem_workspace_invite(%L)',code))->>'refused',null,'the invited person joins, group '||r.label);
    perform pg_temp.is((select count(*) from private.workspace_member_permission_groups where user_id=pg_temp.id('invited'))::text,r.want,'groups when it was '||r.label);
    perform pg_temp.is((select h.detail->'groups' from private.permission_group_audit h where h.operation='enroll' and h.target=pg_temp.id('invited'))::text,
      case when r.archive then '{}' else jsonb_build_object(grp,2)::text end,'the history when it was '||r.label);
    raise sqlstate 'PT499';
  exception when sqlstate 'PT499' then null; end; end loop;
  -- Whoever is invited into the department that a head leaves does not follow them. A head of another department, chosen on purpose, stays.
  for r in select * from (values('DG','nobody'),('CR','head')) x(dept,want) loop begin
    code:=pg_temp.ask('owner',format('public.issue_staff_invitation(%L,''invited@team.test'',''member'',%L,''Invited'','''',%L,false)',pg_temp.w(),r.dept,pg_temp.id('head')))#>>'{}';
    perform pg_temp.is(pg_temp.ask('owner',format('public.update_staff_access(%L,%L,''head'',''AM'')',pg_temp.w(),pg_temp.id('head')))->>'refused',null,'the head moves');
    perform pg_temp.is(pg_temp.ask('invited',format('public.redeem_workspace_invite(%L)',code))->>'refused',null,'the person invited into '||r.dept||' joins');
    perform pg_temp.is(pg_temp.boss('invited'),r.want,'"Reports to" of the person invited into '||r.dept);
    raise sqlstate 'PT499';
  exception when sqlstate 'PT499' then null; end; end loop;
  -- Only an Owner chooses a head of another department. An Admin who takes the invitation over does not keep that choice, and the list says so.
  -- An invitation that is still valid keeps its inviter and its manager, whoever renews it.
  for r in select * from (values('admin',true,'nobody'),('owner',true,'head'),('admin',false,'head')) x(who,left_role,want) loop begin
    update public.workspace_members set role='owner' where workspace_id=pg_temp.w() and user_id=pg_temp.id('admin two');
    code:=pg_temp.ask('admin two',format('public.issue_staff_invitation(%L,''invited@team.test'',''member'',''CR'',''Invited'','''',%L,false)',pg_temp.w(),pg_temp.id('head')))#>>'{}';
    select invitation_id into strict target from private.workspace_invites where email='invited@team.test';
    if r.left_role then perform pg_temp.is(pg_temp.ask('owner',format('public.update_staff_access(%L,%L,''member'',null)',pg_temp.w(),pg_temp.id('admin two')))->>'refused',null,'the inviter is no Owner any more'); end if;
    code:=pg_temp.ask(r.who,format('public.rotate_staff_setup_invitation(%L,%L,false)',pg_temp.w(),target))#>>'{}';
    perform pg_temp.is(coalesce((select p.name from private.workspace_invites i left join people p on p.id=i.reports_to where i.invitation_id=target),'nobody'),r.want,'the manager on the invitation renewed by the '||r.who);
    perform pg_temp.is(pg_temp.ask('invited',format('public.redeem_workspace_invite(%L)',code))->>'refused',null,'joins after the '||r.who||' renewed it');
    perform pg_temp.is(pg_temp.boss('invited'),r.want,'"Reports to" after the '||r.who||' renewed it');
    raise sqlstate 'PT499';
  exception when sqlstate 'PT499' then null; end; end loop;
  perform pg_temp.is((select count(*) from private.member_lifecycle_transactions)::text,'0','nothing is left behind');
  raise sqlstate 'PT499';
exception when sqlstate 'PT499' then null; end $$;

-- Digital opens three sections by its code, whatever its name is, so it cannot be deleted.
do $$ declare sees text:=format('(select jsonb_agg(f.feature order by f.feature) from public.workspace_feature_access(%L) f where f.allowed and f.feature in (''listening'',''portfolio'',''reports''))',pg_temp.w()); begin
  perform pg_temp.is(pg_temp.ask('owner',format('public.save_workspace_department(%L,''DG'',''Performance'',false)',pg_temp.w()))->>'refused',null,'the Owner renames Digital');
  perform pg_temp.is(pg_temp.ask('lead',sees)::text,'["listening", "portfolio", "reports"]','the sections of a lead in Digital under its new name');
  perform pg_temp.is(pg_temp.ask('owner',format('public.delete_workspace_department(%L,''DG'',''Performance'')',pg_temp.w()))->>'refused','PT409','Digital stays');
  perform pg_temp.is(pg_temp.ask('owner',format('public.delete_workspace_department(%L,''PR'',''Production'')',pg_temp.w()))->>'refused',null,'another empty department can be deleted');
  begin
    perform pg_temp.is(pg_temp.ask('md',format('public.set_member_department(%L,%L,''CR'')',pg_temp.w(),pg_temp.id('lead')))->>'refused',null,'the lead moves');
    perform pg_temp.is(pg_temp.ask('lead',sees)::text,'null','the sections of the lead in Creative');
    raise sqlstate 'PT499';
  exception when sqlstate 'PT499' then null; end;
  update public.workspace_departments set name='Digital' where workspace_id=pg_temp.w() and code='DG';
end $$;

-- Departments belong to the Owner and to Admins with Full access to Staff.
do $$ declare r record; call text; begin
  perform pg_temp.is(pg_temp.ask('owner',format('public.save_workspace_department(%L,''QA'',''Quality'',true)',pg_temp.w()))->>'refused',null,'the Owner adds a department');
  for r in select * from (values('owner',null),('super',null),('admin',null),('md','42501'),('head','42501'),('member','42501')) x(who,want) loop
    foreach call in array array['public.save_workspace_department(%L,''QB'',''Other'',true)','public.save_workspace_department(%L,''QA'',''Assurance'',false)','public.delete_workspace_department(%L,''QA'',''Quality'')'] loop begin
      perform pg_temp.is(pg_temp.ask(r.who,format(call,pg_temp.w()))->>'refused',r.want,r.who||': '||call);
      raise sqlstate 'PT499';
    exception when sqlstate 'PT499' then null; end; end loop;
  end loop;
  begin
    insert into private.workspace_member_section_levels(workspace_id,user_id,levels) values(pg_temp.w(),pg_temp.id('admin'),'{"staff":"view"}');
    perform pg_temp.is(pg_temp.ask('admin',format('public.save_workspace_department(%L,''QB'',''Other'',true)',pg_temp.w()))->>'refused','42501','an Admin who only reads Staff');
    raise sqlstate 'PT499';
  exception when sqlstate 'PT499' then null; end;
  perform pg_temp.is(has_any_column_privilege('authenticated','public.workspace_departments','insert')::text,'false','nobody adds one past the function');
  perform pg_temp.is(pg_temp.ask('owner',format('(select section from public.staff_function_access(%L,%L) where target=''workspace_departments'')',pg_temp.w(),pg_temp.id('md')))#>>'{}','staff','no switch for departments under Team');
  perform pg_temp.is(pg_temp.ask('owner',format('public.delete_workspace_department(%L,''QA'',''Quality'')',pg_temp.w()))->>'refused',null,'the Owner deletes it');
end $$;

-- 1. Approving. Every try is undone.
do $$ declare r record; got text; who text; begin
  for r in select * from (values
    ('owner','super'),('admin','super,owner,admin two'),('admin two','super,owner,admin'),('head','super,owner,admin,admin two,md'),
    ('manager','super,owner,admin,admin two,head'),('member','super,owner,admin,admin two,head,lead'),('artist','super,owner,admin,admin two'),
    ('free member','super,owner,admin,admin two,free manager'),('mover','super,owner,admin,admin two'),('promoted','super,owner,admin,admin two,head'),('far helper','super,owner,admin,admin two'),('risen helper','super,owner,admin,admin two,head')) x(author,want) loop
    got:='';
    foreach who in array array['super','owner','admin','admin two','md','head','manager','lead','free manager','member','viewer'] loop
      begin
        if pg_temp.ask(who,format('public.review_time_entry(%L,%L,''approved'',5,'''')',pg_temp.w(),(select id from public.time_entries where note=r.author)))->>'refused' is null then got:=concat_ws(',',nullif(got,''),who); end if;
        raise sqlstate 'PT499';
      exception when sqlstate 'PT499' then null; end;
    end loop;
    perform pg_temp.is(got,r.want,'who approves the hours of the '||r.author);
  end loop;
end $$;
-- The nearest approver is told. The Owner and Admins only when there is none, or when it is their own report.
do $$ declare r record; begin
  for r in select * from (values('member','Head,Lead,New Md'),('manager','Head,New Md'),('head','Md,Owner'),('free member','Free Manager'),('artist','Admin,Admin Two,Owner'),('admin two','Owner'),('mover','Admin,Admin Two,Owner')) x(author,want) loop
    perform pg_temp.is((select string_agg(initcap(p.name),',' order by p.name) from private.time_approvers(pg_temp.w(),pg_temp.id(r.author)) a join people p on p.id=a),r.want,'told about the hours of the '||r.author);
  end loop;
  -- The bell and the email follow the same list.
  perform pg_temp.is((select string_agg(initcap(p.name)||' '||private.notification_delivery_allowed(e.id,p.id),', ' order by p.name) from private.portal_notification_events e
    join private.portal_notification_recipients x on x.event_id=e.id join people p on p.id=x.user_id where e.workspace_id=pg_temp.w() and e.area='time' and e.action='submitted' and e.subject_id=pg_temp.id('member')),
    'Head true, Lead true, New Md true, Super true','the notices about the hours of the member');
  -- Whoever is told finds the hours in the review list. A head does, also without being in the reporting line.
  for r in select * from (values('head','member'),('lead','member'),('md','head'),('free manager','free helper')) x(who,author) loop
    perform pg_temp.is((select count(*) from jsonb_array_elements(pg_temp.ask(r.who,format('public.time_log_duration(%L,''all'',''review'',''all'',''pending'',1,null,null,false,100)',pg_temp.w()))->'rows') e where e->>'note'=r.author)::text,'1',r.who||' finds the hours of the '||r.author); end loop;
  -- An approver who may only read hours does not count.
  begin
    insert into private.workspace_member_section_levels(workspace_id,user_id,levels) select pg_temp.w(),id,'{"time":"view"}' from people where name in ('head','new md','lead');
    perform pg_temp.is((select string_agg(initcap(p.name),',' order by p.name) from private.time_approvers(pg_temp.w(),pg_temp.id('member')) a join people p on p.id=a),'Admin,Admin Two,Owner','told when the nearest only read');
    raise sqlstate 'PT499';
  exception when sqlstate 'PT499' then null; end;
  begin
    perform pg_temp.is(pg_temp.ask('owner',format('public.save_staff_function_access(%L,%L,''{}'',''{}'',''{"time_entries.update":true}'')',pg_temp.w(),pg_temp.id('free manager')))->>'refused',null,'the Owner blocks approving');
    perform pg_temp.is((select string_agg(initcap(p.name),',' order by p.name) from private.time_approvers(pg_temp.w(),pg_temp.id('free member')) a join people p on p.id=a),'Admin,Admin Two,Owner','told when the nearest is blocked');
    raise sqlstate 'PT499';
  exception when sqlstate 'PT499' then null; end;
end $$;

-- Returned hours that the author sends again are told like new ones. A correction by the reviewer is told to the author.
do $$ declare r record; entry uuid:=(select id from public.time_entries where note='member'); work_day date:=(now() at time zone 'Africa/Cairo')::date-3; seen bigint; begin
  for r in select * from (values
    ('member','public.log_account_cairo_time(%1$L,null,''member'',''meeting'',%3$L,''10:00'',''11:00'',%2$L,null)','submitted head, submitted lead, submitted new md, submitted super'),
    ('lead','public.correct_reviewed_time_entry(%1$L,%2$L,''member'',''meeting'',%3$L,''10:00'',''11:00'',''Wrong day'')','pending member')) x(who,call,want) loop
    begin
      perform pg_temp.is(pg_temp.ask('lead',format('public.review_time_entry(%L,%L,''returned'',null,''Which client?'')',pg_temp.w(),entry))->>'refused',null,'the lead returns the hours');
      seen:=(select max(id) from private.portal_notification_events);
      perform pg_temp.is(pg_temp.ask(r.who,format(r.call,pg_temp.w(),entry,work_day))->>'refused',null,'a correction by the '||r.who);
      perform pg_temp.is((select string_agg(e.action||' '||p.name,', ' order by p.name) from private.portal_notification_events e
        join private.portal_notification_recipients x on x.event_id=e.id join people p on p.id=x.user_id where e.id>seen and e.area='time' and e.resource_id=entry),r.want,'told about the correction by the '||r.who);
      raise sqlstate 'PT499';
    exception when sqlstate 'PT499' then null; end;
  end loop;
end $$;

-- 3. "Reports to" without a department gives the same rights as a department, and it does not cross one.
insert into public.tasks(workspace_id,title,created_by,assignee,status) select pg_temp.w(),'task of '||name,pg_temp.id('owner'),id,'review' from people where role in ('head','manager','lead','member') and name<>'new md';
do $$ declare r record; begin
  for r in select * from (values('free manager','free member',null),('free manager','free helper',null),('free manager','artist','42501'),('lead','member',null),('lead','mover','42501'),('manager','free member','42501')) x(boss,person,want) loop
    begin
      perform pg_temp.is(pg_temp.ask(r.boss,format('public.review_workspace_task(%L,%L,%L,4,'''',false)',pg_temp.w(),(select id from public.tasks where title='task of '||r.person),pg_temp.id(r.person)))->>'refused',r.want,r.boss||' reviews '||r.person);
      raise sqlstate 'PT499';
    exception when sqlstate 'PT499' then null; end;
    perform pg_temp.is((pg_temp.ask(r.boss,format('(select count(*) from public.tasks where title=''task of %s'')',r.person))::int=1)::text,(r.want is null)::text,r.boss||' sees '||r.person);
    perform pg_temp.is((pg_temp.ask(r.boss,format('%L in (select public.task_assignees(%L))',pg_temp.id(r.person),pg_temp.w())))::text,(r.want is null)::text,r.boss||' may choose '||r.person);
    perform pg_temp.is((pg_temp.ask(r.boss,format('(select count(*) from public.time_entries where note=%L)',r.person))::int=1)::text,(r.want is null)::text,r.boss||' reads the hours of '||r.person);
  end loop;
end $$;

-- 4. A Viewer reads the own department. Without one there is nothing to read.
select pg_temp.is(pg_temp.ask('viewer','(select string_agg(title,'','' order by title) from public.tasks)')#>>'{}','task of head,task of lead,task of leaver,task of manager,task of member,task of promoted,task of risen helper','the Viewer of Digital');
insert into public.tasks(workspace_id,title,created_by,assignee,status) values(pg_temp.w(),'made before',pg_temp.id('free viewer'),pg_temp.id('artist'),'doing');
select pg_temp.is(pg_temp.ask('free viewer','(select count(*) from public.tasks)')::text,'0','a Viewer without a department, also for a task they made in another role');
insert into public.tasks(workspace_id,title,created_by,assignee,status) values(pg_temp.w(),'made here',pg_temp.id('viewer'),pg_temp.id('member'),'doing');
do $$ declare r record; begin
  for r in select * from (values('free viewer','made before','false'),('viewer','made here','true')) x(who,task,want) loop
    perform pg_temp.is(pg_temp.ask('owner',format('public.move_task(%L,%L,''review'')',pg_temp.w(),(select id from public.tasks where title=r.task)))->>'refused',null,'the Owner moves '||r.task);
    perform pg_temp.is((select string_agg(distinct private.notification_delivery_allowed(e.id,x.user_id)::text,',') from private.portal_notification_events e
      join private.portal_notification_recipients x on x.event_id=e.id and x.user_id=pg_temp.id(r.who) where e.area='task'),r.want,'an email to the '||r.who||' about '||r.task);
  end loop;
end $$;

-- 2. Hours of somebody who left stay, with the name, for everybody who reads the whole workspace. The Owner and Admins still approve them.
update public.time_entries e set task_id=(select id from public.tasks where title='task of '||e.note) where note in ('leaver','member');
select pg_temp.is((select count(*) from jsonb_array_elements(pg_temp.ask('head',format('public.task_time_duration(%L,''all'',''review'',''all'',1,null,null,false,100)',pg_temp.w()))->'rows') t where t->>'title'='task of member')::text,'1','the head finds them in the task report');
-- The time log, the time of tasks and the report with a client filter count the same people for everybody.
do $$ declare who text; logged text; begin
  foreach who in array array['owner','admin','md','head','manager','lead','free manager','member'] loop
    logged:=pg_temp.ask(who,format('public.time_insights(%L,''all'',''visible'',''all'',''all'',1,null,null,null,null)',pg_temp.w()))#>>'{summary,seconds}';
    perform pg_temp.is(pg_temp.ask(who,format('public.time_log_duration(%L,''all'',''visible'',''all'',''all'',1,null,null,false,100)',pg_temp.w()))#>>'{summary,seconds}',logged,'the time log of '||who);
  end loop;
  perform pg_temp.is((select string_agg(t->>'title',',' order by t->>'title') from jsonb_array_elements(pg_temp.ask('lead',format('public.task_time_duration(%L,''all'',''visible'',''all'',1,null,null,false,100)',pg_temp.w()))->'rows') t),
    'task of leaver,task of member','a Team lead reads the hours of the department, also without "Reports to"');
end $$;
do $$ declare r record; report jsonb; week text; begin
  perform pg_temp.is(pg_temp.ask('admin',format('public.remove_workspace_staff(%L,%L)',pg_temp.w(),pg_temp.id('leaver')))->>'refused',null,'the Admin removes the leaver');
  for r in select * from (values('owner',true,true),('admin',true,true),('super',true,true),('md',true,false),('head',false,false),('lead',false,false)) x(who,reads,approves) loop
    report:=pg_temp.ask(r.who,format('public.time_log_duration(%L,''all'',''visible'',''all'',''all'',1,null,null,false,100)',pg_temp.w()));
    perform pg_temp.is((select string_agg(e->>'person'||' '||(e->>'canReview'),'') from jsonb_array_elements(report->'rows') e where e->>'note'='leaver'),
      case when r.reads then 'Leaver (former member) '||r.approves end,r.who||' reads the hours of the leaver');
    report:=pg_temp.ask(r.who,format('public.time_insights(%L,''today'',''visible'',''all'',''all'',1,null,null,null,null)',pg_temp.w()));
    perform pg_temp.is((select count(*) from jsonb_array_elements(report->'personOptions') p where p->>'name' like '%former member%')::text,case when r.reads then '1' else '0' end,r.who||' can choose the leaver');
    perform pg_temp.is((select count(*) from jsonb_array_elements(pg_temp.ask(r.who,format('public.task_time_duration(%L,''all'',''visible'',''all'',1,null,null,false,100)',pg_temp.w()))->'rows') t where t->>'title'='task of leaver')::text,
      case when r.reads then '1' else '0' end,r.who||' sees them in the task report');
    perform pg_temp.is((select count(*) from jsonb_array_elements(pg_temp.ask(r.who,format('(select jsonb_agg(h) from public.working_hours(%L,(now() at time zone ''Africa/Cairo'')::date,''week'',false) h)',pg_temp.w()))) h where h->>'member_name' like '%former member%')::text,
      case when r.reads then '1' else '0' end,r.who||' sees them in the working hours');
  end loop;
  -- They are not somebody who could work this week, and are gone from a week without hours.
  foreach week in array array['today','last'] loop
    report:=pg_temp.ask('owner',format('public.time_insights(%L,%L,''visible'',''all'',''all'',1,null,null,null,null)',pg_temp.w(),week));
    perform pg_temp.is(report->>'peopleCount',(select count(*)::text from public.workspace_members where workspace_id=pg_temp.w() and role not in ('md','viewer')),'the people who can work, '||week);
    perform pg_temp.is((select count(*) from jsonb_array_elements(report->'people') p where p->>'name' like '%former member%')::text,case week when 'today' then '1' else '0' end,'in the report of '||week);
  end loop;
  perform pg_temp.is((select count(*) from jsonb_array_elements(pg_temp.ask('owner',format('(select jsonb_agg(h) from public.working_hours(%L,(now() at time zone ''Africa/Cairo'')::date-28,''week'',false) h)',pg_temp.w()))) h where h->>'member_name' like '%former member%')::text,
    '0','working hours of a week without them');
  perform pg_temp.is(pg_temp.ask('owner',format('public.review_time_entry(%L,%L,''approved'',4,'''')',pg_temp.w(),(select id from public.time_entries where note='leaver')))->>'refused',null,'the Owner approves what was left');
  perform pg_temp.is(pg_temp.ask('owner',format('public.review_time_entry(%L,%L,''approved'',4,'''')',pg_temp.w(),(select id from public.time_entries where note='owner')))->>'refused','42501','and still not the own hours');
  -- Hours of the same person in another workspace are not for this reviewer.
  insert into public.workspaces(id,organization_id,name) values('af200000-0000-4000-8000-000000000002','af100000-0000-4000-8000-000000000001','Elsewhere');
  insert into public.workspace_members(workspace_id,user_id,role) values('af200000-0000-4000-8000-000000000002',pg_temp.id('leaver'),'member');
  insert into public.time_entries(workspace_id,user_id,started_at,ended_at,state,elapsed_seconds,note) select x.w,pg_temp.id('leaver'),d,d+interval '1 hour','stopped',3600,x.n
    from (values(pg_temp.w(),'older'),('af200000-0000-4000-8000-000000000002','elsewhere')) x(w,n),(select ((now() at time zone 'Africa/Cairo')::date-3+time '10:00') at time zone 'Africa/Cairo' d) y;
  perform pg_temp.is(pg_temp.ask('owner',format('public.correct_reviewed_time_entry(%L,%L,''older'',''meeting'',(now() at time zone ''Africa/Cairo'')::date-3,''10:10'',''10:20'',''Typing error'')',pg_temp.w(),(select id from public.time_entries where note='older')))->>'overlap',
    'false','the other workspace');
  -- Whoever comes back is a member again, once.
  insert into public.workspace_members(workspace_id,user_id,role,department_code,display_name) values(pg_temp.w(),pg_temp.id('leaver'),'member','DG','Leaver');
  report:=pg_temp.ask('owner',format('public.time_log_duration(%L,''all'',''visible'',''all'',''all'',1,null,null,false,100)',pg_temp.w()));
  perform pg_temp.is((select string_agg(e->>'person',',') from jsonb_array_elements(report->'rows') e where e->>'note'='leaver'),'leaver@team.test','back as a member');
end $$;

-- 5. A Viewer or Managing director has no running timer, and a Viewer no open task. Finished work keeps its person.
insert into public.time_entries(workspace_id,user_id,started_at,resumed_at,state,elapsed_seconds,note) select pg_temp.w(),pg_temp.id(n),now()-interval '10 minutes',now()-interval '10 minutes','running',0,'timer of '||n from unnest(array['member','new md','artist']) n;
insert into public.tasks(workspace_id,title,created_by,assignee,status) select pg_temp.w(),'finished by member',pg_temp.id('owner'),pg_temp.id('member'),'done' union all select pg_temp.w(),'task of new md',pg_temp.id('owner'),pg_temp.id('new md'),'doing';
insert into public.time_accounts(workspace_id,name,account_group,manager_id) select pg_temp.w(),'client of '||n,'ext',pg_temp.id(n) from unnest(array['member','new md','artist']) n;
insert into public.reports(workspace_id,created_by,title,period_start,period_end,snapshot) select pg_temp.w(),pg_temp.id('owner'),'report of '||n,current_date-1,current_date,'{}' from unnest(array['member','new md']) n;
insert into private.report_review_assignments(report_id,workspace_id,reviewer) select id,workspace_id,pg_temp.id(replace(title,'report of ','')) from public.reports where workspace_id=pg_temp.w() and title like 'report of %';
do $$ begin
  perform pg_temp.is(pg_temp.ask('owner',format('public.update_staff_access(%L,%L,''viewer'',''DG'')',pg_temp.w(),pg_temp.id('member')))->>'refused',null,'the member becomes a Viewer');
  -- A block on drafts closes no report, so the shared one stays.
  insert into private.workspace_member_section_levels(workspace_id,user_id,levels,blocked_functions) values(pg_temp.w(),pg_temp.id('new md'),'{}','{report_drafts.update}')
    on conflict(workspace_id,user_id) do update set blocked_functions=excluded.blocked_functions;
  perform pg_temp.is(pg_temp.ask('owner',format('public.update_staff_access(%L,%L,''md'',null)',pg_temp.w(),pg_temp.id('new md')))->>'refused',null,'the head becomes a Managing director');
  perform pg_temp.is(pg_temp.ask('owner',format('public.update_staff_access(%L,%L,''lead'',''CR'')',pg_temp.w(),pg_temp.id('artist')))->>'refused',null,'the artist becomes a lead');
  perform pg_temp.is((select string_agg(note||' '||state||' '||(elapsed_seconds>=600),', ' order by note) from public.time_entries where note like 'timer of%'),
    'timer of artist running false, timer of member stopped true, timer of new md stopped true','the timers');
  perform pg_temp.is((select string_agg(title||':'||coalesce((select name from people where id=assignee),'nobody'),', ' order by title) from public.tasks where title in ('task of member','finished by member','task of new md','task of artist')),
    'finished by member:member, task of artist:artist, task of member:nobody, task of new md:new md','the tasks');
  perform pg_temp.is((select string_agg(a.name||':'||coalesce(p.name,'nobody'),', ' order by a.name) from public.time_accounts a left join people p on p.id=a.manager_id where a.workspace_id=pg_temp.w() and a.name like 'client of %'),
    'client of artist:artist, client of member:nobody, client of new md:nobody','the account managers');
  perform pg_temp.is((select string_agg(p.name,',') from private.report_review_assignments a join people p on p.id=a.reviewer where a.workspace_id=pg_temp.w()),'new md','a Managing director still reviews reports, a Viewer does not');
  -- The hours of the stopped timer go to the people who may approve them now.
  perform pg_temp.is((select string_agg(initcap(p.name),',' order by p.name) from private.portal_notification_recipients x join people p on p.id=x.user_id
    where x.event_id=(select max(e.id) from private.portal_notification_events e where e.workspace_id=pg_temp.w() and e.area='time' and e.action='submitted' and e.subject_id=pg_temp.id('member'))),
    'Admin,Admin Two,Super','told about the stopped timer, but not the Owner who stopped it');
end $$;
-- An Admin who may only read tasks and hours can still change the role of a busy person.
insert into private.workspace_member_section_levels(workspace_id,user_id,levels) values(pg_temp.w(),pg_temp.id('admin'),'{"tasks":"view","time":"view","accounts":"view"}');
insert into public.time_entries(workspace_id,user_id,started_at,resumed_at,state,elapsed_seconds,note) values(pg_temp.w(),pg_temp.id('free helper'),now()-interval '5 minutes',now()-interval '5 minutes','running',0,'timer of free helper');
insert into public.time_accounts(workspace_id,name,account_group,manager_id) values(pg_temp.w(),'client of free helper','ext',pg_temp.id('free helper'));
do $$ begin
  perform pg_temp.is(pg_temp.ask('admin',format('public.update_staff_access(%L,%L,''viewer'',null)',pg_temp.w(),pg_temp.id('free helper')))->>'refused',null,'an Admin who only reads makes a Viewer');
  perform pg_temp.is((select state from public.time_entries where note='timer of free helper')||(select count(*) from public.tasks where assignee=pg_temp.id('free helper') and status='review'),'stopped0','the timer and the tasks');
  perform pg_temp.is((select count(*) from public.time_accounts where manager_id=pg_temp.id('free helper'))::text,'0','the client');
  perform pg_temp.is((select count(*) from private.member_lifecycle_transactions)::text,'0','nothing is left behind');
end $$;
-- Somebody who may no longer edit hours could not stop the own timer, so it stops with the change. The Admin here only reads hours.
do $$ declare r record; begin
  perform set_config('request.jwt.claim.sub',pg_temp.id('owner')::text,true);
  insert into public.time_entries(workspace_id,user_id,started_at,resumed_at,state,elapsed_seconds,note)
    select pg_temp.w(),pg_temp.id(n),now()-interval '5 minutes',now()-interval '5 minutes','running',0,'timer of '||n from unnest(array['free manager','risen helper','mover','far helper']) n;
  for r in select * from (values('insert','{}','running'),('update','{}','stopped'),('insert','{"time":false}','stopped')) x(action,sections,want) loop begin
    perform pg_temp.is(pg_temp.ask('admin',format('public.save_staff_function_access(%L,%L,%L,''{}'',%L)',pg_temp.w(),pg_temp.id('free manager'),r.sections,jsonb_build_object('time_entries.'||r.action,true)))->>'refused',null,'the Admin blocks '||r.action||' '||r.sections);
    perform pg_temp.is((select state from public.time_entries where note='timer of free manager'),r.want,'the timer after the block of '||r.action||' '||r.sections);
    perform pg_temp.is((select count(*) from private.member_lifecycle_transactions)::text,'0','nothing is left behind');
    raise sqlstate 'PT499';
  exception when sqlstate 'PT499' then null; end; end loop;
end $$;
-- A custom role stops the timer after the change, so only people who may approve these hours now are told. The level of the Time section counts too.
do $$ declare r record; saved text; begin
  for r in select * from (values
    ('risen helper','view','{}','stopped','Admin Two,Owner,Super'),
    ('mover','editor','{"time":"view"}','stopped','Admin Two,Owner,Super'),
    ('far helper','editor','{}','running',null)) x(who,level,sections,want,told) loop
    saved:=pg_temp.ask('owner',format('public.save_workspace_custom_section_access(%L,null,%L,%L,array[''tasks'',''time''],%L,null)',pg_temp.w(),'Role of '||r.who,r.level,r.sections))#>>'{}';
    perform pg_temp.is(pg_temp.ask('admin',format('public.assign_workspace_custom_role(%L,%L,%L,''CR'')',pg_temp.w(),pg_temp.id(r.who),saved))->>'refused',null,'the Admin gives a custom role to the '||r.who);
    perform pg_temp.is((select state from public.time_entries where note='timer of '||r.who),r.want,'the timer of the '||r.who);
    perform pg_temp.is((select string_agg(initcap(p.name),',' order by p.name) from private.portal_notification_events e
      join private.portal_notification_recipients x on x.event_id=e.id join people p on p.id=x.user_id
      where e.area='time' and e.action='submitted' and e.resource_id=(select id from public.time_entries where note='timer of '||r.who)),r.told,'told about the timer of the '||r.who);
  end loop;
  perform pg_temp.is((select count(*) from private.member_lifecycle_transactions)::text,'0','nothing is left behind');
end $$;

-- An Owner who left stays an Owner for an Admin: only another Owner approves these hours.
do $$ begin
  update public.workspace_members set role='owner' where user_id=pg_temp.id('admin two');
  perform pg_temp.is(pg_temp.ask('super',format('public.remove_workspace_staff(%L,%L)',pg_temp.w(),pg_temp.id('admin two')))->>'refused',null,'a Super Admin removes one of two Owners');
  perform pg_temp.is(pg_temp.ask('admin',format('private.can_review_time(%L,%L)',pg_temp.w(),pg_temp.id('admin two')))::text,'false','the Admin and the hours of an Owner who left');
  perform pg_temp.is(pg_temp.ask('owner',format('private.can_review_time(%L,%L)',pg_temp.w(),pg_temp.id('admin two')))::text,'true','the other Owner and these hours');
end $$;
-- Nobody approves their own hours, also not a Super Admin who left the workspace.
insert into private.platform_administrators(user_id) values(pg_temp.id('artist'));
do $$ begin
  perform pg_temp.is(pg_temp.ask('super',format('public.remove_workspace_staff(%L,%L)',pg_temp.w(),pg_temp.id('artist')))->>'refused',null,'a Super Admin leaves the workspace');
  perform pg_temp.is(pg_temp.ask('artist',format('public.review_time_entry(%L,%L,''approved'',5,'''')',pg_temp.w(),(select id from public.time_entries where note='artist')))->>'refused','42501','and approves the own hours');
end $$;
-- A Department head manages campaigns like the managers below them, also with "Classify with AI".
do $$ declare campaign uuid; r record; begin
  perform set_config('request.jwt.claim.sub',pg_temp.id('owner')::text,true);
  insert into public.projects(id,workspace_id,name) values('af300000-0000-4000-8000-000000000001',pg_temp.w(),'Launch');
  insert into public.campaigns(workspace_id,project_id,name) values(pg_temp.w(),'af300000-0000-4000-8000-000000000001','Autumn') returning id into campaign;
  for r in select * from (values('owner',null),('admin',null),('head',null),('manager',null),('lead','42501'),('md','42501')) x(who,want) loop
    begin
      perform pg_temp.is(pg_temp.ask(r.who,format('public.begin_ai_category_classification(%L,''campaign'',%L)',pg_temp.w(),campaign))->>'refused',r.want,r.who||' classifies a campaign');
      perform pg_temp.is(pg_temp.ask(r.who,format('public.change_campaign(%L,%L,''start'','''','''',null,null)',pg_temp.w(),campaign))->>'refused',r.want,r.who||' starts a campaign');
      raise sqlstate 'PT499';
    exception when sqlstate 'PT499' then null; end;
  end loop;
end $$;
rollback;
