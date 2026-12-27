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
 wid uuid:='e3000000-0000-4000-8000-000000000001';
 actor uuid:='e1000000-0000-4000-8000-000000000001';
 target_id uuid; expiry timestamptz; original_code text; fresh text;
begin
 perform set_config('request.jwt.claim.sub',actor::text,true);
 original_code:=public.issue_staff_invitation(wid,'new@delivery-fixture.test','member',null,'Invitee','',null,false);
 select invitation_id,expires_at into strict target_id,expiry from public.platform_pending_invitations(null,'pending','new@',1)
 where workspace_id=wid and invited_at is not null;
 if exists(select from public.platform_pending_invitations(wid,'expired','new@',1)) then raise exception 'stage filter'; end if;
 perform set_config('request.jwt.claim.sub','e1000000-0000-4000-8000-000000000002',true);
 if exists(select from public.platform_pending_invitations(null,'all','',1)) then raise exception 'Member saw directory'; end if;
 begin
   perform public.manage_pending_invitation(wid,target_id,expiry,'cancel');
   raise exception 'Member deleted invitation';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',actor::text,true);
 fresh:=public.manage_pending_invitation(wid,target_id,expiry,'resend');
 if original_code=fresh or not public.enqueue_staff_invitation_delivery(wid,fresh,repeat('Z',123))
   or public.enqueue_staff_invitation_delivery(wid,fresh,repeat('Z',123)) then raise exception 'Delivery mismatch'; end if;
 begin
   perform public.manage_pending_invitation(wid,target_id,expiry,'cancel');
   raise exception 'Stale expiry accepted';
 exception when sqlstate 'PT409' then null; end;
 select expires_at into strict expiry from public.platform_pending_invitations(wid,'all','new@',1);
 perform public.manage_pending_invitation(wid,target_id,expiry,'cancel');
 if exists(select from public.platform_pending_invitations(null,'all','new@',1)) then raise exception 'Still pending'; end if;
 if not exists(select from public.staff_invitation_lifecycle(wid) where email='new@delivery-fixture.test' and status='cancelled')
   then raise exception 'Lifecycle history lost'; end if;
end $$;

do $$
declare
 wid uuid:='e3000000-0000-4000-8000-000000000001';
 requested jsonb;
begin
 perform public.issue_staff_invitation(wid,'bulk1@delivery-fixture.test','member',null,'Person 1','',null,false);
 perform public.issue_staff_invitation(wid,'bulk2@delivery-fixture.test','member',null,'Person 2','',null,false);
 select jsonb_agg(jsonb_build_object('wid',workspace_id,'target',invitation_id,'expiry',expires_at) order by invitation_id)
 into requested from public.platform_pending_invitations(wid,'all','bulk',1);
 if jsonb_array_length(requested) is distinct from 2 then raise exception 'Bulk setup failed'; end if;
 begin
   perform public.cancel_pending_invitations(jsonb_set(requested,'{1,expiry}',to_jsonb(now())));
   raise exception 'Stale batch accepted';
 exception when sqlstate 'PT409' then null; end;
 begin
   perform public.cancel_pending_invitations(requested||requested);
   raise exception 'Duplicate batch accepted';
 exception when check_violation then null; end;
 perform set_config('request.jwt.claim.sub','e1000000-0000-4000-8000-000000000002',true);
 begin
   perform public.cancel_pending_invitations(requested);
   raise exception 'Member deleted invitations';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub','e1000000-0000-4000-8000-000000000001',true);
 if (select count(*) from public.platform_pending_invitations(wid,'all','bulk',1))<>2
   then raise exception 'Rejected batch partially cancelled'; end if;
 if public.cancel_pending_invitations(requested) is distinct from 2 then raise exception 'Wrong batch count'; end if;
 if exists(select from public.platform_pending_invitations(wid,'all','bulk',1)) then raise exception 'Still pending'; end if;
end $$;
reset role;
do $$ begin
 if not exists(select from private.workspace_invites where cancelled_at is not null and email='new@delivery-fixture.test'
   and cancelled_by='e1000000-0000-4000-8000-000000000001') then raise exception 'Cancellation actor lost'; end if;
end $$;
-- An account that was started and not finished: only the person who started it can take it back, and nobody else locks its row.
reset role;
do $$
declare
 boss uuid:='e1000000-0000-4000-8000-000000000001'; other uuid:='e1000000-0000-4000-8000-000000000002';
 started uuid:='e1000000-0000-4000-8000-000000000003'; ticket uuid:=gen_random_uuid(); row_lock text;
begin
 insert into auth.users(id,email,email_confirmed_at,raw_app_meta_data) values(started,'started@delivery-fixture.test',now(),
  jsonb_build_object('portal_account_creation',jsonb_build_object('actor',boss,'ticket',ticket)));
 update private.account_approvals set approved_at=null where user_id=started;
 select xmax::text into row_lock from auth.users where id=started;
 perform set_config('request.jwt.claim.sub',other::text,true);
 -- The inner block has its own transaction number, so a new lock shows on the row.
 begin
  if public.cancel_platform_user_creation(started,ticket) then raise exception 'Someone else cancelled the account'; end if;
 exception when division_by_zero then null; end;
 perform set_config('request.jwt.claim.sub',boss::text,true);
 if public.cancel_platform_user_creation(started,gen_random_uuid()) then raise exception 'A wrong ticket cancelled the account'; end if;
 if (select xmax::text from auth.users where id=started)<>row_lock then raise exception 'A refused request locked the account'; end if;
 if not public.cancel_platform_user_creation(started,ticket) then raise exception 'The person who started it could not cancel'; end if;
 if exists(select from auth.users where id=started) then raise exception 'The started account stayed'; end if;
end $$;
rollback;
