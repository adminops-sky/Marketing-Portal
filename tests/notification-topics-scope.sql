\set ON_ERROR_STOP on
-- Run with psql -f tests/notification-topics-scope.sql in an empty scratch database.
begin;
create schema private;
create schema auth;
create role anon;
create role authenticated;
create role service_role;
grant usage on schema private,auth to authenticated;
create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz);
create function auth.uid() returns uuid language sql stable as $$
 select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
$$;
create table public.workspaces(id uuid primary key,name text);
create table public.workspace_members(workspace_id uuid,user_id uuid,role text,department_code text,access_level text,custom_role_id uuid,primary key(workspace_id,user_id));
create index workspace_viewer on public.workspace_members(user_id,workspace_id);
create table public.tasks(id uuid primary key,workspace_id uuid,assignee uuid,created_by uuid,status text,title text,due_on date,priority text,review_rating int,review_note text);
create table public.projects(id uuid primary key,workspace_id uuid);
create table public.campaigns(id uuid primary key,workspace_id uuid,name text,status text,starts_on date,ends_on date,objective text);
create table public.sources(id uuid primary key,workspace_id uuid,name text,eligibility text,schedule_saved_at timestamptz);
create table public.signals(id uuid primary key,workspace_id uuid,review_status text);
create table public.sync_runs(id uuid primary key,workspace_id uuid,state text,finished_at timestamptz,requested_by uuid);
create table public.reports(id uuid primary key,workspace_id uuid);
create table public.report_drafts(id uuid primary key,report_id uuid,requested_by uuid,state text);
create table public.workspace_assets(id uuid primary key,workspace_id uuid,object_name text,object_revision text);
create table public.time_accounts(id uuid primary key,workspace_id uuid,name text,account_group text,archived_at timestamptz);
create table public.time_entries(id uuid primary key,workspace_id uuid,state text,user_id uuid,review_status text);
create table public.time_account_assignments(workspace_id uuid,account_id uuid,user_id uuid);
create table private.workspace_invites(id uuid primary key,workspace_id uuid,consumed_at timestamptz,email text,expires_at timestamptz);
create table private.workspace_staff_settings(id uuid,workspace_id uuid,user_id uuid,reports_to uuid,monthly_hours int);
create table private.workspace_member_section_levels(id uuid,workspace_id uuid,user_id uuid);
create table private.workspace_signal_keywords(id uuid,workspace_id uuid);
create table private.workspace_signal_sentiments(id uuid,workspace_id uuid);
create table private.competitor_classifications(id uuid,workspace_id uuid);
create table private.workspace_provider_credentials(id uuid,workspace_id uuid);
create table private.account_approvals(user_id uuid,approved_at timestamptz);
create function private.oauth_client() returns text language sql stable as $$ select null::text $$;
create function private.current_account_is_approved() returns boolean language sql stable as $$ select auth.uid() is not null $$;
create function private.is_platform_admin() returns boolean language sql stable as $$ select false $$;
create function private.can_use_workspace_feature(uuid,text) returns boolean language sql stable as $$ select true $$;
create function private.workspace_role(uuid) returns text language sql stable as $$ select role from public.workspace_members where workspace_id=$1 and user_id=auth.uid() $$;
create function private.can_manage_workspace_feature(uuid,text) returns boolean language sql stable as $$ select private.workspace_role($1) in ('owner','admin') $$;
create function private.workspace_reporting_members(uuid) returns setof uuid language sql stable as $$ select user_id from public.workspace_members where workspace_id=$1 $$;
create function private.can_see_task(uuid,uuid,uuid) returns boolean language sql stable as $$ select true $$;
create function private.can_read_report_assignment(uuid,uuid) returns boolean language sql stable as $$ select false $$;
create function private.can_manage_time_accounts(uuid) returns boolean language sql stable as $$ select false $$;
\ir ../supabase/migrations/20261205182050_portal_notification_inbox.sql
\ir ../supabase/migrations/20261205202445_portal_notification_topics.sql
\ir ../supabase/migrations/20261205202745_portal_notification_lookup.sql

insert into auth.users values
  ('10000000-0000-4000-8000-000000000001','owner@fixture.test',now()),
  ('10000000-0000-4000-8000-000000000002','member@fixture.test',now());
set local request.jwt.claim.sub='10000000-0000-4000-8000-000000000001';
insert into public.workspaces values
  ('20000000-0000-4000-8000-000000000001','First workspace'),
  ('20000000-0000-4000-8000-000000000002','Second workspace');
insert into public.workspace_members values
  ('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','owner',null,'full',null),
  ('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002','member',null,'view',null);
