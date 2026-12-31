-- Run after replaying migrations in a scratch database.
begin;
insert into auth.users(id,email,email_confirmed_at) values
 ('71000000-0000-4000-8000-000000000001','platform@fixture.test',now()),
 ('71000000-0000-4000-8000-000000000002','new-platform@fixture.test',now()),
 ('71000000-0000-4000-8000-000000000003','admin@fixture.test',now()),
 ('71000000-0000-4000-8000-000000000004','staff@fixture.test',now()),
 ('71000000-0000-4000-8000-000000000005','outside@fixture.test',now()),
 ('71000000-0000-4000-8000-000000000006','direct@fixture.test',now()),
 ('71000000-0000-4000-8000-000000000007','reviewer@fixture.test',now()),
 ('71000000-0000-4000-8000-000000000008','pending@fixture.test',now());
update private.account_approvals set approved_at=now() where user_id in
 ('71000000-0000-4000-8000-000000000001','71000000-0000-4000-8000-000000000003','71000000-0000-4000-8000-000000000005',
  '71000000-0000-4000-8000-000000000006','71000000-0000-4000-8000-000000000007');
insert into private.platform_administrators(user_id) values ('71000000-0000-4000-8000-000000000001');
insert into public.organizations(id,name) values ('72000000-0000-4000-8000-000000000001','Fixture');
insert into public.workspaces(id,organization_id,name) values
 ('73000000-0000-4000-8000-000000000001','72000000-0000-4000-8000-000000000001','Shared workspace'),
 ('73000000-0000-4000-8000-000000000002','72000000-0000-4000-8000-000000000001','Unrelated workspace');
insert into public.workspace_members(workspace_id,user_id,role) values
 ('73000000-0000-4000-8000-000000000001','71000000-0000-4000-8000-000000000003','admin'),
 ('73000000-0000-4000-8000-000000000002','71000000-0000-4000-8000-000000000005','owner'),
 ('73000000-0000-4000-8000-000000000001','71000000-0000-4000-8000-000000000007','member');
insert into private.workspace_feature_overrides(workspace_id,user_id,settings) values
 ('73000000-0000-4000-8000-000000000001','71000000-0000-4000-8000-000000000007','{"reports":true}');
-- No change of role leaves such a line behind any more, but saving the details must not depend on that.
alter table public.workspace_members disable trigger end_broken_reporting_lines;
update public.workspace_members set role='admin' where user_id='71000000-0000-4000-8000-000000000007';
insert into private.workspace_staff_settings(workspace_id,user_id,reports_to) values
 ('73000000-0000-4000-8000-000000000001','71000000-0000-4000-8000-000000000003','71000000-0000-4000-8000-000000000007');
update public.workspace_members set role='member' where user_id='71000000-0000-4000-8000-000000000007';
alter table public.workspace_members enable trigger end_broken_reporting_lines;
insert into private.workspace_member_section_levels(workspace_id,user_id,levels,blocked_functions) values
 ('73000000-0000-4000-8000-000000000001','71000000-0000-4000-8000-000000000007','{}',array['report_drafts.update']);
insert into public.workspace_members(workspace_id,user_id,role) values
 ('73000000-0000-4000-8000-000000000001','71000000-0000-4000-8000-000000000006','viewer');
insert into public.projects(id,workspace_id,name) values
 ('74000000-0000-4000-8000-000000000001','73000000-0000-4000-8000-000000000001','Historical project');
insert into public.tasks(id,workspace_id,project_id,title,created_by) values
 ('75000000-0000-4000-8000-000000000001','73000000-0000-4000-8000-000000000001','74000000-0000-4000-8000-000000000001',
  'Historical task','71000000-0000-4000-8000-000000000003');
insert into public.sources(id,workspace_id,project_id,name,platform,reference) values
 ('77000000-0000-4000-8000-000000000001','73000000-0000-4000-8000-000000000001','74000000-0000-4000-8000-000000000001',
  'Fixture source','facebook_page','fixture');
insert into public.signals(workspace_id,project_id,source_id,external_id,content,search_text) values
 ('73000000-0000-4000-8000-000000000001','74000000-0000-4000-8000-000000000001','77000000-0000-4000-8000-000000000001',
  'historical-signal','Historical signal','historical signal');
insert into public.reports(id,workspace_id,created_by,title,period_start,period_end,snapshot) values
 ('78000000-0000-4000-8000-000000000001','73000000-0000-4000-8000-000000000001','71000000-0000-4000-8000-000000000003',
  'Historical report',current_date-1,current_date,'{}');
insert into public.report_drafts(id,report_id,requested_by,oauth_client_id,request_id,narrative,metric_refs) values
 ('79000000-0000-4000-8000-000000000001','78000000-0000-4000-8000-000000000001','71000000-0000-4000-8000-000000000003',
  'fixture','79000000-0000-4000-8000-000000000002','Draft summary',array['signals']);

