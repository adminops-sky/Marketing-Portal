-- Synthetic same-role and late-joining identities; run only database-local.
begin;
do $$ begin
 if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime'
   and schemaname='public' and tablename='portal_notification_wakeups') then
   raise exception 'Personal wakeups are missing from the Realtime publication';
 end if;
end $$;
insert into auth.users(id,email,email_confirmed_at) values
 ('b5100000-0000-4000-8000-000000000001','first@inbox-fixture.test',now()),
 ('b5100000-0000-4000-8000-000000000002','second@inbox-fixture.test',now()),
 ('b5100000-0000-4000-8000-000000000003','late@inbox-fixture.test',now()),
 ('b5100000-0000-4000-8000-000000000004','reviewer@inbox-fixture.test',now());
insert into auth.sessions(id,user_id) values
 ('b5400000-0000-4000-8000-000000000001','b5100000-0000-4000-8000-000000000001'),
 ('b5400000-0000-4000-8000-000000000003','b5100000-0000-4000-8000-000000000003');
update private.account_approvals set approved_at=now() where user_id::text like 'b5100000-%';
insert into public.organizations(id,name) values('b5200000-0000-4000-8000-000000000001','Inbox');
insert into public.workspaces(id,organization_id,name)
values('b5300000-0000-4000-8000-000000000001','b5200000-0000-4000-8000-000000000001','Inbox');
insert into public.workspace_members(workspace_id,user_id,role,joined_at) values
 ('b5300000-0000-4000-8000-000000000001','b5100000-0000-4000-8000-000000000001','member',statement_timestamp()-interval '1 day'),
 ('b5300000-0000-4000-8000-000000000001','b5100000-0000-4000-8000-000000000002','member',statement_timestamp()-interval '1 day');
insert into private.portal_notification_events(workspace_id,area,action,happened_at)
values('b5300000-0000-4000-8000-000000000001','project','updated',statement_timestamp()-interval '1 hour');
insert into public.workspace_members(workspace_id,user_id,role,joined_at)
values('b5300000-0000-4000-8000-000000000001','b5100000-0000-4000-8000-000000000003','member',statement_timestamp());

insert into private.platform_administrators(user_id,granted_at)
values('b5100000-0000-4000-8000-000000000004',statement_timestamp()-interval '1 day');

insert into private.portal_notification_events(workspace_id,area,action,subject_id)
values('b5300000-0000-4000-8000-000000000001','time','submitted','b5100000-0000-4000-8000-000000000001');
set local role authenticated;
do $$
declare event bigint;
begin
 perform set_config('request.jwt.claim.sub','b5100000-0000-4000-8000-000000000003',true);
 perform set_config('request.jwt.claims','{"session_id":"b5400000-0000-4000-8000-000000000003"}',true);
 if exists(select 1 from public.portal_notification_wakeups where viewer<>auth.uid()) then
   raise exception 'Late joiner could see another inbox wakeup';
 end if;
 perform set_config('request.jwt.claim.sub','b5100000-0000-4000-8000-000000000001',true);
 if exists(select 1 from public.portal_notification_wakeups) then raise exception 'Mismatched session read a wakeup'; end if;
 perform set_config('request.jwt.claims','{"session_id":"b5400000-0000-4000-8000-000000000001"}',true);
 if (select count(*) from public.portal_notification_wakeups)<>1
    or not exists(select 1 from public.portal_notification_wakeups where viewer=auth.uid()) then
   raise exception 'Original recipient cannot see exactly their own wakeup';
 end if;
 begin
   update public.portal_notification_wakeups set changed_at=clock_timestamp() where viewer=auth.uid();
   raise exception 'Recipient could forge Realtime wakeups';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub','b5100000-0000-4000-8000-000000000004',true);
 if public.portal_notification_feed('history',null,'all','time',null,null)->'items'='[]'::jsonb then
   raise exception 'Authorized platform reviewer did not receive a time submission';
 end if;
 perform set_config('request.jwt.claim.sub','b5100000-0000-4000-8000-000000000003',true);
 if public.portal_notification_feed('history',null,'all','project',null,null)->'items'<>'[]'::jsonb then
   raise exception 'Late member inherited earlier project history';
 end if;
 perform set_config('request.jwt.claim.sub','b5100000-0000-4000-8000-000000000001',true);
 select (public.portal_notification_feed('history',null,'unread','project',null,null)->'items'->0->>'id')::bigint into event;
 if event is null then raise exception 'Original member lost an eligible notification'; end if;
 perform public.set_portal_notification_state(event,null,true);
 perform set_config('request.jwt.claim.sub','b5100000-0000-4000-8000-000000000002',true);
 if public.portal_notification_feed('history',null,'unread','project',null,null)->'items'='[]'::jsonb then
   raise exception 'One recipient marked another recipient notification read';
 end if;
 perform set_config('request.jwt.claim.sub','b5100000-0000-4000-8000-000000000003',true);
 begin
   perform public.set_portal_notification_state(event,null,true);
   raise exception 'A late member updated an undelivered notification';
 exception when insufficient_privilege or no_data_found then null; end;
end $$;
rollback;
