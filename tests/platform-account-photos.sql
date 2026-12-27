-- Only a Super Admin whose account is active reads photos outside a workspace.
begin;
insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data)
select ('d5000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'photo-'||n||'@fixture.test',now(),
  jsonb_build_object('avatar_revision',case when n=4 then '../../secret' else 'dde00000-1111-4222-8333-012345678901' end,
    'avatar_format',case when n=2 then 'webp' else 'gif' end,'display_name','Not for this function')
from generate_series(1,5) n;
update private.account_approvals set approved_at=now()
where user_id::text like 'd5000000-%';
insert into private.platform_administrators(user_id) values
  ('d5000000-0000-4000-8000-000000000001'),('d5000000-0000-4000-8000-000000000005');
update auth.users set banned_until=now()+interval '1 day' where id='d5000000-0000-4000-8000-000000000005';
insert into public.organizations(id,name) values('d6000000-0000-4000-8000-000000000001','Photo test');
insert into public.workspaces(id,organization_id,name) values
  ('d7000000-0000-4000-8000-000000000001','d6000000-0000-4000-8000-000000000001','Photo test');
insert into public.workspace_members(workspace_id,user_id,role) values
  ('d7000000-0000-4000-8000-000000000001','d5000000-0000-4000-8000-000000000002','member'),
  ('d7000000-0000-4000-8000-000000000001','d5000000-0000-4000-8000-000000000003','admin');

set local role authenticated;
do $$
declare
  ids uuid[]:=array(select ('d5000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid from generate_series(1,5) n);
  found jsonb;
begin
  perform set_config('request.jwt.claim.sub',ids[1]::text,true);
  select jsonb_object_agg(member_id,avatar_format) into found from public.platform_avatar_photos(ids);
  if (select count(*) from jsonb_object_keys(found))<>4 or found ? ids[4]::text
    then raise exception 'A Super Admin did not get exactly the valid photos: %',found; end if;
  if found->>ids[2]::text<>'webp' or found->>ids[3]::text<>'jpg'
    then raise exception 'The photo format is wrong: %',found; end if;
  if exists(select 1 from public.platform_avatar_photos(ids||array(select gen_random_uuid() from generate_series(1,200))))
    then raise exception 'More than 200 accounts were read at once'; end if;
  -- A member, a workspace Admin, nobody, and a blocked Super Admin.
  for n in 2..5 loop
    perform set_config('request.jwt.claim.sub',case when n=4 then '' else ids[n]::text end,true);
    if exists(select 1 from public.platform_avatar_photos(ids))
      then raise exception 'Account % read photos without being a Super Admin',n; end if;
  end loop;
end $$;
reset role;
do $$ begin
  if has_function_privilege('anon','public.platform_avatar_photos(uuid[])','execute')
    or has_function_privilege('anon','private.platform_avatar_photos(uuid[])','execute')
    then raise exception 'Signed-out visitors can call the photo function'; end if;
end $$;
rollback;
