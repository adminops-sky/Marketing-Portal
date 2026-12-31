-- Everybody changes their own name, and nobody a name or title that is not theirs to change. The Super Admin right without ownership, and private links.
begin;
create temp table people(name text primary key,id uuid default gen_random_uuid(),role text);
insert into people(name,role) values('super',null),('owner','owner'),('admin','admin'),('md','md'),('member','member'),('viewer','viewer'),('custom','member'),('stranger',null),('waiting','member');
grant select on people to authenticated;
create function pg_temp.id(n text) returns uuid language sql as $$ select id from people where name=n $$;
create function pg_temp.is(got text,want text,label text) returns void language plpgsql as $$ begin
  if got is distinct from want then raise exception '%: got %, expected %',label,coalesce(got,'nothing'),coalesce(want,'nothing'); end if; end $$;
create function pg_temp.w() returns uuid language sql as $$ select 'b4200000-0000-4000-8000-000000000001'::uuid $$;
create function pg_temp.w2() returns uuid language sql as $$ select 'b4200000-0000-4000-8000-000000000002'::uuid $$;
create function pg_temp.ask(who text,call text) returns jsonb language plpgsql as $$
declare answer jsonb; begin
  perform set_config('request.jwt.claim.sub',pg_temp.id(who)::text,true); delete from private.api_rate_buckets; perform set_config('role','authenticated',true);
  begin execute 'select to_jsonb(('||call||'))' into answer; exception when others then answer:=jsonb_build_object('refused',sqlstate); end;
  perform set_config('role','none',true); return coalesce(answer,'null');
end $$;
insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data) select id,name||'@names.test',now(),
  jsonb_build_object('display_name','Old '||name,'job_title','Account title','avatar_revision','kept') from people;
update private.account_approvals set approved_at=case when user_id<>pg_temp.id('waiting') then now() end where user_id in (select id from people);
insert into private.platform_administrators(user_id) values(pg_temp.id('super'));
insert into public.organizations(id,name) values('b4100000-0000-4000-8000-000000000001','Names');
insert into public.workspaces(id,organization_id,name) values(pg_temp.w(),'b4100000-0000-4000-8000-000000000001','Names'),(pg_temp.w2(),'b4100000-0000-4000-8000-000000000001','Second');
insert into private.workspace_custom_roles(id,workspace_id,name,access_level,features) values('b4300000-0000-4000-8000-000000000001',pg_temp.w(),'Reader','view','{tasks}');
insert into public.workspace_members(workspace_id,user_id,role,access_level,custom_role_id,display_name,job_title)
  select pg_temp.w(),id,role,case name when 'custom' then 'view' else 'full' end,case name when 'custom' then 'b4300000-0000-4000-8000-000000000001'::uuid end,'Invited '||name,'Title of '||name from people where role is not null;
insert into public.workspace_members(workspace_id,user_id,role,display_name) values(pg_temp.w2(),pg_temp.id('member'),'member','Second member'),(pg_temp.w2(),pg_temp.id('super'),'member','Second super');
-- This Admin may not change workspace members, and the Managing director only reads Team.
insert into private.workspace_member_section_levels(workspace_id,user_id,levels,blocked_functions) values
  (pg_temp.w(),pg_temp.id('admin'),'{}','{workspace_members.update}'),(pg_temp.w(),pg_temp.id('md'),'{"team":"view"}','{}');
