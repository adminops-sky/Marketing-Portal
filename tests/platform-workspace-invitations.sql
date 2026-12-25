-- Workspace picker and existing invitation authority on an isolated database.
begin;
create temporary table platform_invite_ids(name text primary key,id uuid default gen_random_uuid());
insert into platform_invite_ids(name) select unnest(array['org','managed','other','admin','super','viewer','manager','recipient']);
create function pg_temp.pi_id(key text) returns uuid language sql stable as $$
  select id from platform_invite_ids where name=key
$$;
grant select on platform_invite_ids to authenticated;
insert into auth.users(id,email,email_confirmed_at)
  select id,name||'@platform-invite.test',now() from platform_invite_ids where name not in ('org','managed','other');
update private.account_approvals set approved_at=now() where user_id in (select id from platform_invite_ids);
insert into private.platform_administrators(user_id) values(pg_temp.pi_id('super'));
insert into public.organizations(id,name) values(pg_temp.pi_id('org'),'Platform invite fixture');
insert into public.workspaces(id,name,organization_id)
  select id,name,pg_temp.pi_id('org') from platform_invite_ids where name in ('managed','other');
insert into public.workspace_departments(workspace_id,code,name) values(pg_temp.pi_id('managed'),'QA','Quality');
insert into public.workspace_members(workspace_id,user_id,role,department_code) values
  (pg_temp.pi_id('managed'),pg_temp.pi_id('admin'),'admin',null),
  (pg_temp.pi_id('managed'),pg_temp.pi_id('viewer'),'viewer',null),
  (pg_temp.pi_id('managed'),pg_temp.pi_id('manager'),'manager','QA'),
  (pg_temp.pi_id('other'),pg_temp.pi_id('recipient'),'viewer',null);

set local role authenticated;
do $$
declare managed uuid:=pg_temp.pi_id('managed'); other uuid:=pg_temp.pi_id('other'); code text;
begin
  perform set_config('request.jwt.claim.sub',pg_temp.pi_id('super')::text,true);
  if (select count(*) from public.platform_invitation_workspaces() where id in (managed,other))<>2
    then raise exception 'Super Admin did not receive both workspaces'; end if;
  if (select array_agg(id) from public.search_invitation_workspaces('',managed) where id in (managed,other)) is distinct from array[other]
    then raise exception 'Invitation picker did not advance past cursor'; end if;
  if (select array_agg(id) from public.search_invitation_workspaces('MANAG',null) where id in (managed,other)) is distinct from array[managed]
    then raise exception 'Invitation picker search failed'; end if;
  perform set_config('request.jwt.claim.sub',pg_temp.pi_id('viewer')::text,true);
  if exists(select from public.platform_invitation_workspaces())
    then raise exception 'Viewer received invitation workspaces'; end if;

  perform set_config('request.jwt.claim.sub',pg_temp.pi_id('admin')::text,true);
  if (select array_agg(id) from public.platform_invitation_workspaces()) is distinct from array[managed]
    then raise exception 'Workspace Admin picker did not match the managed workspace'; end if;
  if exists(select from public.search_invitation_workspaces('',other))
    then raise exception 'Cursor accepted from outside picker scope'; end if;
  code:=public.issue_staff_invitation(managed,'recipient@platform-invite.test','member','QA','Fixture recipient','Editor',pg_temp.pi_id('manager'),false);
  if not exists(select from public.staff_invitation_lifecycle(managed)
    where email='recipient@platform-invite.test' and status='pending' and reports_to=pg_temp.pi_id('manager') and department_code='QA')
    then raise exception 'Assignment was not preserved with the pending invitation'; end if;
  perform set_config('request.jwt.claim.sub',pg_temp.pi_id('recipient')::text,true);
  if exists(select from public.workspace_members where workspace_id=managed and user_id=pg_temp.pi_id('recipient'))
    then raise exception 'Invitation activated a membership before the recipient accepted'; end if;
  if public.redeem_workspace_invite(code)<>managed then raise exception 'Wrong landing workspace'; end if;
  if not exists(select from public.workspace_members where workspace_id=managed and user_id=pg_temp.pi_id('recipient')
    and role='member' and department_code='QA') then raise exception 'New membership lost the pending department'; end if;
  if not exists(select from public.workspace_members where workspace_id=other and user_id=pg_temp.pi_id('recipient') and role='viewer')
    then raise exception 'Existing membership changed during acceptance'; end if;
end $$;

reset role;
insert into private.workspace_feature_overrides(workspace_id,user_id,settings,updated_by)
values(pg_temp.pi_id('managed'),pg_temp.pi_id('admin'),'{"staff":false}',pg_temp.pi_id('super'));
set local role authenticated;
do $$ begin
  perform set_config('request.jwt.claim.sub',pg_temp.pi_id('admin')::text,true);
  if exists(select from public.platform_invitation_workspaces())
    then raise exception 'Staff revocation did not remove the invitation choice'; end if;
end $$;
rollback;
