\set ON_ERROR_STOP on
-- Run with psql -f tests/google-report-scope.sql in an empty scratch database.
begin;
create role anon;
create role authenticated;
create role service_role;
create schema auth;
create schema private;
grant usage on schema auth,private to authenticated,service_role;

create table public.workspaces(id uuid primary key);
create table public.workspace_members(workspace_id uuid,user_id uuid,role text, primary key(workspace_id,user_id));
create table public.time_accounts(workspace_id uuid,id uuid,archived_at timestamptz,unique(workspace_id,id));
create table public.client_readers(client_id uuid,user_id uuid);
grant select on public.workspace_members,public.time_accounts,public.client_readers to authenticated;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('fixture.actor',true),'')::uuid $$;
create function private.oauth_client() returns text language sql stable as $$ select null::text $$;
create function private.is_platform_admin_actor(uuid) returns boolean language sql stable as $$ select false $$;
create function private.account_is_approved(uuid) returns boolean language sql stable as $$ select $1 is not null $$;
create function private.workspace_role(wid uuid) returns text language sql stable as $$
  select role from public.workspace_members where workspace_id=wid and user_id=auth.uid()
$$;
create function private.workspace_feature_for(wid uuid,actor uuid,feature_name text) returns boolean language sql stable as $$
  select exists(select 1 from public.workspace_members where workspace_id=wid and user_id=actor)
$$;
create function private.member_section_level(wid uuid,actor uuid,feature_name text) returns text language sql stable as $$
  select case when role in ('owner','admin') then 'full' else 'view' end
  from public.workspace_members where workspace_id=wid and user_id=actor
$$;
create function private.can_manage_workspace_feature(wid uuid,feature_name text) returns boolean language sql stable as $$
  select private.member_section_level(wid,auth.uid(),feature_name)='full'
$$;
create function private.consume_budget(uuid,uuid,text) returns boolean language sql volatile as $$ select true $$;

alter table public.time_accounts enable row level security;
create policy visible_client on public.time_accounts for select to authenticated
  using (private.workspace_role(workspace_id) in ('owner','admin') or exists(
    select 1 from public.client_readers r where r.client_id=id and r.user_id=auth.uid()
  ));

insert into public.workspaces values ('20000000-0000-4000-8000-000000000001'),('20000000-0000-4000-8000-000000000002');
insert into public.workspace_members values
  ('20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','owner'),
  ('20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000002','member'),
  ('20000000-0000-4000-8000-000000000002','30000000-0000-4000-8000-000000000003','member');
insert into public.time_accounts values
  ('20000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001',null),
  ('20000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000002',null);
insert into public.client_readers values ('40000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000002');

\ir ../supabase/migrations/20261205221826_google_marketing_reports.sql
\ir ../supabase/migrations/20261205221847_google_report_schedule.sql
\ir ../supabase/migrations/20261206191807_google_on_demand_sync.sql
\ir ../supabase/migrations/20261214205309_pause_google_permission_retries.sql

set local fixture.actor='30000000-0000-4000-8000-000000000001';
-- Save a client mapping before Google OAuth or the report pilot is enabled.
set local role service_role;
select public.google_save_mapping('20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001',
  '40000000-0000-4000-8000-000000000001','ads','1111111111','1111111111',null,null,null,90,24,'Compare acquisition cost',null);
select public.google_save_mapping('20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001',
  '40000000-0000-4000-8000-000000000002','ga4','2222222222','2222222222',null,null,null,90,24,'Track key events',null);
select public.google_save_mapping('20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001',
  '40000000-0000-4000-8000-000000000002','tag_manager','GTM-ABCDEFG','GTM-ABCDEFG',null,null,null,90,24,'Compare published tags',null);
do $$
begin
  if public.google_claim_sync(3)<>'[]' then raise exception 'A staged resource could sync before enablement or OAuth'; end if;
end $$;
reset role;

set local role authenticated;
select public.google_set_enabled('20000000-0000-4000-8000-000000000001',true);
do $$
begin
  if (select count(*) from public.google_report_mappings)<>3 then raise exception 'Owner cannot read client resource IDs'; end if;
  if not exists(select 1 from public.google_report_mappings
    where source='tag_manager' and resource_id='GTM-ABCDEFG' and status='disconnected' and priorities='Compare published tags')
    then raise exception 'Public Tag Manager ID and reporting priority were not staged'; end if;
  begin
    perform public.google_read_grant('20000000-0000-4000-8000-000000000001','ads');
    raise exception 'Authenticated user can call credential RPC';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

set local role service_role;
select public.google_write_grant('20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001',
  'ads',repeat('a',80),clock_timestamp());
do $$
declare
  job jsonb;
  work jsonb;
  mapping uuid;
  token uuid;
  snapshot jsonb := '{"totals":{"clicks":11,"spend":8,"conversions":2},"rows":[{"grain":"campaign","dimensions":[{"key":"campaign","id":"1","label":"Launch"}],"metrics":{"clicks":11,"spend":8}}]}';
