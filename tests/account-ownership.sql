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

-- Whoever registered an address first must not keep a password on it once its owner confirms the email.
insert into auth.users(id,email,encrypted_password,created_at) values
 ('91000000-0000-4000-8000-000000000005','code@ownership.test','chosen-by-someone',now()-interval '1 minute'),
 ('91000000-0000-4000-8000-000000000006','uninvited@ownership.test','chosen-by-someone',now()-interval '1 minute'),
 ('91000000-0000-4000-8000-000000000007','created@ownership.test','given',now());
insert into private.workspace_invites(workspace_id,digest,email,display_name,member_role,invited_by,expires_at)
  select '93000000-0000-4000-8000-000000000001',sha256(convert_to(repeat(d,64),'UTF8')),e,'Invited','member','91000000-0000-4000-8000-000000000001',now()+interval '1 hour'
  from (values('b','code@ownership.test'),('c','created@ownership.test')) v(d,e);
update auth.users set email_confirmed_at=now() where email in ('code@ownership.test','uninvited@ownership.test','created@ownership.test');
do $$ begin
  if (select string_agg(coalesce(nullif(encrypted_password,''),'none'),',' order by id) from auth.users
    where email in ('code@ownership.test','uninvited@ownership.test','created@ownership.test')) is distinct from 'none,none,given'
    then raise exception 'Confirming an address must drop only a password chosen before it'; end if;
end $$;
set local role authenticated;
do $$ begin
  perform set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000005',true);
  if public.my_account_approval() is distinct from 'password-required' then raise exception 'Password setup was skipped for a private code'; end if;
  perform set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000006',true);
  if public.my_account_approval() is distinct from 'password-required' then raise exception 'Password setup was skipped for a registration'; end if;
  perform set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000005',true);
  begin
    perform public.redeem_workspace_invite(repeat('b',64));
    raise exception 'Joined with a private code before choosing a password';
  exception when sqlstate 'PT422' then null; end;
end $$;
reset role;
update auth.users set encrypted_password='chosen-by-owner' where email='code@ownership.test';
set local role authenticated;
do $$ begin
  if public.redeem_workspace_invite(repeat('b',64)) is distinct from '93000000-0000-4000-8000-000000000001'::uuid
    then raise exception 'The invited person could not join after choosing a password'; end if;
end $$;
reset role;

-- An account cannot move itself to another address. The dashboard writes the address directly.
do $$ begin
  begin
    update auth.users set email_change='newly-invited@ownership.test' where email='member@ownership.test';
    raise exception 'An account could ask for another address';
  exception when insufficient_privilege then null; end;
  update auth.users set email_change='' where email='member@ownership.test';
  -- Supabase fills this field when an administrator soft-deletes an account.
  update auth.users set email_change='hash',deleted_at=now() where email='uninvited@ownership.test';
  update auth.users set email='renamed@ownership.test' where email='member@ownership.test';
  if not exists(select 1 from auth.users where email='renamed@ownership.test') then raise exception 'An administrator could not change an address'; end if;
end $$;

set local role service_role;
do $$ declare office uuid:='94000000-0000-4000-8000-000000000001'; person uuid:='94000000-0000-4000-8000-000000000002'; begin
  for n in 1..11 loop
    if public.take_password_budget(person) is distinct from (n<=10) then raise exception 'Account limit changed at %',n; end if;
    if not public.take_password_budget(office,100) then raise exception 'Network limit reached too early'; end if;
  end loop;
end $$;
rollback;