set local request.jwt.claim.sub='10000000-0000-4000-8000-000000000001';
set local role authenticated;
do $$
declare wid uuid:='20000000-0000-4000-8000-000000000001';
begin
  if (public.portal_notification_topic_settings(wid)->>'enabled')::boolean then raise exception 'Expected opt-in'; end if;
  perform public.change_portal_notification_topic(wid,'enable',null,null,null,null,null);
  if jsonb_array_length(public.portal_notification_topic_settings(wid)->'topics')<>17 then raise exception 'Defaults were not seeded'; end if;
  perform set_config('fixture.custom_topic',public.change_portal_notification_topic(wid,'save',null,null,
    'Campaign changes',true,array['campaign:created'])::text,true);
  begin
    perform public.change_portal_notification_topic(wid,'save',null,null,'Account',true,array['account:approved']);
    raise exception 'Platform notice accepted as a workspace mapping';
  exception when invalid_parameter_value then null;
  end;
end $$;
reset role;

set local request.jwt.claim.sub='10000000-0000-4000-8000-000000000002';
insert into public.campaigns(id,workspace_id,name) values
  (gen_random_uuid(),'20000000-0000-4000-8000-000000000002','Other workspace'),
  (gen_random_uuid(),'20000000-0000-4000-8000-000000000001','First campaign');

set local request.jwt.claim.sub='10000000-0000-4000-8000-000000000001';
set local role authenticated;
do $$
declare
  wid uuid:='20000000-0000-4000-8000-000000000001';
  page jsonb:=public.portal_notification_inbox(true,null);
  notification jsonb:=page->'items'->0;
  event_id bigint:=(notification->>'id')::bigint;
begin
  if jsonb_array_length(page->'items')<>1 or notification->'topics' is distinct from '["Campaign","Campaign changes"]'::jsonb
    then raise exception 'Overlapping topics did not produce one authorized notification'; end if;
  if jsonb_array_length(public.preview_portal_notification_topic(wid,array['campaign:created']))<>1
    then raise exception 'Visibility was not preserved in preview'; end if;
  perform set_config('fixture.event_id',event_id::text,true);
  -- Two callers can both mark the same event or overlapping read-through windows.
  perform public.mark_portal_notification_read(event_id,null);
  perform public.mark_portal_notification_read(null,event_id);
  perform public.change_portal_notification_topic(wid,'save',current_setting('fixture.custom_topic')::uuid,1,'Campaign launch',true,array['campaign:created']);
  begin
    perform public.change_portal_notification_topic(wid,'save',current_setting('fixture.custom_topic')::uuid,1,
      'Stale browser editor',true,array['campaign:created']);
    raise exception 'A stale editor overwrote a newer edit';
  exception when serialization_failure then null;
  end;
end $$;
reset role;

set local request.jwt.claim.sub='10000000-0000-4000-8000-000000000002';
insert into public.campaigns(id,workspace_id,name) values
  (gen_random_uuid(),'20000000-0000-4000-8000-000000000001','Second campaign');
set local request.jwt.claim.sub='10000000-0000-4000-8000-000000000001';
set local role authenticated;
do $$
declare
  wid uuid:='20000000-0000-4000-8000-000000000001';
  page jsonb:=public.portal_notification_inbox(true,null);
  first jsonb:=page->'items'->0;
  campaign_topic uuid;
begin
  if first->'topics' is distinct from '["Campaign","Campaign launch"]'::jsonb then raise exception 'Rename did not apply to new events'; end if;
  if public.portal_notification_inbox(true,(first->>'id')::bigint)->'items'->0->>'id' is distinct from current_setting('fixture.event_id')
    then raise exception 'Pagination did not seek older authorized events'; end if;
  select (entry->>'id')::uuid into campaign_topic from jsonb_array_elements(public.portal_notification_topic_settings(wid)->'topics') entry
  where entry->>'defaultKey'='campaign';
  perform public.change_portal_notification_topic(wid,'archive',current_setting('fixture.custom_topic')::uuid,2,null,null,null);
  perform public.change_portal_notification_topic(wid,'archive',campaign_topic,1,null,null,null);
end $$;
reset role;

set local request.jwt.claim.sub='10000000-0000-4000-8000-000000000002';
insert into public.campaigns(id,workspace_id,name) values
  (gen_random_uuid(),'20000000-0000-4000-8000-000000000001','After archive');
set local role authenticated;
do $$
begin
  begin
    perform public.portal_notification_topic_settings('20000000-0000-4000-8000-000000000001');
    raise exception 'Member can manage topics';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

set local request.jwt.claim.sub='10000000-0000-4000-8000-000000000001';
set local role authenticated;
do $$
declare page jsonb:=public.portal_notification_inbox(true,null);
begin
  if jsonb_array_length(page->'items')<>2 or page->'items'->1->'topics' is distinct from '["Campaign","Campaign changes"]'::jsonb
    or (page->'items'->1->>'read')::boolean is not true then raise exception 'Archive did not preserve prior delivery and read state'; end if;
end $$;
rollback;
