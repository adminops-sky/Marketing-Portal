\set ON_ERROR_STOP on
-- Run with psql -f tests/platform-user-log-visibility.sql in an empty scratch database.
begin;
create role anon;
create role authenticated;
create role service_role;
create schema auth;
create schema private;
grant usage on schema private to authenticated;
create table auth.users(id uuid primary key,email text);
create table public.workspaces(id uuid primary key,name text);
create table public.workspace_members(workspace_id uuid,user_id uuid,role text,joined_at timestamptz);
create table private.platform_administrators(user_id uuid primary key);
create table private.user_events (
  id bigint primary key,happened_at timestamptz not null default now(),event_group text not null,event_code text not null,
  actor_id uuid,subject_id uuid not null,workspace_id uuid
);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('fixture.actor',true),'')::uuid
$$;
create function private.oauth_client() returns text language sql stable as $$
  select nullif(current_setting('fixture.oauth',true),'')
$$;
create function private.current_account_is_approved() returns boolean language sql stable as $$
  select current_setting('fixture.approval',true) is distinct from 'revoked'
$$;
create function private.is_platform_admin() returns boolean language sql stable as $$
  select exists(select 1 from private.platform_administrators where user_id=auth.uid())
$$;
create function private.workspace_admin_scope() returns uuid[] language sql stable as $$
  select coalesce(array_agg(workspace_id),'{}'::uuid[]) from public.workspace_members where role='admin' and user_id=auth.uid()
$$;
create function private.consume_budget(uuid,uuid,text) returns boolean language sql volatile as $$select true$$;

insert into auth.users values
  ('00000000-0000-4000-8000-000000000001','workspace-admin@example.test'),
  ('00000000-0000-4000-8000-000000000002','second-admin@example.test'),
  ('00000000-0000-4000-8000-000000000003','member@example.test'),
  ('00000000-0000-4000-8000-000000000004','cross-workspace@example.test'),
  ('00000000-0000-4000-8000-000000000005','platform-admin@example.test');
insert into private.platform_administrators values ('00000000-0000-4000-8000-000000000005');
insert into public.workspaces values
  ('10000000-0000-4000-8000-000000000001','Workspace A'),
  ('10000000-0000-4000-8000-000000000002','Workspace B');
insert into public.workspace_members values
  ('10000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001','admin',now()-interval '14 days'),
  ('10000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','admin',now()-interval '14 days'),
  ('10000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000003','member',now()-interval '14 days'),
  ('10000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000004','member',now()-interval '14 days'),
  ('10000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000004','member',now()-interval '14 days'),
  ('10000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000005','member',now()-interval '14 days');
insert into private.user_events values
  (1,now()-interval '1 day','work','task_created','00000000-0000-4000-8000-000000000001',
    '00000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001'),
  (2,now()-interval '1 day','work','task_created','00000000-0000-4000-8000-000000000004',
    '00000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000002'),
  (3,now()-interval '1 day','sign-in','signed_in',null,'00000000-0000-4000-8000-000000000003',null),
  (4,now()-interval '1 day','sign-in','signed_in',null,'00000000-0000-4000-8000-000000000004',null),
  (5,now()-interval '20 days','sign-in','signed_in',null,'00000000-0000-4000-8000-000000000003',null),
  (6,now()-interval '31 days','work','task_updated',null,
    '00000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001'),
  (7,now()-interval '1 day','sign-in','signed_in',null,'00000000-0000-4000-8000-000000000005',null);
insert into private.user_events
select n,now()-interval '2 days','staff','staff_details_changed',null,
  '00000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001'
from generate_series(8,38) n;

\ir ../supabase/migrations/20261206191746_platform_user_log_visibility.sql

set local fixture.actor = '00000000-0000-4000-8000-000000000001';
set local role authenticated;
do $$
begin
  if (select count(*) from public.platform_user_log_view('all','',null,false))<>31 then raise exception 'Incorrect first page'; end if;
  if (select array_agg(event_id) from public.platform_user_log_view('all','',8,false))<>array[3,1]::bigint[]
    then raise exception 'Workspace, shared account, membership age or retention boundary leaked'; end if;
  if public.set_platform_user_log_visibility(1,true)<>1 or public.set_platform_user_log_visibility(1,true)<>0
    then raise exception 'Individual removal did not apply idempotently'; end if;
  if (select array_agg(event_id) from public.platform_user_log_view('all','member@example.test',null,true))<>array[1]::bigint[]
    then raise exception 'Removed filtered entry not recoverable'; end if;
  if public.set_platform_user_log_visibility(1,false)<>1 then raise exception 'Individual restore failed'; end if;
  begin
    perform public.set_platform_user_log_visibility(2,true);
    raise exception 'Cross-workspace event mutation allowed';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.set_platform_user_log_visibility(null,true);
    raise exception 'Workspace Admin allowed to clear all logs';
  exception when insufficient_privilege then null;
  end;
  perform set_config('fixture.actor','00000000-0000-4000-8000-000000000005',true);
  if (select array_agg(event_id) from public.platform_user_log_view('all','',8,false))<>array[7,5,4,3,2,1]::bigint[]
    then raise exception 'Super Admin cannot read all retained events'; end if;
  if public.set_platform_user_log_visibility(null,true)<>37 then raise exception 'Bulk clear missed retained rows beyond the first page'; end if;
  if exists(select 1 from public.platform_user_log_view('all','',null,false)) then raise exception 'Bulk clear left active events'; end if;
  perform set_config('fixture.actor','00000000-0000-4000-8000-000000000002',true);
  if (select count(*) from public.platform_user_log_view('all','',null,false))<>31
    or exists(select 1 from public.platform_user_log_view('all','',null,true)) then raise exception 'Personal changes affected another admin'; end if;
  perform set_config('fixture.actor','00000000-0000-4000-8000-000000000005',true);
  perform set_config('fixture.oauth','limited-client',true);
  begin
    perform public.set_platform_user_log_visibility(null,true);
    raise exception 'OAuth client allowed to change log visibility';
  exception when insufficient_privilege then null;
  end;
  perform set_config('fixture.oauth','',true);
  perform set_config('fixture.actor','00000000-0000-4000-8000-000000000003',true);
  begin
    perform public.set_platform_user_log_visibility(null,true);
    raise exception 'Regular member allowed to change log visibility';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

insert into private.user_events values
  (39,now(),'work','task_created',null,'00000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001');
set local fixture.actor = '00000000-0000-4000-8000-000000000005';
set local role authenticated;
do $$
begin
  if (select array_agg(event_id) from public.platform_user_log_view('all','',null,false))<>array[39]::bigint[]
    then raise exception 'An event created after the clear disappeared'; end if;
  if public.set_platform_user_log_visibility(null,false)<>37 then raise exception 'Bulk restore failed'; end if;
  if exists(select 1 from public.platform_user_log_view('all','',null,true)) then raise exception 'Bulk restore left removed events'; end if;
  begin
    delete from private.user_events;
    raise exception 'Audit table grants enabled direct deletion';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
do $$
begin
  if (select count(*) from private.user_events)<>39 then raise exception 'Visibility changed audit retention'; end if;
end $$;
rollback;
