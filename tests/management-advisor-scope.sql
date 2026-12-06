\set ON_ERROR_STOP on
-- Run with psql -f tests/management-advisor-scope.sql in an empty scratch database.
begin;
create role anon;
create role authenticated;
create role service_role;
create schema auth;
create schema private;
grant usage on schema private to authenticated;

create table public.workspaces(id uuid primary key, created_at timestamptz not null default now() - interval '90 days');
create table public.workspace_members(workspace_id uuid, user_id uuid, role text, department_code text, reports_to uuid,
  primary key (workspace_id,user_id));
create table public.workspace_departments(workspace_id uuid, code text, name text);
create table public.tasks(id uuid primary key, workspace_id uuid not null, title text not null,
  assignee uuid, created_by uuid not null, status text not null, due_on date, reviewed_at timestamptz);

create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('fixture.actor',true),'')::uuid
$$;
create function private.is_platform_admin() returns boolean language sql stable as $$select false$$;
create function private.oauth_client() returns text language sql stable as $$select null::text$$;
create function private.current_account_is_approved() returns boolean language sql stable as $$select true$$;
create function private.consume_budget(uuid,uuid,text) returns boolean language sql volatile as $$select true$$;
create function private.can_use_workspace_feature(wid uuid, feature text) returns boolean language sql stable as $$
  select current_setting('fixture.tasks',true) is distinct from 'disabled' and exists(
    select 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=auth.uid())
$$;
create function private.workspace_reporting_members(wid uuid) returns setof uuid language sql stable as $$
  with recursive members(id) as (
    select auth.uid() union
    select m.user_id from public.workspace_members m join members r on r.id=m.reports_to where m.workspace_id=wid
  )
  select id from members
$$;
create function private.can_see_task(wid uuid, assignee uuid, creator uuid) returns boolean language sql stable as $$
  select exists(select 1 from public.workspace_members actor
    left join public.workspace_members target on target.workspace_id=wid and target.user_id=assignee
    where actor.workspace_id=wid and actor.user_id=auth.uid()
      and (actor.role in ('owner','admin','md') or actor.user_id in (assignee,creator)
        or actor.department_code=target.department_code))
$$;
create function private.can_read_report_assignment(wid uuid, assignee uuid) returns boolean language sql stable as $$
  select assignee in (select private.workspace_reporting_members(wid))
$$;

insert into public.workspaces(id) values
  ('00000000-0000-4000-8000-000000000001'),('00000000-0000-4000-8000-000000000002');
insert into public.workspace_departments values
  ('00000000-0000-4000-8000-000000000001','DG','Digital'),('00000000-0000-4000-8000-000000000001','CR','Creative');
insert into public.workspace_members values
  ('00000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','owner',null,null),
  ('00000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002','head','DG',null),
  ('00000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000003','member','CR','10000000-0000-4000-8000-000000000002'),
  ('00000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000004','member','DG',null),
  ('00000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000005','owner',null,null);
insert into public.tasks values
  ('20000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001','Cross-department report',
    '10000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001','doing',current_date - 40,null),
  ('20000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001','Peer excluded by reporting scope',
    '10000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000001','doing',null,null),
  ('20000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000002','Other workspace',
    '10000000-0000-4000-8000-000000000005','10000000-0000-4000-8000-000000000005','doing',current_date - 1,null),
  ('20000000-0000-4000-8000-000000000004','00000000-0000-4000-8000-000000000001','Completed without a due date',
    '10000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001','doing',null,null);

\ir ../supabase/migrations/20261205222023_management_advisor_evidence.sql

update private.management_history_start set captured_at = now() - interval '70 days';
update private.management_task_history set happened_at = now() - interval '40 days';
update public.tasks set status='review',due_on=current_date+7 where id='20000000-0000-4000-8000-000000000001';
update private.management_task_history set happened_at = now() - interval '5 days' where submitted;
update public.tasks set status='approved',reviewed_at=now() - interval '4 days' where id='20000000-0000-4000-8000-000000000001';
update public.tasks set status='done' where id='20000000-0000-4000-8000-000000000004';
update private.management_task_history set happened_at=now() - interval '4 days' where completed;

set local fixture.actor = '10000000-0000-4000-8000-000000000001';
set local role authenticated;
do $$
begin
  if public.management_advisor_kpis('00000000-0000-4000-8000-000000000001') is distinct from 'false'::jsonb
    then raise exception 'KPI pilot must be opt-in'; end if;
  if public.management_advisor_pilot('00000000-0000-4000-8000-000000000001',true) is not true
    then raise exception 'Owner could not enable KPI evidence'; end if;
end $$;
reset role;

set local fixture.actor = '10000000-0000-4000-8000-000000000002';
set local role authenticated;
do $$
declare
  report jsonb := public.management_advisor_kpis('00000000-0000-4000-8000-000000000001');
begin
  if report->'scopes'->0->>'id' <> 'team' then raise exception 'Department head escaped team scope'; end if;
  begin
    perform public.management_advisor_pilot('00000000-0000-4000-8000-000000000001',false);
    raise exception 'Department head could change the workspace pilot';
  exception when insufficient_privilege then null;
  end;
  if report::text like '%Peer excluded%' or report::text like '%Other workspace%' then raise exception 'Unauthorized task in evidence'; end if;
  if not (report->'rows') @> '[{"kind":"backlog","window":"baseline","value":1}]' then raise exception 'Historical due date lost'; end if;
  if not (report->'rows') @> '[{"kind":"delivery","window":"current","value":1},{"kind":"delivery","window":"current","value":null}]'
    then raise exception 'Incorrect on-time delivery coverage'; end if;
  if not (report->'rows') @> '[{"kind":"review","window":"current","value":86400}]' then raise exception 'Review timestamps lost'; end if;
  begin
    perform public.management_advisor_kpis('00000000-0000-4000-8000-000000000002');
    raise exception 'Cross-workspace RPC allowed';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

set local fixture.actor = '10000000-0000-4000-8000-000000000001';
set local role authenticated;
do $$
declare report jsonb := public.management_advisor_kpis('00000000-0000-4000-8000-000000000001');
begin
  if jsonb_array_length(report->'scopes')<>2 or not (report->'rows') @> '[{"scope":"department-CR"},{"scope":"department-DG"}]'
    then raise exception 'Owner department scope is incorrect'; end if;
  if report::text like '%Other workspace%' then raise exception 'Owner escaped workspace'; end if;
end $$;
reset role;

-- Current and historical sources recheck current report relationships and assignment.
update public.tasks set assignee='10000000-0000-4000-8000-000000000004' where id='20000000-0000-4000-8000-000000000001';
update public.workspace_members set reports_to=null where user_id='10000000-0000-4000-8000-000000000003';
set local fixture.actor = '10000000-0000-4000-8000-000000000002';
set local role authenticated;
do $$
declare report jsonb := public.management_advisor_kpis('00000000-0000-4000-8000-000000000001');
begin
  if jsonb_array_length(report->'rows')<>0 then raise exception 'Revoked work leaked'; end if;
  perform set_config('fixture.tasks','disabled',true);
  begin
    perform public.management_advisor_kpis('00000000-0000-4000-8000-000000000001');
    raise exception 'Revoked feature was still available';
  exception when insufficient_privilege then null;
  end;
end $$;
rollback;
