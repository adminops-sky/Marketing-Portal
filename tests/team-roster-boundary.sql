-- Run against an isolated migrated database, using the real authenticated role.
begin;
insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data)
select ('d1000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'roster-'||n||'@fixture.test',now(),
  jsonb_build_object('avatar_revision','dde00000-1111-4222-8333-012345678901')
from generate_series(1,9) n;
update private.account_approvals set approved_at=now()
where user_id::text like 'd1000000-%' and user_id::text not like '%000009';
insert into public.organizations(id,name) values('d2000000-0000-4000-8000-000000000001','Roster test');
insert into public.workspaces(id,organization_id,name) values
  ('d3000000-0000-4000-8000-000000000001','d2000000-0000-4000-8000-000000000001','Roster test'),
  ('d3000000-0000-4000-8000-000000000002','d2000000-0000-4000-8000-000000000001','Foreign roster');
insert into public.workspace_members(workspace_id,user_id,role)
select ('d3000000-0000-4000-8000-00000000000'||case when n=8 then 2 else 1 end)::uuid,
  ('d1000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
  case when n=1 then 'admin' when n in (2,3) then 'manager' when n=5 then 'viewer' else 'member' end
from generate_series(1,9) n;
insert into private.workspace_staff_settings(workspace_id,user_id,reports_to) values
  ('d3000000-0000-4000-8000-000000000001','d1000000-0000-4000-8000-000000000004','d1000000-0000-4000-8000-000000000002'),
  ('d3000000-0000-4000-8000-000000000001','d1000000-0000-4000-8000-000000000005','d1000000-0000-4000-8000-000000000002'),
  ('d3000000-0000-4000-8000-000000000001','d1000000-0000-4000-8000-000000000006','d1000000-0000-4000-8000-000000000003');

set local role authenticated;
do $$
declare
  wid uuid := 'd3000000-0000-4000-8000-000000000001';
  other uuid := 'd3000000-0000-4000-8000-000000000002';
  teammate uuid := 'd1000000-0000-4000-8000-000000000005';
  outsider uuid := 'd1000000-0000-4000-8000-000000000006';
begin
  perform set_config('request.jwt.claim.sub','d1000000-0000-4000-8000-000000000004',true);
  if exists(select 1 from public.workspace_directory(wid) where member_id=outsider)
    then raise exception 'Legacy Team RPC returned a contact outside the assigned team'; end if;
  if (select count(*) from public.workspace_team_directory(wid))<>3
    or not exists(select 1 from public.workspace_team_directory(wid) where member_id=teammate)
    then raise exception 'Member roster did not include exactly the assigned team'; end if;
  if exists(select 1 from public.workspace_members where workspace_id=wid and user_id=outsider)
    or exists(select 1 from public.workspace_people(wid) where member_id=outsider)
    or exists(select 1 from public.workspace_avatar_photos(wid,array[outsider]))
    or exists(select 1 from public.workspace_member_profiles(wid,array[outsider]) where email is not null)
    or exists(select 1 from public.workspace_team_directory(other))
    then raise exception 'An alternate roster path returned an unrelated member'; end if;
  perform set_config('request.jwt.claim.sub','d1000000-0000-4000-8000-000000000007',true);
  if exists(select 1 from public.workspace_team_directory(wid))
    then raise exception 'A member without an assigned team received a roster'; end if;
  perform set_config('request.jwt.claim.sub','d1000000-0000-4000-8000-000000000002',true);
  if exists(select 1 from public.workspace_team_directory(wid) where member_id=outsider)
    then raise exception 'Manager roster included a different assigned team'; end if;
  perform set_config('request.jwt.claim.sub','d1000000-0000-4000-8000-000000000001',true);
  if not exists(select 1 from public.workspace_team_directory(wid) where member_id=outsider)
    or exists(select 1 from public.workspace_team_directory(wid) where member_id='d1000000-0000-4000-8000-000000000009')
    then raise exception 'Admin roster scope was incorrect'; end if;
end $$;
rollback;