begin
  job := public.google_claim_sync(1)->0;
  mapping := (job->>'id')::uuid;
  token := (job->>'lease')::uuid;
  if public.google_claim_sync(3)<>'[]' then raise exception 'Active claim was duplicated'; end if;
  work := public.google_prepare_sync(mapping,token,'Ads 111','UTC','USD');
  if work->>'date' is null then raise exception 'No checkpoint date'; end if;
  if not public.google_finish_sync(mapping,token,'ready',snapshot,0) then raise exception 'Claim could not finish'; end if;
  if public.google_finish_sync(mapping,token,'ready',snapshot,0) then raise exception 'Completed lease could be replayed'; end if;
  perform set_config('fixture.mapping',mapping::text,true);
  perform set_config('fixture.report_date',work->>'date',true);
end $$;
reset role;
update public.google_report_days set synced_at=now()-interval '2 days';
set local role service_role;
do $$
declare
  job jsonb:=public.google_claim_sync(1)->0;
  mapping uuid:=(job->>'id')::uuid;
  token uuid:=(job->>'lease')::uuid;
  work jsonb;
begin
  work := public.google_prepare_sync(mapping,token,'Ads 111','UTC','USD');
  if work->>'date' is distinct from current_setting('fixture.report_date') then raise exception 'Recent day was not reopened'; end if;
  if not public.google_finish_sync(mapping,token,'ready',
    '{"totals":{"clicks":11,"spend":8,"conversions":2},"rows":[{"grain":"campaign","dimensions":[{"key":"campaign","id":"1","label":"Launch"}],"metrics":{"clicks":11,"spend":8}}]}',0)
    then raise exception 'Replay failed'; end if;
  job := public.google_claim_sync(1)->0;
  if not public.google_finish_sync(mapping,(job->>'lease')::uuid,'delayed',null,300) then raise exception 'Failed attempt was not recorded'; end if;
end $$;
reset role;

set local fixture.actor='30000000-0000-4000-8000-000000000002';
set local role authenticated;
do $$
declare
  day date:=current_setting('fixture.report_date')::date;
  snapshot jsonb:=public.google_report_rollup(current_setting('fixture.mapping')::uuid,day,day,day-1);
begin
  if snapshot->'days'->0->'metrics'->>'clicks' is distinct from '11' or snapshot->'rows'->0->'metrics'->>'clicks' is distinct from '11'
    then raise exception 'Totals changed after replay or failed attempt'; end if;
  if (select count(*) from public.google_report_mappings)<>1 then raise exception 'Same-workspace client mapping escaped scope'; end if;
end $$;
reset role;
set local fixture.actor='30000000-0000-4000-8000-000000000003';
set local role authenticated;
do $$
declare day date:=current_setting('fixture.report_date')::date;
begin
  if public.google_report_rollup(current_setting('fixture.mapping')::uuid,day,day,day-1) is not null
    then raise exception 'Another workspace can read the client’s report'; end if;
end $$;
reset role;
update public.google_report_mappings set next_due_at=clock_timestamp() where source='ads';
select set_config('fixture.google_tag_mapping',(select id::text from public.google_report_mappings where source='tag_manager'),true);
set local role service_role;
do $$
declare
  wid uuid:='20000000-0000-4000-8000-000000000001';
  owner_id uuid:='30000000-0000-4000-8000-000000000001';
  member_id uuid:='30000000-0000-4000-8000-000000000002';
  client uuid:='40000000-0000-4000-8000-000000000002';
  mapping uuid:=current_setting('fixture.google_tag_mapping')::uuid;
  found_job jsonb;
begin
  if public.google_claim_client_sync(wid,owner_id,client,'tag_manager',mapping)<>'[]' then
    raise exception 'A staged mapping could sync without a Google grant';
  end if;
  begin
    perform public.google_claim_client_sync(wid,member_id,client,'tag_manager',mapping);
    raise exception 'A member could claim a client mapping';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.google_claim_client_sync(wid,owner_id,client,'ads',mapping);
    raise exception 'A mapping could be claimed as a different source';
  exception when insufficient_privilege then null;
  end;
  perform public.google_write_grant(wid,owner_id,'tag_manager',repeat('b',80),clock_timestamp());
  found_job:=public.google_claim_client_sync(wid,owner_id,client,'tag_manager',mapping)->0;
  if found_job->>'id' is distinct from mapping::text then raise exception 'Wrong mapping claimed on demand'; end if;
  if public.google_claim_client_sync(wid,owner_id,client,'tag_manager',mapping)<>'[]' then
    raise exception 'An active lease was acquired twice';
  end if;
  if public.google_claim_sync(1)->0->>'source' is distinct from 'ads' then
    raise exception 'On-demand claim interrupted the scheduled queue';
  end if;
  if not public.google_finish_sync(mapping,(found_job->>'lease')::uuid,'delayed',null,300) then
    raise exception 'On-demand claim did not use the shared lease';
  end if;
  if public.google_claim_client_sync(wid,owner_id,client,'tag_manager',mapping)<>'[]' then
    raise exception 'On-demand sync ignored rate limiting';
  end if;
end $$;
reset role;
update public.google_report_mappings set status='permission',next_due_at=now()-interval '1 hour',lease=null,lease_until=null;
do $$
declare item public.google_report_mappings;
begin
  if public.google_claim_sync(3)<>'[]' then raise exception 'Scheduled jobs retried a permanent permission failure'; end if;
  select * into strict item from public.google_report_mappings where source='tag_manager';
  if private.google_claim_due_sync(1,item.id)->0->>'id' is distinct from item.id::text then
    raise exception 'Explicit recheck could not recover a permission-paused mapping';
  end if;
end $$;
rollback;
