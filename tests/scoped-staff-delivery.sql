-- Run on an isolated migrated test database; no provider is contacted.
begin;
insert into auth.users(id,email,email_confirmed_at) values
  ('e1000000-0000-4000-8000-000000000001','platform@delivery-fixture.test',now()),
  ('e1000000-0000-4000-8000-000000000002','member@delivery-fixture.test',now());
update private.account_approvals set approved_at=now() where user_id::text like 'e1000000-%';
insert into private.platform_administrators(user_id) values('e1000000-0000-4000-8000-000000000001');
insert into public.organizations(id,name) values('e2000000-0000-4000-8000-000000000001','Mail scope');
insert into public.workspaces(id,organization_id,name)
values('e3000000-0000-4000-8000-000000000001','e2000000-0000-4000-8000-000000000001','Mail scope');
insert into public.workspace_members(workspace_id,user_id,role)
values('e3000000-0000-4000-8000-000000000001','e1000000-0000-4000-8000-000000000002','member');

set local role authenticated;
do $$
declare
 wid uuid := 'e3000000-0000-4000-8000-000000000001';
 code text;
 rotated text;
 target uuid;
 attempt uuid;
begin
 perform set_config('request.jwt.claim.sub','e1000000-0000-4000-8000-000000000001',true);
 code:=public.issue_staff_invitation(wid,'invitee@delivery-fixture.test','super_admin',null,'Invitee','',null,false);
 select invitation_id into strict target from public.staff_invitation_lifecycle(wid) where email='invitee@delivery-fixture.test';
 perform set_config('request.jwt.claim.sub','e1000000-0000-4000-8000-000000000002',true);
 begin
   perform public.rotate_staff_setup_invitation(wid,target);
   raise exception 'Member rotated a Super Admin invitation';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub','e1000000-0000-4000-8000-000000000001',true);
 rotated:=public.rotate_staff_setup_invitation(wid,target);
 if rotated=code then raise exception 'Resending kept the original code'; end if;
 begin
   perform public.reserve_staff_invitation_delivery(wid,code);
   raise exception 'A stale code reserved a delivery';
 exception when insufficient_privilege then null; end;
 select delivery_id into strict attempt from public.reserve_staff_invitation_delivery(wid,rotated)
 where recipient='invitee@delivery-fixture.test';
 if exists(select 1 from public.reserve_staff_invitation_delivery(wid,rotated)) then
   raise exception 'Same code reserved a duplicate provider attempt';
 end if;
 perform public.finish_staff_invitation_delivery(attempt,'rate_limited');
 begin
   perform public.rotate_staff_setup_invitation(wid,target);
   raise exception 'Resending skipped the cooldown';
 exception when sqlstate 'PT429' then null; end;
end $$;
reset role;
update private.workspace_invites set expires_at=statement_timestamp()-interval '1 hour',
  email_requested_at=statement_timestamp()-interval '2 hours'
where email='invitee@delivery-fixture.test';
set local role authenticated;
do $$
declare wid uuid:='e3000000-0000-4000-8000-000000000001'; older uuid;
begin
  select invitation_id into strict older from public.staff_invitation_lifecycle(wid)
  where email='invitee@delivery-fixture.test' and status='expired';
  perform public.issue_staff_invitation(wid,'invitee@delivery-fixture.test','super_admin',null,'Invitee','',null,false);
  begin
    perform public.rotate_staff_setup_invitation(wid,older);
    raise exception 'Expired invitation revived beside its replacement';
  exception when sqlstate 'PT409' then null; end;
end $$;
reset role;
do $$ begin
  if not exists(select 1 from private.staff_invitation_deliveries where status='rate_limited' and finished_at is not null)
    then raise exception 'Provider outcome was lost'; end if;
end $$;

set local role authenticated;
do $$
declare
 wid uuid:='e3000000-0000-4000-8000-000000000001';
 code text;
begin
 perform set_config('request.jwt.claim.sub','e1000000-0000-4000-8000-000000000001',true);
 code:=public.issue_staff_invitation(wid,'retry@delivery-fixture.test','member',null,'Retry','',null,true);
 if not public.enqueue_staff_invitation_delivery(wid,code,repeat('A',123))
   or public.enqueue_staff_invitation_delivery(wid,code,repeat('A',123)) then
   raise exception 'Invitation must enqueue exactly once';
 end if;
 if not exists(select 1 from public.staff_invitation_delivery_lifecycle(wid)
   where email='retry@delivery-fixture.test' and delivery_status='queued' and can_resend)
   then raise exception 'Scoped invitation list lost the separate queue status'; end if;
 perform set_config('request.jwt.claim.sub','e1000000-0000-4000-8000-000000000002',true);
 if exists(select 1 from public.staff_invitation_delivery_lifecycle(wid))
   then raise exception 'Member saw administrative email delivery history'; end if;
 begin
   perform public.claim_staff_invitation_deliveries();
   raise exception 'Authenticated caller claimed a provider job';
 exception when insufficient_privilege then null; end;
end $$;
reset role;
set local role service_role;
do $$
declare job record;
begin
 select * into strict job from public.claim_staff_invitation_deliveries();
 if job.recipient<>'retry@delivery-fixture.test' or job.attempts<>1 or length(job.sealed)<>123 then
   raise exception 'Wrong invitation version or attempt';
 end if;
 if exists(select 1 from public.claim_staff_invitation_deliveries()) then raise exception 'Duplicate lease'; end if;
 if public.complete_staff_invitation_delivery(job.id,gen_random_uuid(),'accepted',null) then raise exception 'Forged lease completed'; end if;
 if not public.complete_staff_invitation_delivery(job.id,job.lease,'rate_limited',300) then raise exception 'Retry outcome lost'; end if;
 if exists(select 1 from public.claim_staff_invitation_deliveries()) then raise exception 'Cooldown skipped'; end if;
end $$;
reset role;
update private.staff_invitation_deliveries set due_at=statement_timestamp()-interval '1 second' where sealed_code is not null;
set local role service_role;
do $$
declare job record;
begin
 select * into strict job from public.claim_staff_invitation_deliveries();
 if job.attempts<>2 then raise exception 'Retry did not persist attempts'; end if;
 if not public.complete_staff_invitation_delivery(job.id,job.lease,'transient',120) then raise exception 'Timeout outcome lost'; end if;
end $$;
reset role;
update private.workspace_invites set cancelled_at=statement_timestamp() where email='retry@delivery-fixture.test';
update private.staff_invitation_deliveries set due_at=statement_timestamp()-interval '1 second' where sealed_code is not null;
set local role service_role;
do $$ begin
 if exists(select 1 from public.claim_staff_invitation_deliveries()) then raise exception 'Cancelled invite retried'; end if;
end $$;
reset role;
do $$ begin
 if exists(select 1 from private.staff_invitation_deliveries where sealed_code is not null)
   or not exists(select 1 from private.staff_invitation_deliveries where status='cancelled' and attempts=2)
   then raise exception 'Cancelled payload was not purged or audit state was lost'; end if;
end $$;
rollback;
