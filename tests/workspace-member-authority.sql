begin;
insert into auth.users(id,email,email_confirmed_at)
 select ('91000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'scope-'||n||'@fixture.test',now() from generate_series(1,10) n;
insert into auth.users(id,email,email_confirmed_at,encrypted_password)
 values('91000000-0000-4000-8000-000000000011','admin@fixture.test',now(),'fixture');
update private.account_approvals set approved_at=now() where user_id::text like '91000000-0000-4000-8000-%';
insert into private.platform_administrators(user_id) select id from auth.users where email in ('scope-1@fixture.test','scope-2@fixture.test');
insert into public.organizations(id,name) values('92000000-0000-4000-8000-000000000001','Authority');
insert into public.workspaces(id,organization_id,name) values
 ('93000000-0000-4000-8000-000000000001','92000000-0000-4000-8000-000000000001','Authority'),
 ('93000000-0000-4000-8000-000000000002','92000000-0000-4000-8000-000000000001','Other');
insert into public.workspace_departments(workspace_id,code,name)
 values('93000000-0000-4000-8000-000000000001','QA','Quality');
insert into public.workspace_members(workspace_id,user_id,role)
 select '93000000-0000-4000-8000-000000000001',('91000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,r
 from unnest(array['member','member','owner','owner','admin','admin','md','md','lead','member']) with ordinality as persons(r,n);
insert into public.workspace_members(workspace_id,user_id,role)
 values('93000000-0000-4000-8000-000000000002','91000000-0000-4000-8000-000000000006','admin');
set local role authenticated;
do $$
declare
  wid uuid:='93000000-0000-4000-8000-000000000001';
  u uuid[]:=array(select ('91000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid from generate_series(1,10) n);
  code text; expiry timestamptz; x int; y int;
begin
  foreach x in array array[1,3,5,7,9] loop
    perform set_config('request.jwt.claim.sub',u[x]::text,true);
    foreach y in array array[1,3,5,7,9,10] loop
      begin
        perform public.remove_workspace_staff(wid,u[y]);
        if x>=y or x=9 or (x=5 and y=7) then raise exception 'Removal allowed for % -> %',x,y; end if;
        raise sqlstate 'PT499';
      exception when sqlstate 'PT499' then null;
        when insufficient_privilege then if x<y and x<>9 and not (x=5 and y=7) then raise; end if;
      end;
    end loop;
  end loop;
  perform set_config('request.jwt.claim.sub',u[9]::text,true);
  begin
    perform public.issue_staff_invitation(wid,'forbidden@fixture.test','member',null,'','',null,false);
    raise exception 'Lead created invitation';
  exception when insufficient_privilege then null; end;
  -- Only an Owner or Super Admin adds an Admin or Managing director.
  foreach x in array array[5,7] loop
    perform set_config('request.jwt.claim.sub',u[x]::text,true);
    foreach code in array array['admin','md'] loop
      begin
        perform public.issue_staff_invitation(wid,'peer@fixture.test',code,null,'Peer','',null,false);
        raise exception 'Person % invited somebody as %',x,code;
      exception when insufficient_privilege then null; end;
    end loop;
  end loop;
  perform set_config('request.jwt.claim.sub',u[3]::text,true);
  code:=public.issue_staff_invitation(wid,'admin@fixture.test','admin','QA','Admin','',u[5],true);
  if length(code) is distinct from 64 then raise exception 'Invalid legacy Admin email invitation'; end if;
  select expires_at into strict expiry from public.staff_invitation_lifecycle(wid)
    where email='admin@fixture.test' and can_cancel and department_code is null;
  perform set_config('request.jwt.claim.sub',u[7]::text,true);
  begin
    perform public.cancel_staff_invitation(wid,'admin@fixture.test',expiry);
    raise exception 'MD revoked admin invite';
  exception when insufficient_privilege then null; end;
  begin
    perform public.issue_staff_invitation(wid,'admin@fixture.test','member',null,'','',null,false);
    raise exception 'MD replaced admin invite';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',u[3]::text,true);
  code:=public.issue_staff_invitation(wid,'md@fixture.test','md',null,'MD','',u[5],true);
  if length(code) is distinct from 64 then raise exception 'Invalid MD email'; end if;
  select expires_at into strict expiry from public.staff_invitation_lifecycle(wid) where email='md@fixture.test' and can_cancel;
  perform set_config('request.jwt.claim.sub',u[5]::text,true);
  begin
    perform public.cancel_staff_invitation(wid,'md@fixture.test',expiry);
    raise exception 'Admin revoked the invitation of a Managing director';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',u[3]::text,true);
  perform public.cancel_staff_invitation(wid,'md@fixture.test',expiry);
  if exists(select 1 from public.staff_invitation_lifecycle(wid) where email='md@fixture.test' and status='pending') then raise exception 'Revoked invite still usable'; end if;
  code:=public.issue_staff_invitation(wid,'admin@fixture.test','admin','QA','Admin','',u[5],false);
  perform set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000011',true);
  if public.redeem_workspace_invite(code) is distinct from wid then raise exception 'Admin could not join'; end if;
  if not exists(select 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=auth.uid()
    and m.role='admin' and m.department_code is null) then raise exception 'Legacy Admin code did not redeem without a department'; end if;
  begin
    perform public.redeem_workspace_invite(code);
    raise exception 'Invitation reused';
  exception when insufficient_privilege then null; end;
  foreach x in array array[1,3,5,7] loop
    perform set_config('request.jwt.claim.sub',u[least(x,3)]::text,true);
    perform public.remove_workspace_staff(wid,u[x+1]);
  end loop;
  perform set_config('request.jwt.claim.sub',u[1]::text,true);
  begin
    perform public.remove_workspace_staff(wid,u[3]);
    raise exception 'Sole workspace owner removed';
  exception when sqlstate 'PT412' then null; end;
  perform set_config('request.jwt.claim.sub',u[5]::text,true);
  begin
    perform public.remove_workspace_access(wid,u[3],u[10]);
    raise exception 'Workspace Admin transferred ownership';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',u[1]::text,true);
  perform public.remove_workspace_access(wid,u[3],u[10]);
  if not exists(select 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=u[10] and m.role='owner')
    or exists(select 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=u[3])
    then raise exception 'Ownership did not move with the scoped removal'; end if;
  begin
    perform public.remove_workspace_access(wid,u[1],u[10]);
    raise exception 'Super Admin removed their own membership';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$ begin
 if (select count(*) from auth.users where email like 'scope-%@fixture.test')<>10
   or not exists(select 1 from public.workspace_members where workspace_id='93000000-0000-4000-8000-000000000002' and role='admin')
   or not exists(select 1 from private.platform_administrators where user_id='91000000-0000-4000-8000-000000000002')
   or exists(select 1 from public.workspace_members where workspace_id='93000000-0000-4000-8000-000000000001'
      and right(user_id::text,1) in ('2','4','6','8'))
 then raise exception 'Removal affected protected data or missed a peer'; end if;
 if not exists(select 1 from private.user_events e where e.event_code='staff_removed'
   and e.workspace_id='93000000-0000-4000-8000-000000000001'
   and e.subject_id='91000000-0000-4000-8000-000000000003'
   and e.actor_id='91000000-0000-4000-8000-000000000001') then raise exception 'Removal audit missing'; end if;
end $$;
rollback;
