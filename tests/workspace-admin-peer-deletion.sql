begin;

insert into auth.users(id,email,email_confirmed_at)
select ('dd010000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid, 'account-'||n||'@peer-delete.test',now()
from generate_series(1,6) n;
update private.account_approvals set approved_at=now() where user_id::text like 'dd010000-%';
insert into private.platform_administrators(user_id) values('dd010000-0000-4000-8000-000000000005');
insert into public.organizations(id,name) values
 ('dd020000-0000-4000-8000-000000000001','Peer deletion'),
 ('dd020000-0000-4000-8000-000000000002','Other organization');
insert into public.workspaces(id,organization_id,name) values
 ('dd030000-0000-4000-8000-000000000001','dd020000-0000-4000-8000-000000000001','Peer deletion'),
 ('dd030000-0000-4000-8000-000000000002','dd020000-0000-4000-8000-000000000002','Other workspace');
insert into public.workspace_members(workspace_id,user_id,role)
select 'dd030000-0000-4000-8000-000000000001',('dd010000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,role
from unnest(array['admin','admin','admin','md','admin','owner']) with ordinality as roles(role,n);
insert into public.workspace_members(workspace_id,user_id,role)
values('dd030000-0000-4000-8000-000000000002','dd010000-0000-4000-8000-000000000003','member');

set local role authenticated;
set local request.jwt.claim.sub='dd010000-0000-4000-8000-000000000001';
do $$
declare
  wid uuid:='dd030000-0000-4000-8000-000000000001';
  peer uuid:='dd010000-0000-4000-8000-000000000002';
  protected uuid;
begin
  if exists(select 1 from public.platform_user_accounts(wid)
    where member_id in (auth.uid(),peer,'dd010000-0000-4000-8000-000000000003','dd010000-0000-4000-8000-000000000004',
      'dd010000-0000-4000-8000-000000000005','dd010000-0000-4000-8000-000000000006') and deletable)
    then raise exception 'Manage Users exposed deletion for a protected account'; end if;
  foreach protected in array array[auth.uid(),peer,'dd010000-0000-4000-8000-000000000004'::uuid,
    'dd010000-0000-4000-8000-000000000005'::uuid,'dd010000-0000-4000-8000-000000000006'::uuid] loop
    begin
      perform public.delete_platform_user(wid,protected,'account-'||right(protected::text,1)||'@peer-delete.test');
      raise exception 'Admin deleted a protected account';
    exception when insufficient_privilege or sqlstate 'PT409' then null; end;
  end loop;
  -- The Owner may, with the right email and only when nothing in another workspace would go too.
  perform set_config('request.jwt.claim.sub','dd010000-0000-4000-8000-000000000006',true);
  begin
    perform public.delete_staff_account(wid,'dd010000-0000-4000-8000-000000000003','account-3@peer-delete.test');
    raise exception 'Owner deleted an account with another workspace';
  exception when sqlstate 'PT403' then null; end;
  begin
    perform public.delete_staff_account(wid,peer,'wrong@peer-delete.test');
    raise exception 'Owner deleted an account using the wrong email';
  exception when check_violation then null; end;
  perform public.delete_staff_account(wid,peer,'account-2@peer-delete.test');
end $$;
reset role;

do $$ begin
  if exists(select 1 from auth.users where id='dd010000-0000-4000-8000-000000000002')
    or (select count(*) from auth.users where id::text like 'dd010000-%')<>5
    or not exists(select 1 from private.user_events where event_code='account_deleted'
      and actor_id='dd010000-0000-4000-8000-000000000006' and subject_id='dd010000-0000-4000-8000-000000000002')
    then raise exception 'Peer deletion did not preserve and audit the expected records'; end if;
end $$;
rollback;
