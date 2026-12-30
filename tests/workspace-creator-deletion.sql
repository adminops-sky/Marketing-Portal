-- Creation evidence, current authority and the exact target must all agree.
begin;
insert into auth.users(id,email,email_confirmed_at) values
 ('a1111111-1111-4111-8111-111111111111','creator@example.test',now()),
 ('a2222222-2222-4222-8222-222222222222','other-admin@example.test',now());
update private.account_approvals set approved_at=now() where user_id in
 ('a1111111-1111-4111-8111-111111111111','a2222222-2222-4222-8222-222222222222');
insert into public.organizations(id,name) values ('a3333333-3333-4333-8333-333333333333','Access');
insert into public.workspaces(id,organization_id,name)
 values('a4444444-4444-4444-8444-444444444444','a3333333-3333-4333-8333-333333333333','Original');
insert into public.workspace_members(workspace_id,user_id,role)
 values('a4444444-4444-4444-8444-444444444444','a1111111-1111-4111-8111-111111111111','admin');
set local request.jwt.claim.sub='a1111111-1111-4111-8111-111111111111';
set local role authenticated;
select set_config('test.target',public.create_workspace('Creator test')::text,true);
reset role;
insert into public.workspace_members(workspace_id,user_id,role)
 values(current_setting('test.target')::uuid,'a2222222-2222-4222-8222-222222222222','admin');
update public.workspace_members set role='admin' where workspace_id=current_setting('test.target')::uuid;
set local role authenticated;
do $$
declare wid uuid:=current_setting('test.target')::uuid;
begin
  if has_table_privilege('authenticated','private.workspace_creators','INSERT,UPDATE,DELETE,SELECT')
    or has_function_privilege('anon','public.can_delete_workspace(uuid)','execute')
    then raise exception 'Creator evidence or permission RPC exposed'; end if;
  if (public.portal_shell_context(wid)->>'can_delete')::boolean is not true then raise exception 'Creator action unavailable'; end if;
  perform set_config('request.jwt.claims','{"client_id":"fixture-client"}',true);
  begin
    perform public.delete_workspace(wid,'Creator test');
    raise exception 'OAuth deletion allowed';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims','{}',true);
  if public.can_delete_workspace(wid) is not true then raise exception 'Creator admin denied'; end if;
  if public.can_delete_workspace('a4444444-4444-4444-8444-444444444444') then raise exception 'Unknown creator allowed'; end if;
  begin
    perform public.delete_workspace(wid,'Wrong name');
    raise exception 'Incorrect confirmation accepted';
  exception when check_violation then null; end;
  perform set_config('request.jwt.claim.sub','a2222222-2222-4222-8222-222222222222',true);
  if public.can_delete_workspace(wid) then raise exception 'Other admin allowed'; end if;
  begin
    perform public.delete_workspace(wid,'Creator test');
    raise exception 'Other admin deleted workspace';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
set local request.jwt.claim.sub='a1111111-1111-4111-8111-111111111111';
update public.workspace_members set role='member' where workspace_id=current_setting('test.target')::uuid and user_id=auth.uid();
set local role authenticated;
do $$
begin
  perform public.delete_workspace(current_setting('test.target')::uuid,'Creator test');
  raise exception 'Demoted creator allowed';
exception when insufficient_privilege then null; end $$;
reset role;
update public.workspace_members set role='admin' where workspace_id=current_setting('test.target')::uuid and user_id=auth.uid();
set local role authenticated;
select public.delete_workspace(current_setting('test.target')::uuid,'Creator test');
select set_config('test.demo',public.create_demo_workspace()::text,true);
reset role;
insert into public.workspace_members(workspace_id,user_id,role)
 values(current_setting('test.demo')::uuid,'a2222222-2222-4222-8222-222222222222','member');
set local role authenticated;
do $$
declare wid uuid:=current_setting('test.demo')::uuid;
begin
  perform public.delete_workspace(wid,(select name from public.workspaces where id=wid));
  raise exception 'Regular deletion bypassed demo member protection';
exception when insufficient_privilege then null; end $$;
reset role;
delete from public.workspace_members where workspace_id=current_setting('test.demo')::uuid
 and user_id='a2222222-2222-4222-8222-222222222222';
set local role authenticated;
select public.remove_demo_workspace();
reset role;
do $$ begin
  if exists(select from public.workspaces where id=current_setting('test.target')::uuid)
    or exists(select from private.workspace_demos where user_id=auth.uid())
    or not exists(select from public.workspaces where id='a4444444-4444-4444-8444-444444444444')
    then raise exception 'Unexpected deletion result'; end if;
end $$;
-- The own demo does not stop somebody from deleting their account, and goes with it.
set local role authenticated;
select set_config('test.demo',public.create_demo_workspace()::text,true);
do $$ begin
  begin
    perform public.delete_my_account('wrong@example.test');
    raise exception 'Wrong email accepted';
  exception when check_violation then null; end;
  if public.my_demo_workspace() is null then raise exception 'The demo went although the account stayed'; end if;
  perform public.delete_my_account('creator@example.test');
end $$;
reset role;
do $$ begin
  if exists(select 1 from auth.users where id='a1111111-1111-4111-8111-111111111111')
    or exists(select 1 from public.workspaces where id=current_setting('test.demo')::uuid)
    or not exists(select 1 from public.workspaces where id='a4444444-4444-4444-8444-444444444444')
    then raise exception 'The account and its demo were not deleted together'; end if;
end $$;
rollback;
