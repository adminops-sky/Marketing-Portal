-- Who manages whom, resending by a second manager, and a personal block against "Allow" on the role.
begin;
insert into auth.users(id,email,email_confirmed_at)
 select ('ae000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,r||'@rules.test',now()
 from unnest(array['super','owner','admin','md','lead','member','other','invited']) with ordinality p(r,n);
update private.account_approvals set approved_at=now() where user_id::text like 'ae000000-%' and user_id::text not like '%8';
insert into private.platform_administrators(user_id) values('ae000000-0000-4000-8000-000000000001');
insert into public.organizations(id,name) values('ae100000-0000-4000-8000-000000000001','Rules');
insert into public.workspaces(id,organization_id,name) select ('ae200000-0000-4000-8000-00000000000'||n)::uuid,'ae100000-0000-4000-8000-000000000001','Rules '||n from generate_series(1,2) n;
insert into public.workspace_members(workspace_id,user_id,role) select 'ae200000-0000-4000-8000-000000000001',('ae000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,r
 from unnest(array[null,'owner','admin','md','lead','member','admin']) with ordinality p(r,n) where r is not null;
insert into public.workspace_members(workspace_id,user_id,role) values
 ('ae200000-0000-4000-8000-000000000002','ae000000-0000-4000-8000-000000000002','owner'),
 ('ae200000-0000-4000-8000-000000000002','ae000000-0000-4000-8000-000000000003','admin'),
 ('ae200000-0000-4000-8000-000000000002','ae000000-0000-4000-8000-000000000004','md');
create function pg_temp.sign_in(n int) returns void language sql as $$ select set_config('request.jwt.claim.sub','ae000000-0000-4000-8000-'||lpad(n::text,12,'0'),true) $$;
grant execute on function pg_temp.sign_in(int) to authenticated;

-- Moving and deleting: the Owner may, a Managing director may not, and an Admin stays below other Admins.
set local role authenticated;
do $$ declare one uuid:='ae200000-0000-4000-8000-000000000001'; two uuid:='ae200000-0000-4000-8000-000000000002';
  lead uuid:='ae000000-0000-4000-8000-000000000005'; peer uuid:='ae000000-0000-4000-8000-000000000007'; step record; begin
  for step in select * from (values(2,lead,true),(2,peer,true),(3,lead,true),(3,peer,false),(4,lead,false)) v(actor,target,allowed) loop
    perform pg_temp.sign_in(step.actor);
    begin
      perform public.move_workspace_member(one,step.target,two); raise sqlstate 'PT499';
    exception when sqlstate 'PT499' then if not step.allowed then raise exception 'Person % moved %',step.actor,step.target; end if;
      when insufficient_privilege then if step.allowed then raise; end if; end;
    begin
      perform public.delete_staff_account(one,step.target,case step.target when lead then 'lead@rules.test' else 'other@rules.test' end); raise sqlstate 'PT499';
    exception when sqlstate 'PT499' then if not step.allowed then raise exception 'Person % deleted %',step.actor,step.target; end if;
      when insufficient_privilege then if step.allowed then raise; end if; end;
  end loop;
  perform pg_temp.sign_in(4);
  if exists(select from public.member_move_destinations(one)) then raise exception 'A Managing director was offered a move'; end if;
  perform pg_temp.sign_in(3);
  if not exists(select from public.member_move_destinations(one) where id=two) then raise exception 'An Admin of both workspaces was offered no move'; end if;
end $$;
reset role;
insert into private.workspace_demos(user_id,workspace_id) values('ae000000-0000-4000-8000-000000000003','ae200000-0000-4000-8000-000000000002');
set local role authenticated;
do $$ declare one uuid:='ae200000-0000-4000-8000-000000000001'; two uuid:='ae200000-0000-4000-8000-000000000002'; begin
  if exists(select from public.member_move_destinations(one) where id=two) then raise exception 'A demo workspace was offered for a move'; end if;
  begin
    perform public.move_workspace_member(one,'ae000000-0000-4000-8000-000000000005',two);
    raise exception 'Somebody was moved into a demo workspace';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
delete from private.workspace_demos where user_id='ae000000-0000-4000-8000-000000000003';

-- An invitation from the Admin, sent again by the Owner, reaches the person, who joins without a second approval.
do $$ declare wid uuid:='ae200000-0000-4000-8000-000000000001'; target uuid; expiry timestamptz; code text; begin
  perform pg_temp.sign_in(3);
  perform public.issue_staff_invitation(wid,'invited@rules.test','member',null,'Invited','',null,false);
  perform pg_temp.sign_in(7);
  select invitation_id,expires_at into strict target,expiry from public.platform_pending_invitations(wid,'pending','invited@',1) where can_resend;
  code:=public.manage_pending_invitation(wid,target,expiry,'resend');
  if public.enqueue_staff_invitation_delivery(wid,code,repeat('A',123)) is not true then raise exception 'Resend was not queued'; end if;
  perform set_config('tests.code',code,true);
end $$;
reset role;
do $$ begin
  if (select count(*) from public.claim_staff_invitation_deliveries() where recipient='invited@rules.test')<>1
    then raise exception 'The email of a second manager was not sent'; end if;
end $$;
-- Somebody who lost the right to invite no longer sends anything.
update private.staff_invitation_deliveries set status='queued',sealed_code=repeat('A',123),lease=null,due_at=now() where sealed_code is not null;
update public.workspace_members set role='member' where user_id='ae000000-0000-4000-8000-000000000007';
do $$ begin
  if exists(select from public.claim_staff_invitation_deliveries() where recipient is not null) then raise exception 'A former Admin still sent an invitation'; end if;
end $$;
set local role authenticated;
do $$ begin
  perform pg_temp.sign_in(8);
  if public.redeem_workspace_invite(current_setting('tests.code')) is distinct from 'ae200000-0000-4000-8000-000000000001'::uuid
    then raise exception 'The invited person could not join'; end if;
  if public.my_account_approval()<>'approved' then raise exception 'The invited person still waits for approval'; end if;
end $$;
reset role;
do $$ begin
  if (select approved_by from private.account_approvals where user_id='ae000000-0000-4000-8000-000000000008') is distinct from 'ae000000-0000-4000-8000-000000000003'
    then raise exception 'The approval does not name the inviter'; end if;
end $$;

-- A block for one person wins over "Allow" on the role. It limits an Admin to viewing.
set local role authenticated;
do $$ declare wid uuid:='ae200000-0000-4000-8000-000000000001'; person int; role_code text; begin
  foreach person in array array[5,3] loop
    role_code:=case person when 5 then 'lead' else 'admin' end;
    perform pg_temp.sign_in(1);
    perform public.save_staff_section_access(wid,('ae000000-0000-4000-8000-00000000000'||person)::uuid,'{"tasks":false}','{}');
    perform public.save_workspace_builtin_section_access(wid,role_code,'{"tasks":true}',false,'{}',public.read_workspace_builtin_permissions(wid,role_code));
    perform pg_temp.sign_in(person);
    if (select case when allowed then access_level else 'closed' end from public.workspace_feature_access(wid) where feature='tasks')
      is distinct from (case person when 5 then 'closed' else 'view' end)
      then raise exception 'The block of a % was ignored',role_code; end if;
  end loop;
  -- The reverse: a block on the role wins over "Allow" for one person. The page of that person shows this answer.
  foreach person in array array[5,3] loop
    role_code:=case person when 5 then 'lead' else 'admin' end;
    perform pg_temp.sign_in(1);
    perform public.save_staff_section_access(wid,('ae000000-0000-4000-8000-00000000000'||person)::uuid,'{"tasks":true}','{}');
    perform public.save_workspace_builtin_section_access(wid,role_code,'{"tasks":false}',false,'{}',public.read_workspace_builtin_permissions(wid,role_code));
    if (select a.override and a.default_level='full' and case person when 5 then not a.allowed else a.allowed and a.access_level='view' end
      from public.staff_section_access(wid,('ae000000-0000-4000-8000-00000000000'||person)::uuid) a where a.feature='tasks') is not true
      then raise exception 'The page of a % hides the block of the role',role_code; end if;
  end loop;
end $$;
rollback;
