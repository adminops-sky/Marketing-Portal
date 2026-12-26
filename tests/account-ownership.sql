-- Nobody but the mailbox owner may hold an account's password.
begin;
insert into auth.users(id,email,email_confirmed_at) values
 ('91000000-0000-4000-8000-000000000001','super@ownership.test',now()),
 ('91000000-0000-4000-8000-000000000002','admin@ownership.test',now()),
 ('91000000-0000-4000-8000-000000000003','squatted@ownership.test',null),
 ('91000000-0000-4000-8000-000000000004','member@ownership.test',now());
update auth.users set encrypted_password='chosen-by-someone' where email like '%@ownership.test';
update private.account_approvals set approved_at=now() where user_id in (select id from auth.users where email like '%@ownership.test');
insert into private.platform_administrators(user_id) values('91000000-0000-4000-8000-000000000001');
insert into public.organizations(id,name) values('92000000-0000-4000-8000-000000000001','Ownership fixture');
insert into public.workspaces(id,organization_id,name) values('93000000-0000-4000-8000-000000000001','92000000-0000-4000-8000-000000000001','Ownership workspace');
insert into public.workspace_members(workspace_id,user_id,role) values
 ('93000000-0000-4000-8000-000000000001','91000000-0000-4000-8000-000000000002','admin');

set local role authenticated;
do $$ declare wid uuid:='93000000-0000-4000-8000-000000000001'; begin
  perform set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000002',true);
  begin
    perform public.prepare_platform_user_creation(wid,'member',null);
    raise exception 'A workspace Admin could create an account with a password they chose';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000001',true);
  perform public.prepare_platform_user_creation(wid,'member',null);
  begin
    perform public.take_password_budget(wid,1000000);
    raise exception 'A signed-in account could spend the password budget';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

update auth.users set invited_at=now() where email in ('squatted@ownership.test','member@ownership.test');
do $$ begin
  if (select encrypted_password from auth.users where email='squatted@ownership.test') is distinct from '' then
    raise exception 'An invitation kept the password of an unconfirmed registration'; end if;
  if (select encrypted_password from auth.users where email='member@ownership.test') is distinct from 'chosen-by-someone' then
    raise exception 'An invitation removed the password of a confirmed account'; end if;
end $$;
-- The invited person confirms the address and must now choose a password. Saving it is not undone.
update auth.users set email_confirmed_at=now() where email='squatted@ownership.test';
set local role authenticated;
do $$ begin
  perform set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000003',true);
  if public.my_account_approval() is distinct from 'password-required' then raise exception 'Password setup was skipped'; end if;
end $$;
reset role;
update auth.users set encrypted_password='chosen-by-owner' where email='squatted@ownership.test';
do $$ begin
  if (select encrypted_password from auth.users where email='squatted@ownership.test')<>'chosen-by-owner' then raise exception 'Password was not kept'; end if;
end $$;

set local role service_role;
do $$ declare office uuid:='94000000-0000-4000-8000-000000000001'; person uuid:='94000000-0000-4000-8000-000000000002'; begin
  for n in 1..11 loop
    if public.take_password_budget(person) is distinct from (n<=10) then raise exception 'Account limit changed at %',n; end if;
    if not public.take_password_budget(office,100) then raise exception 'Network limit reached too early'; end if;
  end loop;
end $$;
rollback;