set local role authenticated;
set local request.jwt.claim.sub='71000000-0000-4000-8000-000000000001';
do $$
declare
  wid uuid:='73000000-0000-4000-8000-000000000001';
  other_wid uuid:='73000000-0000-4000-8000-000000000002';
  admin_id uuid:='71000000-0000-4000-8000-000000000003';
  super_code text;
  staff_code text;
  admin_code text;
  staff_id uuid:='71000000-0000-4000-8000-000000000004';
  reviewer uuid:='71000000-0000-4000-8000-000000000007';
  report_id uuid:='78000000-0000-4000-8000-000000000001';
  draft_id uuid:='79000000-0000-4000-8000-000000000001';
  direct_user uuid:='71000000-0000-4000-8000-000000000006';
begin
  perform public.save_workspace_builtin_role(other_wid,'admin',null,true);
  perform public.issue_staff_invitation(other_wid,'extra-super@fixture.test','super_admin',null,'Extra admin','',null,true);
  if not exists(select 1 from public.staff_invitation_details(other_wid) where member_role='super_admin') then
    raise exception 'Archiving workspace Admin prevented a Super Admin invitation'; end if;
  begin
    perform public.issue_staff_invitation(wid,'new-platform@fixture.test','super_admin',null,'New admin','',admin_id,true);
    raise exception 'A workspace Admin was accepted as supervisor for a Super Admin invite';
  exception when foreign_key_violation then null; end;
  super_code:=public.issue_staff_invitation(wid,'new-platform@fixture.test','super_admin',null,'New admin','',null,true);
  staff_code:=public.issue_staff_invitation(wid,'staff@fixture.test','member',null,'New staff','',admin_id,true);
  perform public.save_owner_staff_details(wid,admin_id,'Admin','Updated job title',reviewer,100);
  if not exists(select 1 from public.staff_reporting_lines(wid,array[admin_id]) where reports_to=reviewer) then
    raise exception 'Staff details did not preserve the existing historical reporting line'; end if;
  begin
    perform public.save_owner_staff_details(wid,direct_user,'Viewer','',reviewer,null);
    raise exception 'Staff details accepted a new nonmanager as Reports to';
  exception when foreign_key_violation then null; end;
  perform set_config('request.jwt.claim.sub',direct_user::text,true);
  if public.portal_entry_workspace() is distinct from wid or not exists(select 1 from public.projects where name='Historical project')
    or exists(select 1 from public.tasks where title='Historical task') or exists(select 1 from public.signals where content='Historical signal') then
    raise exception 'A new Viewer missed the projects, or read tasks without a department or signals'; end if;
  perform set_config('request.jwt.claim.sub',admin_id::text,true);
  begin
    perform public.issue_staff_invitation(wid,'new-platform@fixture.test','member',null,'Lower role','',null,false);
    raise exception 'Workspace Admin flow replaced a pending Super Admin invitation';
  exception when insufficient_privilege then null; end;
  if public.can_accept_workspace_invite(super_code) then raise exception 'Invitation accepted a different verified email'; end if;
  begin
    perform public.issue_staff_invitation(wid,'outside@fixture.test','member',null,'Outside','',
      '71000000-0000-4000-8000-000000000005',true);
    raise exception 'Cross-workspace reporting assignment was accepted in an invitation';
  exception when foreign_key_violation then null; end;
  begin
    perform public.issue_staff_invitation(wid,'outside@fixture.test','super_admin',null,'Outside','',null,true);
    raise exception 'Workspace Admin issued a Super Admin invitation';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000001',true);
  perform public.save_workspace_builtin_section_access(wid,'admin','{}',true,'{}',public.read_workspace_builtin_permissions(wid,'admin'));
  perform set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000002',true);
  perform set_config('request.path','/tasks',true);
  begin
    perform public.check_account_approval_request();
    raise exception 'Pending account could request the tasks API';
  exception when insufficient_privilege then null; end;
  perform set_config('request.path','/rpc/portal_notification_feed',true);
  perform public.check_account_approval_request();
  if exists(select 1 from jsonb_array_elements(public.portal_notification_feed('history',null,'all',null,null,null)->'items') item
    where item->>'area' not in ('account','invitation')) then raise exception 'Pending account could read workspace notifications'; end if;
  perform set_config('request.path','/rpc/redeem_workspace_invite',true);
  perform public.check_account_approval_request();
  if not public.can_accept_workspace_invite(super_code) or public.redeem_workspace_invite(super_code) is distinct from wid then
    raise exception 'Eligible Super Admin invitation failed'; end if;
  if not public.is_platform_admin() or public.my_account_approval()<>'approved'
    or not exists(select 1 from public.tasks where title='Historical task')
    or not exists(select 1 from public.signals where content='Historical signal')
    or not exists(select 1 from public.reports where title='Historical report') then
    raise exception 'Invited Super Admin cannot read existing workspace data'; end if;
  begin
    perform public.redeem_workspace_invite(super_code);
    raise exception 'Invitation could be redeemed again';
  exception when insufficient_privilege then null; end;
  perform public.save_workspace_builtin_section_access(wid,'admin','{}',false,'{}',public.read_workspace_builtin_permissions(wid,'admin'));
  perform public.save_workspace_builtin_section_access(wid,'member','{}',true,'{}',public.read_workspace_builtin_permissions(wid,'member'));
  perform set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000004',true);
  if public.redeem_workspace_invite(staff_code) is distinct from wid then raise exception 'Staff joined wrong workspace'; end if;
  if not exists(select 1 from public.projects where name='Historical project')
    or exists(select 1 from public.workspaces where name='Unrelated workspace') then
    raise exception 'Staff workspace data was blank or unscoped'; end if;
  perform set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000002',true);
  perform public.save_workspace_builtin_section_access(wid,'member','{}',false,'{}',public.read_workspace_builtin_permissions(wid,'member'));
  perform set_config('request.jwt.claim.sub',admin_id::text,true);
  if not exists(select 1 from public.staff_reporting_lines(wid,array[staff_id])
    where reports_to=admin_id) then raise exception 'Reports to was not saved'; end if;
  perform public.set_staff_supervisor(wid,staff_id,null,admin_id);
  if not exists(select 1 from public.staff_reporting_lines(wid,array[staff_id]) where reports_to is null)
    then raise exception 'Admin could not clear a staff reporting line'; end if;
  begin
    perform public.set_staff_supervisor(wid,admin_id,null,null);
    raise exception 'Admin could edit a protected reporting line';
  exception when insufficient_privilege then null; end;
  begin
    perform public.assign_saved_report_reviewer(wid,report_id,'71000000-0000-4000-8000-000000000005');
    raise exception 'Cross-workspace report assignment succeeded';
  exception when foreign_key_violation then null; end;
  admin_code:=public.issue_staff_invitation(wid,'pending@fixture.test','member',null,'Pending staff','',admin_id,true);
  perform set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000008',true);
  if public.my_account_approval()<>'pending' then raise exception 'The invited account was approved before it joined'; end if;
  if public.redeem_workspace_invite(admin_code) is distinct from wid then raise exception 'A valid invitation did not open the workspace'; end if;
  if public.my_account_approval()<>'approved' then raise exception 'A valid invitation did not approve the account'; end if;
  if not exists(select 1 from public.projects where name='Historical project') then
    raise exception 'Delegated invitation did not reveal historical workspace data'; end if;
  perform set_config('request.jwt.claim.sub',admin_id::text,true);
  perform public.change_portal_notification_topic(wid,'enable',null,null,null,null,null);
  -- Whoever can open Reports can be chosen, also without the right to drafts. Without Reports nobody can.
  if not exists(select 1 from jsonb_array_elements(public.saved_report_review(wid,report_id)->'options') option
    where option->>'id'=reviewer::text) then
    raise exception 'Shared with left out somebody who reads reports'; end if;
  perform public.assign_saved_report_reviewer(wid,report_id,reviewer);
  perform set_config('request.jwt.claim.sub',reviewer::text,true);
  if (select count(*) from jsonb_array_elements(public.portal_notification_feed('history',null,'all','report',null,null)->'items') item
    where item->>'action'='assigned')<>1 then raise exception 'Somebody who only reads reports heard nothing about the shared one'; end if;
  perform set_config('role','none',true);
  if (select bool_and(private.notification_delivery_allowed(e.id,reviewer)) from private.portal_notification_events e where e.area='report' and e.action='assigned') is not true
    then raise exception 'The email about the shared report was held back'; end if;
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claim.sub',admin_id::text,true);
  perform public.assign_saved_report_reviewer(wid,report_id,null);
  perform set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000001',true);
  perform public.save_staff_function_access(wid,reviewer,'{"reports":false}',null,'{}');
  perform set_config('request.jwt.claim.sub',admin_id::text,true);
  if exists(select 1 from jsonb_array_elements(public.saved_report_review(wid,report_id)->'options') option
    where option->>'id'=reviewer::text) then
    raise exception 'Shared with offered somebody without Reports'; end if;
  begin
    perform public.assign_saved_report_reviewer(wid,report_id,reviewer);
    raise exception 'A report was shared with somebody without Reports';
  exception when foreign_key_violation then null; end;
  perform set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000001',true);
  perform public.save_staff_function_access(wid,reviewer,'{"reports":true}',null,'{"report_drafts.update":false}');
  perform set_config('request.jwt.claim.sub',admin_id::text,true);
  perform public.assign_saved_report_reviewer(wid,report_id,reviewer);
  perform public.assign_saved_report_reviewer(wid,report_id,admin_id);
  perform public.assign_saved_report_reviewer(wid,report_id,reviewer);
  perform public.assign_saved_report_reviewer(wid,report_id,reviewer);
  perform set_config('request.jwt.claim.sub',reviewer::text,true);
  if not exists(select 1 from public.report_drafts d where d.id=draft_id and d.state='pending')
    then raise exception 'Assigned reviewer cannot read the pending draft'; end if;
  if (select count(*) from jsonb_array_elements(public.portal_notification_feed('history',null,'all','report',null,null)->'items') item
    where item->>'action'='assigned')<>1 then raise exception 'Report assignment notification was missing or duplicated'; end if;
  perform public.review_report_draft(wid,report_id,draft_id,'approved');
  perform set_config('request.jwt.claim.sub',admin_id::text,true);
  if not exists(select 1 from public.report_drafts d where d.id=draft_id and d.state='approved' and d.reviewed_by=reviewer)
    then raise exception 'Approved report did not retain reviewer'; end if;
