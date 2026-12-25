-- Isolated SQL fixture for opt-in, device ownership, revocation and outbox leases.
begin;
insert into auth.users(id,email,email_confirmed_at) values
 ('b6100000-0000-4000-8000-000000000001','owner@delivery-fixture.test',now()),
 ('b6100000-0000-4000-8000-000000000002','one@delivery-fixture.test',now()),
 ('b6100000-0000-4000-8000-000000000003','two@delivery-fixture.test',now());
update private.account_approvals set approved_at=now() where user_id::text like 'b6100000-%';
insert into auth.sessions(id,user_id) values
 ('b6400000-0000-4000-8000-000000000002','b6100000-0000-4000-8000-000000000002'),
 ('b6400000-0000-4000-8000-000000000003','b6100000-0000-4000-8000-000000000003');
insert into public.organizations(id,name) values('b6200000-0000-4000-8000-000000000001','Delivery');
insert into public.workspaces(id,organization_id,name)
values('b6300000-0000-4000-8000-000000000001','b6200000-0000-4000-8000-000000000001','Delivery');
insert into public.workspace_members(workspace_id,user_id,role,joined_at) values
 ('b6300000-0000-4000-8000-000000000001','b6100000-0000-4000-8000-000000000001','owner',now()-interval '1 day'),
 ('b6300000-0000-4000-8000-000000000001','b6100000-0000-4000-8000-000000000002','member',now()-interval '1 day'),
 ('b6300000-0000-4000-8000-000000000001','b6100000-0000-4000-8000-000000000003','member',now()-interval '1 day');

insert into private.portal_notification_events(workspace_id,area,action)
values('b6300000-0000-4000-8000-000000000001','project','updated');

set local role authenticated;
do $$
begin
 perform set_config('request.jwt.claim.sub','b6100000-0000-4000-8000-000000000002',true);
 if not exists (select 1 from public.notification_channel_preferences(null,null,null) where not email_enabled and not push_enabled)
   then raise exception 'External channels are enabled by default'; end if;
 perform public.notification_channel_preferences('{}',true,true);
 begin
   perform public.claim_notification_deliveries(true,true);
   raise exception 'Authenticated user gained worker access';
 exception when insufficient_privilege then null; end;
 begin
   perform public.portal_push_device(auth.uid(),'b6400000-0000-4000-8000-000000000002',
     'https://web.push.apple.com/fixture-subscription','bind');
   raise exception 'Authenticated user bypassed the app device guard';
 exception when insufficient_privilege then null; end;
end $$;
reset role;

set local role service_role;
do $$
declare actor uuid:='b6100000-0000-4000-8000-000000000002'; session_key uuid:='b6400000-0000-4000-8000-000000000002';
  address text:='https://web.push.apple.com/fixture-subscription';
begin
 if public.portal_push_device(actor,'b6400000-0000-4000-8000-000000000003',address,'bind')
   then raise exception 'Different user session was accepted'; end if;
 if not public.portal_push_device(actor,session_key,address,'bind')
   or not public.portal_push_device(actor,session_key,address,'lookup')
   then raise exception 'Authorized push device did not bind'; end if;
 if public.portal_push_device('b6100000-0000-4000-8000-000000000003','b6400000-0000-4000-8000-000000000003',address,'lookup')
   then raise exception 'Account switch exposed original device binding'; end if;
end $$;
reset role;

insert into private.portal_notification_events(workspace_id,area,action)
values('b6300000-0000-4000-8000-000000000001','project','updated');
do $$ begin
 if exists(select 1 from pg_proc where oid='private.notification_delivery_allowed(bigint,uuid)'::regprocedure
    and (prosrc like '%request.jwt%' or array_to_string(proconfig,',') like '%request.jwt%')) then
   raise exception 'Worker must not change the request identity'; end if;
 if (select count(*) from private.portal_notification_deliveries)<>2 then
   raise exception 'Expected exactly one opt-in email and one opted-in device';
 end if;
end $$;
set local request.jwt.claim.sub='b6100000-0000-4000-8000-000000000003';
set local role service_role;
do $$
declare job record; email_jobs integer:=0; push_jobs integer:=0;
begin
 for job in select * from public.claim_notification_deliveries(true,true) loop
   if job.channel='email' then
     if job.address<>'one@delivery-fixture.test' then raise exception 'Wrong email recipient'; end if;
     if public.complete_notification_delivery(job.id,gen_random_uuid(),'accepted',null)
       then raise exception 'Stale lease accepted'; end if;
     perform public.complete_notification_delivery(job.id,job.claim,'rate_limited',300);
     email_jobs:=email_jobs+1;
   else
     if job.address<>'https://web.push.apple.com/fixture-subscription' then raise exception 'Wrong push device'; end if;
     perform public.complete_notification_delivery(job.id,job.claim,'expired',null);
     push_jobs:=push_jobs+1;
   end if;
 end loop;
 if auth.uid()<>'b6100000-0000-4000-8000-000000000003' then raise exception 'Worker changed caller'; end if;
 if email_jobs<>1 or push_jobs<>1 then raise exception 'Could not claim the eligible channels'; end if;
 if public.portal_push_device('b6100000-0000-4000-8000-000000000002','b6400000-0000-4000-8000-000000000002',
     'https://web.push.apple.com/fixture-subscription','lookup') then raise exception 'Expired device was retained'; end if;
 if exists(select 1 from public.claim_notification_deliveries(true,true)) then raise exception 'Rate limit was bypassed'; end if;
end $$;
reset role;

update private.portal_notification_deliveries set due_at=statement_timestamp()-interval '1 second' where status='queued';
delete from public.workspace_members where workspace_id='b6300000-0000-4000-8000-000000000001'
  and user_id='b6100000-0000-4000-8000-000000000002';
set local role service_role;
do $$ begin
 if exists(select 1 from public.claim_notification_deliveries(true,true)) then raise exception 'Revoked scope received queued email'; end if;
end $$;
reset role;
rollback;