do $$ declare who text; r record; begin
  foreach who in array array['super','owner','admin','md','member','viewer','custom'] loop
    perform pg_temp.is(pg_temp.ask(who,format('public.save_own_name(%L,%L)',pg_temp.w(),'  New '||who||' '))->>'refused',null,who||' changes the own name');
    perform pg_temp.is((select raw_user_meta_data::text from auth.users where id=pg_temp.id(who)),
      jsonb_build_object('display_name','New '||who,'job_title','Account title','avatar_revision','kept')::text,'the account of '||who);
    perform pg_temp.is(pg_temp.ask(who,format('public.portal_workspace_context(%L)->''display_name''',pg_temp.w()))#>>'{}','New '||who,'the menu of '||who);
  end loop;
  perform pg_temp.is((select string_agg(display_name||'/'||job_title,', ' order by display_name) from public.workspace_members where workspace_id=pg_temp.w()),
    'Invited waiting/Title of waiting, New admin/Title of admin, New custom/Title of custom, New md/Title of md, New member/Title of member, New owner/Title of owner, New viewer/Title of viewer','names and titles');
  perform pg_temp.is((select string_agg(display_name,', ' order by display_name) from public.workspace_members where workspace_id=pg_temp.w2()),'New member, New super','the second workspace');
  perform pg_temp.is(pg_temp.ask('owner',format('(select display_name from public.workspace_people(%L) where member_id=%L)',pg_temp.w(),pg_temp.id('member')))#>>'{}','New member','what a colleague sees');
  perform pg_temp.is((select count(*) from private.user_events where event_code='staff_details_changed' and actor_id=pg_temp.id('member') and subject_id=actor_id)::text,'2','the log names the person');
  for r in select * from (values('stranger','Name','42501'),('waiting','Name','42501'),('member','   ','23514'),('member',repeat('x',81),'23514')) x(who,label,code) loop
    perform pg_temp.is(pg_temp.ask(r.who,format('public.save_own_name(%L,%L)',pg_temp.w(),r.label))->>'refused',r.code,r.who||' is refused');
  end loop;
  perform set_config('request.jwt.claims','{"client_id":"agent"}',true);
  perform pg_temp.is(pg_temp.ask('member',format('public.save_own_name(%L,''Agent'')',pg_temp.w()))->>'refused','42501','an AI agent');
  perform set_config('request.jwt.claims','',true);
  perform pg_temp.is((select count(*) from private.member_lifecycle_transactions)::text,'0','nothing is left behind');
  -- The block still holds for everybody else.
  perform pg_temp.is(pg_temp.ask('admin',format('public.edit_platform_user(%L,%L,''Other'','''',null,null)',pg_temp.w(),pg_temp.id('viewer')))->>'refused','42501','a blocked Admin renames somebody');
  -- Also under the guard that lets a name through, for everything that is not the name.
  begin
    insert into private.member_lifecycle_transactions values(txid_current(),pg_temp.id('admin'));
    perform set_config('request.jwt.claim.sub',pg_temp.id('admin')::text,true);
    update public.workspace_members set job_title='Other' where workspace_id=pg_temp.w() and user_id=pg_temp.id('viewer');
    raise exception 'A blocked Admin changed a title';
  exception when insufficient_privilege then null; end;
  delete from private.workspace_member_section_levels where user_id=pg_temp.id('admin');
  perform pg_temp.is(pg_temp.ask('admin',format('public.edit_platform_user(%L,%L,''Other'','''',null,null)',pg_temp.w(),pg_temp.id('viewer')))->>'refused',null,'an Admin without the block');
  -- A correction by the Owner reaches the menu, and the person can take the old name back although the account still has it.
  perform pg_temp.is(pg_temp.ask('owner',format('public.save_owner_staff_details(%L,%L,''Corrected'',''Lead designer'',null,null)',pg_temp.w(),pg_temp.id('member')))->>'refused',null,'the Owner corrects a name');
  perform pg_temp.is(pg_temp.ask('member',format('public.portal_workspace_context(%L)->''display_name''',pg_temp.w()))#>>'{}','Corrected','the menu after the correction');
  perform pg_temp.ask('member',format('public.save_own_name(%L,''New member'')',pg_temp.w()));
  perform pg_temp.is((select display_name||'/'||job_title from public.workspace_members where workspace_id=pg_temp.w() and user_id=pg_temp.id('member')),'New member/Lead designer','the own name again');
  -- A Super Admin who corrects a name does it everywhere, because the account has only one.
  perform pg_temp.is(pg_temp.ask('super',format('public.save_owner_staff_details(%L,%L,''Everywhere'','''',null,null)',pg_temp.w(),pg_temp.id('member')))->>'refused',null,'a Super Admin corrects a name');
  perform pg_temp.is((select string_agg(distinct display_name,',') from public.workspace_members where user_id=pg_temp.id('member')),'Everywhere','both workspaces');
  -- The Super Admin form changes the workspaces too, for an account and for a person of one workspace. An Admin there still corrects one workspace.
  perform pg_temp.is(pg_temp.ask('super',format('public.edit_platform_user(%L,%L,''Platform name'','''',null,null)',pg_temp.w(),pg_temp.id('member')))->>'refused',null,'a Super Admin edits a person');
  perform pg_temp.is((select string_agg(distinct display_name,',') from public.workspace_members where user_id=pg_temp.id('member'))||(select raw_user_meta_data->>'display_name' from auth.users where id=pg_temp.id('member')),'Platform namePlatform name','both workspaces and the account');
  perform pg_temp.is(pg_temp.ask('admin',format('public.edit_platform_user(%L,%L,''One place'','''',null,null)',pg_temp.w(),pg_temp.id('member')))->>'refused',null,'an Admin edits a person');
  perform pg_temp.is((select string_agg(display_name,',' order by display_name) from public.workspace_members where user_id=pg_temp.id('member')),'One place,Platform name','only here');
  begin
    perform pg_temp.is(pg_temp.ask('super',format('public.edit_platform_user(%L,%L,''Promoted'','''',''super_admin'',null)',pg_temp.w(),pg_temp.id('member')))->>'refused',null,'a new Super Admin');
    perform pg_temp.is((select string_agg(distinct display_name,',') from public.workspace_members where user_id=pg_temp.id('member')),'Promoted','has one name too');
    raise exception using errcode='P1001';
  exception when sqlstate 'P1001' then null; end;
  perform pg_temp.is(pg_temp.ask('super',format('public.edit_platform_user(null,%L,''Renamed super'','''',null,null)',pg_temp.id('super')))->>'refused',null,'the platform form');
  perform pg_temp.is((select display_name from public.workspace_members where workspace_id=pg_temp.w2() and user_id=pg_temp.id('super')),'Renamed super','the workspace row of a Super Admin');
end $$;

-- A Super Admin who is the only Owner cannot be deleted, but can lose that right. They stay the Owner here and are a Member elsewhere.
do $$ begin
  insert into private.platform_administrators(user_id) values(pg_temp.id('owner'));
  insert into public.workspace_members(workspace_id,user_id,role) values(pg_temp.w2(),pg_temp.id('owner'),'admin');
  perform pg_temp.is(pg_temp.ask('super',format('(select deletable from public.platform_user_accounts(null) where member_id=%L)',pg_temp.id('owner')))::text,'false','deleting the only Owner');
  perform pg_temp.is(pg_temp.ask('super',format('public.revoke_platform_administrator(%L,%L)',pg_temp.id('owner'),'owner@names.test'))->>'refused',null,'the Super Admin right of the only Owner');
  perform pg_temp.is((select string_agg(role,',' order by workspace_id) from public.workspace_members where user_id=pg_temp.id('owner')),'owner,member','Owner here, Member there');
end $$;

-- A link that somebody passes on lasts 48 hours, also a new one. An emailed one ends after an hour, like the sign-in link in it.
do $$ declare target uuid; first text; r record; begin
  for r in select * from (values('by.hand','false','48'),('by.email','true','1')) x(who,send,lasts) loop
    first:=pg_temp.ask('owner',format('public.issue_staff_invitation(%L,%L,''member'',null,''Somebody'','''',null,%s)',pg_temp.w(),r.who||'@names.test',r.send))#>>'{}';
    select invitation_id into strict target from private.workspace_invites where email=r.who||'@names.test';
    perform pg_temp.is((select round(extract(epoch from expires_at-now())/3600) from private.workspace_invites where invitation_id=target)::text,r.lasts,'a new invitation '||r.who);
    update private.workspace_invites set email_requested_at=now()-interval '10 minutes',expires_at=now()+interval '5 minutes' where invitation_id=target;
    perform pg_temp.is((pg_temp.ask('owner',format('public.rotate_staff_setup_invitation(%L,%L,%s)',pg_temp.w(),target,r.send))#>>'{}'<>first)::text,'true','another code '||r.who);
    perform pg_temp.is((select round(extract(epoch from expires_at-now())/3600) from private.workspace_invites where invitation_id=target)::text,r.lasts,'the new code '||r.who);
  end loop;
  -- The website before this one sends two values.
  update private.workspace_invites set email_requested_at=now()-interval '10 minutes' where invitation_id=target;
  perform pg_temp.is(pg_temp.ask('owner',format('public.rotate_staff_setup_invitation(%L,%L)',pg_temp.w(),target))->>'refused',null,'two values');
  perform pg_temp.is((select round(extract(epoch from expires_at-now())/3600) from private.workspace_invites where invitation_id=target)::text,'1','which means an hour');
end $$;
-- An invitation says the same in the lists and in the link, and what the lists offer also works when the person joins.
do $$ declare w uuid:=pg_temp.w(); code text; target uuid; seen text:='(select status from public.staff_invitation_lifecycle(%L) where email=%L)'; begin
  insert into public.workspace_departments(workspace_id,code,name) values(w,'DG','Digital'),(w,'HR','People') on conflict do nothing;
  code:=pg_temp.ask('admin',format('public.issue_staff_invitation(%L,''stranger@names.test'',''member'',''DG'',''Typed name'','''',null,false)',w))#>>'{}';
  select invitation_id into strict target from private.workspace_invites where email='stranger@names.test';
  perform pg_temp.is(pg_temp.ask('owner',format(seen,w,'stranger@names.test'))#>>'{}','pending','a working link');
  perform pg_temp.is(pg_temp.ask('owner',format('public.hide_staff_invitation(%L,%L)',w,target))->>'refused','42501','which cannot be hidden');
  update public.workspace_members set role='head',department_code='HR' where workspace_id=w and user_id=pg_temp.id('admin');
  perform pg_temp.is(public.staff_invitation_link_status(code)||(pg_temp.ask('owner',format(seen,w,'stranger@names.test'))#>>'{}'),'expiredexpired','the sender may not invite any more');
  perform pg_temp.is(pg_temp.ask('super',format('(select onboarding from public.platform_pending_invitations(%L,''expired'',''stranger'',1))',w))#>>'{}','expired','also on the platform page');
  -- It keeps no role either, and the sender hides it too, also with Staff at View.
  begin
    update private.workspace_invites set expires_at=now()-interval '1 second' where invitation_id<>target;
    perform pg_temp.is(pg_temp.ask('owner',format('public.save_workspace_builtin_role(%L,''member'',''Member'',true)',w))->>'refused',null,'the role can be archived');
    update public.workspace_members set role='admin',department_code=null where workspace_id=w and user_id=pg_temp.id('admin');
    perform pg_temp.is(public.staff_invitation_link_status(code),'expired','and the invitation does not come back');
    raise exception using errcode='P1001';
  exception when sqlstate 'P1001' then null; end;
  begin
    insert into private.workspace_member_section_levels(workspace_id,user_id,levels) values(w,pg_temp.id('admin'),'{"staff":"view","team":"view"}') on conflict(workspace_id,user_id) do update set levels=excluded.levels;
    perform pg_temp.is(pg_temp.ask('admin',format('public.hide_staff_invitation(%L,%L)',w,target))->>'refused',null,'the former sender hides it');
    raise exception using errcode='P1001';
  exception when sqlstate 'P1001' then null; end;
  perform pg_temp.is(pg_temp.ask('owner',format('public.hide_staff_invitation(%L,%L)',w,target))->>'refused',null,'now it can be hidden');
  update public.workspace_members set role='admin',department_code=null where workspace_id=w and user_id=pg_temp.id('admin');
  perform pg_temp.is(public.staff_invitation_link_status(code),'expired','and it does not come back with the right of the sender');
  -- The Owner chooses a head of another department for an invitation of the Admin.
  update private.workspace_invites set email_requested_at=now()-interval '10 minutes' where invitation_id=target;
  code:=pg_temp.ask('admin',format('public.rotate_staff_setup_invitation(%L,%L,false)',w,target))#>>'{}';
  update public.workspace_members set role='head',department_code='HR' where workspace_id=w and user_id=pg_temp.id('viewer');
  perform pg_temp.is(pg_temp.ask('owner',format('public.set_invitation_supervisor(%L,''stranger@names.test'',%L,%L)',w,pg_temp.id('viewer'),(select expires_at from private.workspace_invites where invitation_id=target)))->>'refused',null,'the Owner chooses the head of HR');
  -- The person already works in another workspace, so the name of the account counts there and here.
  insert into public.workspace_members(workspace_id,user_id,role,display_name) values(pg_temp.w2(),pg_temp.id('stranger'),'member','Old stranger');
  perform pg_temp.is(pg_temp.ask('stranger',format('public.redeem_workspace_invite(%L)',code))->>'refused',null,'the person joins');
  perform pg_temp.is((select m.display_name||' reports to '||p.name from public.workspace_members m join private.workspace_staff_settings s on s.workspace_id=w and s.user_id=m.user_id join people p on p.id=s.reports_to
    where m.workspace_id=w and m.user_id=pg_temp.id('stranger')),'Old stranger reports to viewer','with the own name and the chosen manager');
  -- An expired invitation for an archived role gets no new link.
  perform pg_temp.ask('owner',format('public.issue_staff_invitation(%L,''late@names.test'',''analyst'',null,''Late'','''',null,false)',w));
  update private.workspace_invites set expires_at=now()-interval '1 hour',email_requested_at=now()-interval '1 day' where email='late@names.test' returning invitation_id into target;
  insert into private.workspace_builtin_role_options(workspace_id,role_code,name,archived) values(w,'analyst','Analyst',true) on conflict(workspace_id,role_code) do update set archived=true;
  perform pg_temp.is(pg_temp.ask('owner',format('(select can_resend from public.staff_invitation_delivery_lifecycle(%L) where email=''late@names.test'')',w))::text,'false','no button for an archived role');
  perform pg_temp.is(pg_temp.ask('owner',format('public.rotate_staff_setup_invitation(%L,%L,false)',w,target))->>'refused','42501','and no new link');
  update private.workspace_builtin_role_options set archived=false where workspace_id=w and role_code='analyst';
  perform pg_temp.is(pg_temp.ask('owner',format('public.rotate_staff_setup_invitation(%L,%L,false)',w,target))->>'refused',null,'the role is back');
  delete from public.workspace_members where user_id=pg_temp.id('stranger'); update public.workspace_members set role='viewer',department_code=null where workspace_id=w and user_id=pg_temp.id('viewer');
end $$;
-- A department goes although a dead invitation names it, and the invitation does not come back. An account that is only named after its address takes the typed name.
do $$ declare w uuid:=pg_temp.w(); code text; begin
  insert into public.workspace_departments(workspace_id,code,name) values(w,'FN','Finance');
  code:=pg_temp.ask('admin',format('public.issue_staff_invitation(%L,''stranger@names.test'',''member'',''FN'',''Typed name'','''',null,false)',w))#>>'{}';
  perform pg_temp.is(pg_temp.ask('owner',format('public.delete_workspace_department(%L,''FN'',''Finance'')',w))->>'refused','23503','a working invitation keeps it');
  update public.workspace_members set role='head',department_code='HR' where workspace_id=w and user_id=pg_temp.id('admin');
  perform pg_temp.is(pg_temp.ask('owner',format('public.delete_workspace_department(%L,''FN'',''Finance'')',w))->>'refused',null,'a dead one does not');
  update public.workspace_members set role='admin',department_code=null where workspace_id=w and user_id=pg_temp.id('admin');
  perform pg_temp.is(public.staff_invitation_link_status(code),'expired','and stays dead');
  update auth.users set raw_user_meta_data=raw_user_meta_data||'{"display_name":"Stranger"}' where id=pg_temp.id('stranger');
  insert into public.workspace_members(workspace_id,user_id,role,display_name) values(pg_temp.w2(),pg_temp.id('stranger'),'member','Old stranger');
  code:=pg_temp.ask('admin',format('public.issue_staff_invitation(%L,''stranger@names.test'',''member'',null,''Typed name'','''',null,false)',w))#>>'{}';
  update auth.users set raw_user_meta_data=raw_user_meta_data||'{"display_name":"Stranger"}' where id=pg_temp.id('stranger');
  perform pg_temp.is(pg_temp.ask('stranger',format('public.redeem_workspace_invite(%L)',code))->>'refused',null,'joins again');
  perform pg_temp.is((select display_name from public.workspace_members where workspace_id=w and user_id=pg_temp.id('stranger')),'Typed name','the typed name');
  delete from public.workspace_members where user_id=pg_temp.id('stranger');
end $$;
-- A built-in role keeps what somebody set for this person alone, and a custom role clears it. The forms say both.
do $$ declare kept text:=format('(select jsonb_build_array(a.override,a.level_override) from public.staff_section_access(%L,%L) a where a.feature=''campaigns'')',pg_temp.w(),pg_temp.id('member')); begin
  perform pg_temp.is(pg_temp.ask('owner',format('public.save_staff_section_access(%L,%L,''{"campaigns":true}'',''{"campaigns":"view"}'')',pg_temp.w(),pg_temp.id('member')))->>'refused',null,'the Owner sets an exception');
  perform pg_temp.is(pg_temp.ask('owner',format('public.update_staff_access(%L,%L,''analyst'',null)',pg_temp.w(),pg_temp.id('member')))->>'refused',null,'another built-in role');
  perform pg_temp.is(pg_temp.ask('owner',kept)::text,'[true, "view"]','the exception after it');
  perform pg_temp.is(pg_temp.ask('owner',format('public.assign_workspace_custom_role(%L,%L,''b4300000-0000-4000-8000-000000000001'',null)',pg_temp.w(),pg_temp.id('member')))->>'refused',null,'a custom role');
  perform pg_temp.is(pg_temp.ask('owner',format('public.update_staff_access(%L,%L,''member'',null)',pg_temp.w(),pg_temp.id('member')))->>'refused',null,'and back to a built-in one');
  perform pg_temp.is(pg_temp.ask('owner',kept)::text,'[null, null]','the exception after a custom role');
end $$;
-- An administrator assignment is a label: it counts nobody and keeps no role or group alive.
do $$ declare made uuid; grp uuid; begin
  made:=(pg_temp.ask('owner',format('public.save_workspace_custom_section_access(%L,null,''Coordinator'',''editor'',array[''tasks''],''{}'',null)',pg_temp.w()))#>>'{}')::uuid;
  grp:=(pg_temp.ask('owner',format('public.save_permission_group(%L,null,null,''Reviewers'','''',''{"tasks":{"level":"view","blocked":[]}}'',false)',pg_temp.w()))#>>'{}')::uuid;
  -- The person is a Super Admin, whom the Owner cannot see in the list.
  perform pg_temp.is(pg_temp.ask('super',format('public.save_workspace_admin_assignment(%L,%L,%L,%L,''{"role":null,"groups":{}}'')',pg_temp.w(),pg_temp.id('super'),made,jsonb_build_object(grp,1)))->>'refused',null,'a label for a Super Admin');
  perform pg_temp.is(pg_temp.ask('owner',format('(select member_count from public.workspace_custom_roles(%L) where role_id=%L)',pg_temp.w(),made))::text,'0','members of the role');
  perform pg_temp.is(pg_temp.ask('owner',format('(select member_count from public.workspace_permission_groups(%L,null) where id=%L)',pg_temp.w(),grp))::text,'0','members of the group');
  perform pg_temp.is(pg_temp.ask('owner',format('public.save_permission_group(%L,%L,1,'''','''',''{}'',true)',pg_temp.w(),grp))->>'refused',null,'the Owner archives the group');
  perform pg_temp.is(pg_temp.ask('owner',format('public.delete_workspace_custom_role(%L,%L)',pg_temp.w(),made))->>'refused',null,'the Owner deletes the role');
  perform pg_temp.is(pg_temp.ask('super',format('(select duties from public.workspace_admin_assignments(%L) where member_id=%L)',pg_temp.w(),pg_temp.id('super')))::text,'{"role": null, "groups": {}}','the label is gone');
  -- A role that somebody really has still stays.
  perform pg_temp.is(pg_temp.ask('owner',format('public.delete_workspace_custom_role(%L,''b4300000-0000-4000-8000-000000000001'')',pg_temp.w()))->>'refused','23503','a role with a member');
end $$;
-- An Admin who only views a section changes no setting of it, also not past the page.
do $$ declare r record; step text; begin
  foreach step in array array['view','full'] loop
    if step='view' then insert into private.workspace_member_section_levels(workspace_id,user_id,levels) values(pg_temp.w(),pg_temp.id('admin'),'{"integrations":"view","tasks":"view"}');
    else delete from private.workspace_member_section_levels where user_id=pg_temp.id('admin'); end if;
    for r in select * from (values('public.set_signal_ai_provider(%L,''gemini'')','the AI provider'),('public.set_collection_monthly_quota(%L,null,100)','the monthly limit'),
      ('public.management_advisor_pilot(%L,true)','the KPI evidence')) x(call,label) loop
      perform pg_temp.is(pg_temp.ask('admin',format(r.call,pg_temp.w()))->>'refused',case step when 'view' then '42501' end,'an Admin with '||step||' changes '||r.label);
    end loop;
    perform pg_temp.is(pg_temp.ask('admin',format('public.signal_ai_provider(%L)',pg_temp.w()))#>>'{}','gemini','an Admin with '||step||' reads the AI provider');
  end loop;
end $$;
-- A block in a permission group counts for sentiments and report drafts like a block for one person.
do $$ declare grp uuid; begin
  grp:=(pg_temp.ask('owner',format('public.save_permission_group(%L,null,null,''No labels'','''',%L,false)',pg_temp.w(),
    '{"listening":{"level":"full","blocked":["workspace_signal_sentiments.insert"]},"reports":{"level":"full","blocked":["report_drafts.update"]}}'))#>>'{}')::uuid;
  perform pg_temp.is(pg_temp.ask('admin',format('public.change_signal_sentiment(%L,''add'',null,null,''Proud'')',pg_temp.w()))->>'refused',null,'an Admin adds a sentiment');
  perform pg_temp.is(private.report_draft_update_allowed(pg_temp.w(),pg_temp.id('admin'))::text,'true','and changes report drafts');
  perform pg_temp.is(pg_temp.ask('owner',format('(select count(*) from public.member_permission_groups(%L,%L,%L,''{}'',true))',pg_temp.w(),pg_temp.id('admin'),jsonb_build_object(grp,1)))->>'refused',null,'the Admin joins the group');
  perform pg_temp.is(pg_temp.ask('admin',format('public.change_signal_sentiment(%L,''add'',null,null,''Angry'')',pg_temp.w()))->>'refused','42501','a sentiment then');
  perform pg_temp.is(private.report_draft_update_allowed(pg_temp.w(),pg_temp.id('admin'))::text,'false','and report drafts then');
end $$;
select pg_temp.is((select string_agg(p.proname,',' order by p.proname) from pg_proc p where p.pronamespace='public'::regnamespace
  and p.proname in ('set_staff_feature_access','staff_feature_access','save_workspace_custom_role','update_workspace_member_role','update_workspace_person')),null,'functions that no page used');
rollback;