end $$;
reset role;
do $$ begin
  if exists(select 1 from private.member_lifecycle_transactions)
    then raise exception 'Enrollment did not release its internal transaction guard'; end if;
end $$;
insert into public.projects(workspace_id,name) values ('73000000-0000-4000-8000-000000000001','New shared project');
set local role authenticated;
set local request.jwt.claim.sub='71000000-0000-4000-8000-000000000004';
do $$ begin
  if not exists(select 1 from public.projects where name='New shared project')
    then raise exception 'New shared rows did not become visible without re-enrollment'; end if;
end $$;
reset role;
insert into private.portal_notification_events(workspace_id,area,action,happened_at)
select '73000000-0000-4000-8000-000000000001','project','updated',now() from generate_series(1,125);
insert into private.portal_notification_events(workspace_id,area,action,happened_at)
values ('73000000-0000-4000-8000-000000000001','project','updated',now()-interval '31 days');
set local role authenticated;
set local request.jwt.claim.sub='71000000-0000-4000-8000-000000000003';
do $$
declare bell jsonb; item bigint; history jsonb; cursor_id bigint; other_page jsonb;
begin
  bell:=public.portal_notification_feed('bell',null,'all',null,null,null);
  if (bell->>'unread')::int<125 or jsonb_array_length(bell->'items')<>10 then raise exception 'Invalid unread limit or count'; end if;
  item:=(bell->'items'->0->>'id')::bigint;
  history:=public.portal_notification_feed('history',null,'all','project',null,null);
  cursor_id:=(history->'items'->24->>'id')::bigint;
  other_page:=public.portal_notification_feed('history',cursor_id,'all','project',null,null);
  if jsonb_array_length(history->'items')<>26 or jsonb_array_length(other_page->'items')<>26
    or (other_page->'items'->0->>'id')::bigint>=cursor_id then raise exception 'History cursor or limit is invalid'; end if;
  perform set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000005',true);
  begin
    perform public.set_portal_notification_state(item,null,true);
    raise exception 'Unrelated user marked a notification read';
  exception when no_data_found then null; end;
  perform set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000003',true);
  perform public.set_portal_notification_state(item,null,true);
  bell:=public.portal_notification_feed('bell',null,'all',null,null,null);
  history:=public.portal_notification_feed('history',null,'read',null,null,null);
  if jsonb_array_length(bell->'items')<>10 or (bell->'items'->0->>'id')::bigint<>item or bell->'items'->0->>'read'<>'true'
    or (history->'items'->0->>'id')::bigint is distinct from item then raise exception 'Read item left the bell or history'; end if;
  perform public.set_portal_notification_state(item,null,false);
  if (public.portal_notification_feed('bell',null,'all',null,null,null)->'items'->0->>'read') is distinct from 'false' then
    raise exception 'Item did not become unread in the bell'; end if;
  perform public.set_portal_notification_state(null,item,true);
  if (public.portal_notification_feed('count',null,'all',null,null,null)->>'unread')::int<>0 then
    raise exception 'Mark all only updated the visible page'; end if;
end $$;
reset role;
select private.prune_portal_notifications();
do $$ begin
  if exists(select 1 from private.portal_notification_events where happened_at<now()-interval '30 days')
    or not exists(select 1 from public.projects where name='Historical project') then
    raise exception 'Notification prune did not preserve workspace data'; end if;
end $$;
rollback;
