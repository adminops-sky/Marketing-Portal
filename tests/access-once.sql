-- The access rules of the large tables are answered once for each question. Everybody sees as much as before.
begin;
insert into auth.users(id,email,email_confirmed_at)
select ('ac000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'access-'||n||'@fixture.test',now() from generate_series(1,14) n;
-- 14 waits for approval. 13 is a Super Admin without a place in either workspace.
update private.account_approvals set approved_at=now() where user_id::text like 'ac000000-%' and user_id::text not like '%14';
insert into private.platform_administrators(user_id) values('ac000000-0000-4000-8000-000000000013');
insert into public.organizations(id,name) values('ac100000-0000-4000-8000-000000000001','Access test');
insert into public.workspaces(id,organization_id,name) select ('ac200000-0000-4000-8000-00000000000'||n)::uuid,'ac100000-0000-4000-8000-000000000001','Access '||n from generate_series(1,2) n;
insert into public.workspace_members(workspace_id,user_id,role,department_code)
select 'ac200000-0000-4000-8000-000000000001',('ac000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,r,d
from unnest(array['owner','admin','md','head','manager','lead','analyst','member','member','viewer','member'],
  array[null,null,null,'DG','DG','DG','DG','DG','CR','DG',null]) with ordinality x(r,d,n);
insert into public.workspace_members(workspace_id,user_id,role,department_code) values
  ('ac200000-0000-4000-8000-000000000002','ac000000-0000-4000-8000-000000000012','owner',null),
  ('ac200000-0000-4000-8000-000000000002','ac000000-0000-4000-8000-000000000008','lead','DG'),
  ('ac200000-0000-4000-8000-000000000002','ac000000-0000-4000-8000-000000000014','member','DG');
insert into private.workspace_staff_settings(workspace_id,user_id,reports_to) values
  ('ac200000-0000-4000-8000-000000000001','ac000000-0000-4000-8000-000000000007','ac000000-0000-4000-8000-000000000006'),
  ('ac200000-0000-4000-8000-000000000001','ac000000-0000-4000-8000-000000000008','ac000000-0000-4000-8000-000000000006')
on conflict(workspace_id,user_id) do update set reports_to=excluded.reports_to;
insert into public.projects(id,workspace_id,name) select ('ac300000-0000-4000-8000-00000000000'||n)::uuid,('ac200000-0000-4000-8000-00000000000'||n)::uuid,'Project '||n from generate_series(1,2) n;
insert into public.tasks(workspace_id,project_id,title,created_by,assignee,status)
select m.workspace_id,p.id,'Task',c.user_id,m.user_id,'todo' from public.workspace_members m join public.projects p on p.workspace_id=m.workspace_id
  join public.workspace_members c on c.workspace_id=m.workspace_id and c.role in ('owner','member') where p.name like 'Project %' and m.role<>'viewer' and m.user_id::text like 'ac000000-%' and m.user_id::text not like '%14';
insert into public.tasks(workspace_id,project_id,title,created_by,assignee,status)
select p.workspace_id,p.id,'Open to all',m.user_id,null,'todo' from public.projects p join public.workspace_members m on m.workspace_id=p.workspace_id and m.role='owner' where p.id::text like 'ac300000-%';
insert into public.time_entries(workspace_id,user_id,started_at,ended_at,state,elapsed_seconds,note)
select workspace_id,user_id,now()-interval '2 hours',now()-interval '1 hour','stopped',3600,'Work' from public.workspace_members where user_id::text like 'ac000000-%';
-- One person without tasks and time, and one without Market Intelligence.
insert into private.workspace_feature_overrides(workspace_id,user_id,settings) values
  ('ac200000-0000-4000-8000-000000000001','ac000000-0000-4000-8000-000000000009','{"tasks":false,"time":false}'),
  ('ac200000-0000-4000-8000-000000000001','ac000000-0000-4000-8000-000000000005','{"listening":false,"accounts":false}')
on conflict(workspace_id,user_id) do update set settings=excluded.settings;

create function pg_temp.seen(person int) returns table(what text,n bigint) language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub','ac000000-0000-4000-8000-'||lpad(person::text,12,'0'),true);
  execute 'set local role authenticated';
  return query select 'tasks',count(*) from public.tasks where workspace_id::text like 'ac200000-%' union all select 'time',count(*) from public.time_entries where workspace_id::text like 'ac200000-%'
    union all select 'members',count(*) from public.workspace_members where workspace_id::text like 'ac200000-%' union all select 'projects',count(*) from public.projects where workspace_id::text like 'ac200000-%';
  execute 'reset role';
end $$;
create temp table result as select person,s.what,s.n as seen from generate_series(1,14) person cross join lateral pg_temp.seen(person) s;
do $$ declare wrong text; begin
  -- Worked out one row at a time. Persons 1 to 14. The Viewer (10) reads the tasks of the own department.
  select string_agg(format('%s: %s, expected %s',r.what,r.seen,e.n),'; ') into wrong from (select what,array_agg(seen order by person) seen from result group by 1) r
    join (values ('members','{11,11,11,1,1,3,3,4,1,1,1,2,13,0}'::bigint[]),('projects','{1,1,1,1,1,1,1,2,1,1,1,1,2,0}'),
      ('tasks','{41,41,41,21,17,13,4,16,0,20,13,5,46,0}'),('time','{11,11,11,5,4,3,1,2,0,1,1,2,14,0}')) e(what,n) using(what) where r.seen<>e.n;
  if wrong is not null then raise exception '%',wrong; end if;
  -- New rules on these tables must not ask for every row again.
  select string_agg(tablename||'.'||policyname,', ') into wrong from pg_policies where schemaname='public'
    and tablename in ('signals','sources','sync_runs','reports','meta_portfolios','meta_daily_metrics','projects','campaigns','tasks','time_entries','workspace_assets','workspace_members')
    and cmd in ('SELECT','ALL') and qual ~ '(can_use_workspace_feature|workspace_role|can_review_time|can_view_shared_time|can_read_report_assignment)\(';
  if wrong is not null then raise exception 'Asked for every row: %',wrong; end if;
end $$;

-- The bell starts from three lists: what was sent to this person, older events about this person, and invitations to this address.
do $$ declare w uuid:='ac200000-0000-4000-8000-000000000001'; me uuid:='ac000000-0000-4000-8000-000000000012'; r jsonb; begin
  perform set_config('request.jwt.claim.sub','ac000000-0000-4000-8000-000000000001',true);
  delete from private.portal_notification_events where workspace_id::text like 'ac200000-%' or subject_id=me;
  insert into private.workspace_invites(digest,workspace_id,email,member_role,invited_by,expires_at)
    values('\xac'::bytea,w,'access-12@fixture.test','member','ac000000-0000-4000-8000-000000000001',now()+interval '1 day');
  delete from private.portal_notification_events where workspace_id=w;
  insert into private.portal_notification_events(id,workspace_id,area,action,actor_id,subject_id,invitation_email,topic_labels,recipient_scoped)
  overriding system value values
    (9000001,'ac200000-0000-4000-8000-000000000002','staff','changed',null,me,null,null,false),
    (9000002,w,'invitation','created',null,null,'access-12@fixture.test',null,true),
    (9000003,'ac200000-0000-4000-8000-000000000002','project','created','ac000000-0000-4000-8000-000000000008',null,null,null,true),
    (9000004,'ac200000-0000-4000-8000-000000000002','project','created',me,null,null,null,true),
    (9000005,w,'project','created','ac000000-0000-4000-8000-000000000001',null,null,null,true);
  perform set_config('request.jwt.claim.sub',me::text,true);
  r:=public.portal_notification_feed('history',null,'all',null,null,null);
  if (select array_agg(i->>'id') from jsonb_array_elements(r->'items') i) is distinct from array['9000003','9000002','9000001'] or r->>'unread'<>'3' then raise exception 'Bell: %',r; end if;
  if (public.portal_notification_feed('history',9000003,'all',null,null,null)#>>'{items,0,id}') is distinct from '9000002' then raise exception 'Next page'; end if;
  insert into private.portal_notification_reads(user_id,event_id) values(me,9000003);
  r:=public.portal_notification_feed('history',null,'read',null,null,null);
  if jsonb_array_length(r->'items')<>1 or r->>'unread'<>'2' or r->>'latestUnread'<>'9000002' then raise exception 'Read and unread: %',r; end if;
  -- A topic that is switched off keeps its events silent.
  update private.portal_notification_events set topic_labels='{}' where id=9000002;
  if public.portal_notification_feed('count',null,'all',null,null,null)->>'unread'<>'1' then raise exception 'Silent topic counted'; end if;
end $$;
rollback;
