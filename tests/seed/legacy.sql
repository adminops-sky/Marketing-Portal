-- Disposable database only. The former resolver allowed a member promoted later
-- to inherit an earlier staff event because membership predated promotion.
\set ON_ERROR_STOP on
begin;
select demo.ident('person',1,9) as newcomer, demo.ident('ws',1) as wid, demo.ident('person',1,2) as admin \gset
insert into private.portal_notification_events(workspace_id,area,action,happened_at,recipient_scoped)
 values(:'wid','staff','created',now()-interval '10 days',false) returning id as old \gset
insert into private.portal_notification_events(workspace_id,area,action)
 values(:'wid','staff','updated') returning id as prior \gset
update public.workspace_members set role='admin',department_code=null where workspace_id=:'wid' and user_id=:'newcomer';
set local request.jwt.claim.sub=:'newcomer';
select 1 / (not bool_or(private.portal_notification_visible(e,:'newcomer','team1.9@portal.example.test',true,false)))::int
 from private.portal_notification_events e where id in (:'old',:'prior');
insert into private.portal_notification_events(workspace_id,area,action)
 values(:'wid','staff','updated') returning id as shared \gset
select 1 / (count(*)=2)::int from private.portal_notification_recipients
 where event_id=:'shared' and user_id in (:'admin',:'newcomer');
set local role authenticated;
select public.set_portal_notification_state(:'shared',null,true);
reset role;
select 1 / (count(*)=1 and bool_and(user_id=:'newcomer'))::int from private.portal_notification_reads where event_id=:'shared';
select 1 / (count(*)=1)::int from private.portal_notification_recipients where user_id=:'admin' and event_id=:'prior';
insert into private.portal_notification_events(workspace_id,area,action)
 values(demo.ident('ws',2),'staff','updated') returning id as unrelated \gset
insert into private.portal_notification_events(workspace_id,area,action)
 values(:'wid','staff','updated') returning id as latest \gset
set local role authenticated;
select public.set_portal_notification_state(null,:'latest',true);
reset role;
select 1 / (count(*)=1 and bool_and(user_id=:'newcomer'))::int from private.portal_notification_reads
 where event_id in (:'unrelated',:'latest',:'prior');
select 1 / (count(*)=0)::int from private.portal_notification_recipients
 where event_id=:'unrelated' and user_id in (:'newcomer',:'admin');
rollback;
