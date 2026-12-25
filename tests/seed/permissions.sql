-- Check the same seeded users seen in Chromium. All changes roll back.
\set ON_ERROR_STOP on
begin;
-- Keep the mixed status test stable after a saved profile's links have expired.
-- Each workspace has 6 invitations in realistic and 30 in stress.
select case profile when 'realistic' then 6 when 'stress' then 30 end as invitations
from demo.manifest \gset
update private.workspace_invites i
set expires_at=now()+case when n%3=2 then interval '-1 day' else interval '1 day' end
from generate_series(1,4) w cross join generate_series(1,:invitations) n
where i.invitation_id=demo.ident('invite',w,n);
select demo.ident('ws',1) as wid,demo.ident('ws',2) as other,demo.ident('person',1,2) as admin,
  demo.ident('person',1,10) as blocked,demo.ident('person',1,9) as member,
  demo.ident('person',1,11) as observer,demo.ident('platform',0) as platform,
  demo.ident('invite',2,1) as foreign_invite \gset
select set_config('demo.foreign_invite',:'foreign_invite',true),set_config('demo.other',:'other',true);
set local role authenticated;
set local request.jwt.claim.sub=:'admin';
-- RPC pages include a sixteenth lookahead row. Reconcile distinct IDs across pages.
select 1/(count(distinct invitation_id)=:invitations and bool_and(workspace_id=:'wid'))::int
from generate_series(1,(:invitations+14)/15) p
cross join lateral public.platform_pending_invitations(null,'all','',p);
select 1/(count(*)=0)::int from public.platform_pending_invitations(:'other','all','',1);
do $$ begin
  perform public.manage_pending_invitation(current_setting('demo.other')::uuid,current_setting('demo.foreign_invite')::uuid,now(),'cancel');
  raise exception 'Admin cancelled an unrelated invitation';
exception when insufficient_privilege then null; end $$;
set local request.jwt.claim.sub=:'member';
select 1/(public.workspace_time_capabilities(:'wid')->>'start'='true')::int;
select 1/(count(*)=0)::int from public.tasks where workspace_id=:'other';
select 1/(count(*)=0)::int from public.platform_pending_invitations(null,'all','',1);
set local request.jwt.claim.sub=:'blocked';
select 1/(public.workspace_time_capabilities(:'wid') is null)::int;
set local request.jwt.claim.sub=:'observer';
select 1/(public.workspace_time_capabilities(:'wid')->>'start'='false')::int;
set local request.jwt.claim.sub=:'platform';
select 1/(public.workspace_time_capabilities(:'wid')->>'start'='false')::int;
select 1/(count(*)=4)::int from public.platform_pending_invitations(null,'failed','',1);
select 1/(count(distinct invitation_id)=4*:invitations/3)::int
from generate_series(1,(4*:invitations/3+14)/15) p
cross join lateral public.platform_pending_invitations(null,'expired','',p);
select 1/(count(*)=least(16,4*:invitations-15))::int from public.platform_pending_invitations(null,'all','',2);
select 1/(count(distinct invitation_id)=4*:invitations)::int
from generate_series(1,(4*:invitations+14)/15) p
cross join lateral public.platform_pending_invitations(null,'all','',p);
rollback;

begin;
create temporary table time_people on commit drop as
  select p.w,p.n,p.user_id,demo.ident('ws',p.w) wid,supervisor.display_name,
    case when p.n=5 then 'Managing director' when p.n=6 then 'Department head'
      when p.n=7 then 'Marketing manager' when p.n between 8 and 10 then 'Team lead' end expected_role
  from demo.people p
  left join public.workspace_members supervisor on supervisor.workspace_id=demo.ident('ws',p.w)
    and p.n between 5 and 10 and supervisor.user_id=demo.ident('person',p.w,least(7,p.n-1));
grant select on time_people to authenticated;
set local role authenticated;
do $$
declare person record; decisions jsonb; visible boolean;
begin
  if (select count(*) from time_people)<>48 then raise exception 'Missing team fixtures'; end if;
  for person in select * from time_people order by w,n loop
    perform set_config('request.jwt.claim.sub',person.user_id::text,true);
    if not exists(select 1 from public.workspace_reporting_lines(person.wid,array[person.user_id])
        where member_id=person.user_id and supervisor_name is not distinct from person.display_name
        and supervisor_role is not distinct from person.expected_role)
      then raise exception 'Supervisor mismatch in team %, staff %',person.w,person.n; end if;
    select allowed into strict visible from public.workspace_feature_access(person.wid) where feature='time';
    decisions:=public.workspace_time_capabilities(person.wid);
    if visible is distinct from (person.n<>10) or (decisions is null) is distinct from (not visible)
       or (visible and ((decisions->>'start')::boolean is distinct from (person.n not in (4,11))
         or (decisions->>'review')::boolean is distinct from (person.n in (1,4,5))))
       then raise exception 'Time access mismatch in team %, staff %',person.w,person.n; end if;
  end loop;
end $$;
rollback;

-- A taskless member still needs an assigned destination in a team with
-- configured clients. Only manual time supports a missing task.
begin;
set local timezone='Africa/Cairo';
select demo.ident('person',1,12) as taskless,demo.ident('client',1,1) as client \gset
select set_config('demo.wid',:'wid',true),set_config('demo.client',:'client',true);
set local request.jwt.claim.sub=:'taskless';
set local role authenticated;
do $$
declare wid uuid:=current_setting('demo.wid')::uuid; client uuid:=current_setting('demo.client')::uuid;
begin
  begin
    perform public.log_account_cairo_time(wid,null,'Team check-in','meeting',current_date-1,'08:00','08:20',null,client);
    raise exception 'Unassigned account accepted';
  exception when insufficient_privilege then null; end;
  begin
    perform public.log_account_cairo_time(wid,null,'Team check-in','meeting',current_date-1,'08:00','08:20',null,null);
    raise exception 'Missing required client accepted';
  exception when sqlstate 'PT422' then null; end;
end $$;
reset role;
insert into public.time_account_assignments(workspace_id,account_id,user_id,assigned_at)
  values(:'wid',:'client',:'taskless',now());
set local role authenticated;
do $$ begin
  perform public.change_live_timer(current_setting('demo.wid')::uuid,'start',null,null,'','meeting',current_setting('demo.client')::uuid);
  raise exception 'Live timer accepted without a task';
exception when sqlstate 'PT422' then null; end $$;
select public.log_account_cairo_time(:'wid',null,'Team check-in','meeting',current_date-1,'08:00','08:20',null,:'client')->>'id' as eid \gset
select 1/(count(*)=1)::int from public.time_entries
  where workspace_id=:'wid' and id=:'eid' and user_id=:'taskless' and account_id=:'client'
    and task_id is null and entry_kind='meeting' and elapsed_seconds=1200 and state='stopped';
rollback;
