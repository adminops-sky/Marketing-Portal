begin;
insert into auth.users(id,email,email_confirmed_at)
select ('83000000-0000-4000-8000-00000000000'||n)::uuid,'hours'||n||'@fixture.test',now() from generate_series(1,3) n;
update private.account_approvals set approved_at=now();
insert into public.organizations(id,name) values('84000000-0000-4000-8000-000000000001','Hours');
insert into public.workspaces(id,organization_id,name) values
 ('85000000-0000-4000-8000-000000000001','84000000-0000-4000-8000-000000000001','Hours');
insert into public.workspace_departments(workspace_id,code,name)
 values('85000000-0000-4000-8000-000000000001','DG','Digital') on conflict do nothing;
insert into public.workspace_members(workspace_id,user_id,role,department_code)
select '85000000-0000-4000-8000-000000000001',id,case when email like 'hours1%' then 'manager' else 'member' end,
  'DG' from auth.users where email like 'hours%@fixture.test';
insert into private.workspace_staff_settings(workspace_id,user_id,reports_to)
values('85000000-0000-4000-8000-000000000001','83000000-0000-4000-8000-000000000002','83000000-0000-4000-8000-000000000001');
insert into public.time_entries(workspace_id,user_id,state,started_at,ended_at,elapsed_seconds,note)
values ('85000000-0000-4000-8000-000000000001','83000000-0000-4000-8000-000000000002','stopped','2026-12-31 23:00+00','2026-12-31 23:30+00',1800,'Planning');
set local role authenticated;
set local request.jwt.claim.sub='83000000-0000-4000-8000-000000000001';
do $$
declare wid uuid:='85000000-0000-4000-8000-000000000001'; member uuid:='83000000-0000-4000-8000-000000000002'; r record;
begin
  perform public.set_weekly_hours(wid,member,'2026-12-27',20,array[0,1,2,5]);
  select * into strict r from public.working_hours(wid,'2027-01-02','year',true) where member_id=member;
  if r.target_hours<>5 or r.logged_seconds<>1800 or r.planned_days<>1 then raise exception 'Calendar mismatch %',r; end if;
  select * into strict r from public.working_hours(wid,'2026-12-01','month',false) where member_id=member;
  if r.target_hours<>15 or r.logged_seconds<>0 then raise exception 'Month mismatch %',r; end if;
  begin
    perform public.set_weekly_hours(wid,'83000000-0000-4000-8000-000000000003','2026-12-27',20,array[0]);
    raise exception 'Manager changed someone outside their teams';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',member::text,true);
  if (select count(*) from public.working_hours(wid,'2026-12-27','week',true))<>1 then raise exception 'Member saw peers'; end if;
  if not (public.portal_notification_feed('history',null,'all','time',null,null)->'items' @> '[{"action":"target"}]')
    then raise exception 'Missing target notification'; end if;
  perform public.notification_preferences(array['time']);
  if public.portal_notification_feed('history',null,'all','time',null,null)->'items'<>'[]'::jsonb
    then raise exception 'Muted items shown'; end if;
  perform public.notification_preferences('{}');
  begin
    perform public.set_weekly_hours(wid,member,'2026-12-27',1,array[0]);
    raise exception 'Self-assignment allowed';
  exception when insufficient_privilege then null; end;
end $$;
rollback;
