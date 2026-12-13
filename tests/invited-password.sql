begin;
do $$ begin
  if exists(select 1 from pg_tables t where t.schemaname='public' and has_table_privilege('authenticated',format('%I.%I',t.schemaname,t.tablename),'select')
    and (not t.rowsecurity or not exists(select 1 from pg_policies p where p.schemaname=t.schemaname and p.tablename=t.tablename
      and p.policyname='require_approved_account' and p.permissive='RESTRICTIVE')))
    then raise exception 'Readable table lacks the account approval policy'; end if;
end $$;
insert into auth.users(id,email,email_confirmed_at,invited_at,encrypted_password) values
 ('84000000-0000-4000-8000-000000000001','invited@fixture.test',now(),now(),''),
 ('84000000-0000-4000-8000-000000000002','existing@fixture.test',now(),null,null);
update private.account_approvals set approved_at=now()
  where user_id in ('84000000-0000-4000-8000-000000000001','84000000-0000-4000-8000-000000000002');
set local role authenticated;
set local request.jwt.claim.sub='84000000-0000-4000-8000-000000000001';
set local request.path='/rpc/portal_entry_workspace';
do $$ begin
  if public.my_account_approval() is distinct from 'password-required' or private.current_account_is_approved()
    then raise exception 'Approval bypassed invitation setup'; end if;
  begin
    perform public.check_account_approval_request();
    raise exception 'Workspace RPC allowed before password setup';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
update auth.users set encrypted_password='fixture' where id='84000000-0000-4000-8000-000000000001';
set local role authenticated;
do $$ begin
  perform public.check_account_approval_request();
  if public.my_account_approval() is distinct from 'approved' then raise exception 'Setup still required after password saved'; end if;
  perform set_config('request.jwt.claim.sub','84000000-0000-4000-8000-000000000002',true);
  if public.my_account_approval() is distinct from 'approved' then raise exception 'Existing account was blocked'; end if;
end $$;
rollback;
