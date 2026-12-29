-- Only the isolated native runner provisions this manifest and a local Unix socket.
\set ON_ERROR_STOP on
begin;
set local timezone='Africa/Cairo';
select pg_advisory_xact_lock(55192026);
select current_database()= 'portal_demo_' || :'profile'
  and current_setting('listen_addresses')='' and inet_server_addr() is null
  and exists(select from demo.manifest where profile=:'profile' and root=current_setting('data_directory'))
  and :'profile' in ('minimal','realistic','stress') as safe \gset
\if :safe
\else
  \echo Refusing non-fixture database
  \quit 3
\endif
select seeded_at is null as first_run from demo.manifest \gset
\if :first_run
create function demo.ident(kind text,w int,n int default 0) returns uuid language sql immutable as $$
 select overlay(overlay(md5('mp-local-v1/'||kind||'/'||w||'/'||n) placing '4' from 13) placing '8' from 17)::uuid
$$;
create table demo.people(w int,n int, user_id uuid primary key references auth.users on delete cascade, role_name text,unique(w,n));
create table demo.project_clients(project_id uuid primary key references public.projects,client_id uuid not null references public.time_accounts);
create table demo.reviews(id uuid primary key,workspace_id uuid references public.workspaces, campaign_id uuid references public.campaigns,
  approved_by uuid references auth.users, approved_seconds bigint,approved_at timestamptz);
create table demo.provider_states(workspace_id uuid references public.workspaces,provider text,state text,primary key(workspace_id,provider));
create table demo.assets(asset_id uuid primary key references public.workspace_assets,fixture_file text);
select set_config('demo.profile',:'profile',true);
do $$
<<seed>>
declare
 profile text:=current_setting('demo.profile');
 scale int:=case profile when 'minimal' then 0 when 'realistic' then 1 else 5 end;
 clients int:=case when scale=0 then 2 else scale*6 end;
 projects int:=case when scale=0 then 2 when scale=1 then 12 else 105 end;
 campaigns int:=case when scale=0 then 2 else 10*scale end;
 tasks int:=case when scale=0 then 8 else 80*scale end;
 entries int:=case when scale=0 then 2 else 5 end;
 roles text[]:=array['owner','admin','admin','md','head','manager','lead','analyst','member','member','viewer','member'];
 names text[]:=array['Rana','Ola','Salma','Hazem','Yara','Bassem','Amr','Nour','Mona','فريدة','Hani','Lina'];
 teams text[]:=array['Strada Properties','B Auto','Sky Insurance','Sky Holding'];
 surnames text[]:=array['Nassar','Fikry','Zein','Rashed'];
 titles text[]:=array['Managing partner','Operations director','People coordinator','Managing director','Head of digital','Performance manager','Studio lead','Campaign analyst','Copywriter','مصممة','Finance observer','Coordinator'];
 brands text[]:=array['Harbour residences','Fleet leasing','Family protection','Corporate partnerships'];
 projects_list text[]:=array['Product launch','Customer retention','Lead generation','Arabic landing pages','Brand refresh','Partner toolkit','Conversion study','Sales enablement','Onboarding','Customer research','Seasonal offer','Content library'];
 work text[]:=array['Review mobile campaign copy','Localize campaign brief','Validate conversion tracking','Approve the creative storyboard','تدقيق نسخة الإعلان','Publish the weekly performance recap','Prepare partner launch assets','Review landing page accessibility'];
 stages text[]:=array['done','doing','review','changes','approved','done','todo','doing'];
 now_day timestamptz:=current_date::timestamptz;
 wid uuid; uid uuid; owner_id uuid; lead_id uuid; task uuid; aid uuid; project uuid; campaign uuid;
 label text; state text; assigned uuid; start_time timestamptz; duration int; approved boolean; age int; idx int;
begin
 if exists(select from public.workspaces) or exists(select from auth.users) then raise exception 'Seed requires an empty private database'; end if;
 insert into auth.users(id,email,email_confirmed_at,created_at,raw_user_meta_data)
 values(demo.ident('platform',0),'platform@portal.example.test',now_day-200*interval '1 day',now_day-201*interval '1 day','{"display_name":"Demo Platform"}'),
 (demo.ident('pending',0),'pending@portal.example.test',now_day-1*interval '1 day',now_day-1*interval '1 day','{"display_name":"Demo Pending"}');
 update private.account_approvals set approved_at=now_day-200*interval '1 day' where user_id=demo.ident('platform',0);
 insert into private.platform_administrators values(demo.ident('platform',0),now_day-199*interval '1 day');
 <<seedloop>> for w in 1..4 loop
   wid:=demo.ident('ws',w); owner_id:=demo.ident('person',w,1); lead_id:=demo.ident('person',w,7);
   insert into public.organizations(id,name,created_at) values(demo.ident('org',w),'Demo · '||teams[w],now_day-192*interval '1 day');
   insert into public.workspaces(id,organization_id,name,created_at) values(wid,demo.ident('org',w),'Demo · '||teams[w],now_day-191*interval '1 day');
   insert into public.workspace_departments(workspace_id,code,name) values(wid,'DG','Digital'),(wid,'CR','Creative') on conflict do nothing;
   for i in 1..12 loop
     uid:=demo.ident('person',w,i);
     label:=names[i]||' '||surnames[w];
     age:=case when i=3 then 2 else 190 end;
     insert into auth.users(id,email,email_confirmed_at,created_at,raw_user_meta_data)
      values(uid,'team'||w||'.'||i||'@portal.example.test',now_day-age*interval '1 day',now_day-age*interval '1 day'-interval '1 day',jsonb_build_object('display_name',label));
     insert into demo.people values(w,i,uid,roles[i]);
     update private.account_approvals set approved_at=now_day-age*interval '1 day',approved_by=demo.ident('platform',0) where user_id=uid;
     insert into public.workspace_members(workspace_id,user_id,role,display_name,job_title,department_code,joined_at,access_level)
     values(wid,uid,roles[i],label,titles[i],case when i in(11,12) then 'CR' when i>=5 then 'DG' end,now_day-age*interval '1 day',case when i=11 then 'view' else 'full' end);
     if i in (5,6,7,8,9,10) then
       insert into private.workspace_staff_settings(workspace_id,user_id,reports_to)
       values(wid,uid,demo.ident('person',w,case when i>=8 then 7 else i-1 end))
       on conflict(workspace_id,user_id) do update set reports_to=excluded.reports_to;
     end if;
     if i in (8,9,10,12) then
       insert into private.weekly_hour_targets(workspace_id,user_id,week_start,hours,working_days,assigned_by)
       values(wid,uid,current_date-extract(dow from current_date)::int,case when i=8 then 32 else 40 end,array[0,1,2,3,4],owner_id);
     end if;
     insert into private.portal_notification_channels(viewer,email_enabled,push_enabled) values(uid,false,false) on conflict do nothing;
   end loop;
   insert into public.organization_members(organization_id,user_id,role) values(demo.ident('org',w),owner_id,'owner');
   insert into private.workspace_feature_overrides(workspace_id,user_id,settings,updated_by) values(wid,demo.ident('person',w,10),'{"time":false}',owner_id);
   insert into public.time_account_groups(workspace_id,code,name) values(wid,demo.ident('client-group',w)::text,'Demo clients');
   for i in 1..clients loop
     aid:=demo.ident('client',w,i);
     insert into public.time_accounts(id,workspace_id,name,account_group,created_at)
       values(aid,wid,brands[w]||' · '||(array['Cairo','Alexandria','Giza','Delta','East','West'])[1+(i-1)%6]||' '||i,demo.ident('client-group',w)::text,now_day-188*interval '1 day');
     insert into public.time_account_assignments(workspace_id,account_id,user_id,assigned_at)
       select wid,aid,user_id,now_day-187*interval '1 day' from demo.people p where p.w=seedloop.w and n in (6,7,8,9,10);
   end loop;
   for i in 1..projects loop
     project:=demo.ident('project',w,i);
     insert into public.projects(id,workspace_id,name,brand,description,created_at)
     values(project,wid,projects_list[1+(i-1)%12]||' · '||i,brands[w],'Demo plan for '||teams[w]||'. Coordinate copy, launch and reporting.',now_day-186*interval '1 day');
     insert into demo.project_clients values(project,demo.ident('client',w,1+(i-1)%clients));
   end loop;
   for i in 1..campaigns loop
     insert into public.campaigns(id,workspace_id,project_id,name,objective,starts_on,ends_on,status)
     values(demo.ident('campaign',w,i),wid,demo.ident('project',w,i),brands[w]||' · '||projects_list[1+(i-1)%12]||' '||i,
       'Measure qualified enquiries for '||teams[w],current_date-182,current_date+14,'active');
   end loop;
   for i in 1..tasks loop
     idx:=1+(i-1)%campaigns; project:=demo.ident('project',w,idx); campaign:=demo.ident('campaign',w,idx);
     task:=demo.ident('task',w,i); assigned:=demo.ident('person',w,8+(i-1)%2);
     state:=stages[1+(i-1)%8]; age:=2+((i-1)*177/greatest(tasks-1,1));
     insert into public.tasks(id,workspace_id,project_id,campaign_id,created_by,assignee,title,description,status,priority,due_on,created_at,review_rating,reviewed_at,review_note)
     values(task,wid,project,campaign,lead_id,assigned,work[1+(i-1)%8]||' · '||i,brands[w]||' / '||projects_list[1+(idx-1)%12],state,
       (array['normal','high','low','urgent'])[1+(i-1)%4],current_date-age+6,now_day-age*interval '1 day',
       case when state in ('done','approved') then 4+i%2 end,case when state in ('done','approved') then now_day-age*interval '1 day'+interval '20 hours' end,
       case when state in ('done','approved') then 'Verified the deliverable against the brief.' end);
     for j in 1..entries loop
       duration:=900+300*((i+j)%6);
       start_time:=now_day-age*interval '1 day'+make_interval(hours=>8+j+case when scale>1 and i%4>=2 then 5 else 0 end);
       approved:=j<entries or state in ('approved','done');
       insert into public.time_entries(id,workspace_id,user_id,task_id,account_id,note,started_at,ended_at,elapsed_seconds,state,entry_kind,entry_source,review_status,review_rating,reviewed_by,reviewed_at)
       values(demo.ident('entry',w,i*10+j),wid,assigned,task,demo.ident('client',w,1+(idx-1)%clients),
          (array['Review brief','Research','Production','Quality check','Team handover'])[j],start_time,start_time+make_interval(secs=>duration),duration,
          'stopped',case when j=5 then 'meeting' else 'task' end,case when j=2 then 'timer' else 'manual' end,
          case when approved then 'approved' else 'pending' end,case when approved then 4 end,
          case when approved then demo.ident('person',w,5) end,case when approved then now_day-age*interval '1 day'+interval '19 hours' end);
     end loop;
   end loop;
   for i in 1..greatest(1,scale*15) loop
     insert into public.workspace_assets(id,workspace_id,created_by,object_name,file_format,byte_size,state,created_at,object_revision)
     values(demo.ident('asset',w,i),wid,lead_id,'Demo creative brief '||i||'.pdf','pdf',1024,'ready',now_day-1*interval '1 day',demo.ident('revision',w,i));
     insert into demo.assets values(demo.ident('asset',w,i),'demo-brief.pdf');
   end loop;
   for i in 1..greatest(2,scale*6) loop
     insert into private.workspace_invites(invitation_id,workspace_id,digest,email,display_name,member_role,invited_by,expires_at,department_code)
     values(demo.ident('invite',w,i),wid,sha256(convert_to('demo-only:'||wid||':'||i,'utf8')),'invite'||w||'.'||i||'@portal.example.test',
     'Demo applicant '||i,'member',owner_id,now_day+(case when i%3=2 then -1 else 2 end)*interval '1 day','DG');
   end loop;
   insert into private.user_events(happened_at,event_group,event_code,actor_id,subject_id,workspace_id)
     select now_day-1*interval '1 day'-(i%179)*interval '1 day','sign-in','signed_in',demo.ident('person',w,8+i%2),demo.ident('person',w,8+i%2),wid from generate_series(1,greatest(8,scale*250)) i;
   insert into demo.reviews
     select demo.ident('review',w,i),wid,demo.ident('campaign',w,i),demo.ident('person',w,5),sum(e.elapsed_seconds),now_day-1*interval '1 day'
     from generate_series(1,campaigns) i join public.tasks t on t.campaign_id=demo.ident('campaign',w,i)
     join public.time_entries e on e.task_id=t.id and e.workspace_id=wid and e.review_status='approved' group by i;
   insert into demo.provider_states select wid,p,(array['connected','disconnected','insufficient scope','stale','rate limited'])[1+(w+n::int-2)%5]
   from unnest(array['facebook','instagram','tiktok','ads','ga4','search_console']) with ordinality s(p,n);
   insert into public.google_report_settings(workspace_id,enabled) values(wid,true) on conflict do nothing;
   insert into public.google_report_mappings(id,workspace_id,client_id,source,resource_id,resource_name,timezone,currency,history_days,refresh_hours,priorities,sync_enabled,status)
    select demo.ident('mapping',w,n::int),wid,demo.ident('client',w,2),p,'demo-'||w||'-'||p,'Demo '||teams[w]||' · '||p,'Africa/Cairo',
    case when p='ads' then 'EGP' end,90,24,'Demo only',false,(array['ready','permission','delayed','disconnected'])[w]
    from unnest(array['ads','ga4','search_console']) with ordinality s(p,n);
 end loop;
 insert into public.workspace_members(workspace_id,user_id,role,display_name,department_code,joined_at)
 values(demo.ident('ws',4),demo.ident('person',1,8),'analyst','Nour Nassar','DG',now_day-30*interval '1 day');
 insert into auth.sessions(id,user_id) select demo.ident('session',w,n),user_id from demo.people;
 insert into auth.sessions(id,user_id) values(demo.ident('session',0,0),demo.ident('platform',0));
end $$;
\ir operations.sql
update demo.manifest set seeded_at=now();
\endif

-- Client and project tasks have mutually exclusive destinations. Upgrade older
-- private profiles once without changing the original campaign assignments.
alter table demo.manifest add column if not exists client_tasks boolean not null default false;
insert into public.tasks(id,workspace_id,client_account_id,created_by,assignee,title,description,status,priority,due_on,created_at)
select demo.ident('client-task',w,i),a.workspace_id,a.id,demo.ident('person',w,7),demo.ident('person',w,8+(i-1)%2),
  'Prepare client update · '||i,a.name||' · Summarize results for the client call.',
  case when i%2=0 then 'doing' else 'todo' end,'normal',m.seeded_at::date+i,m.seeded_at-interval '1 day'
from demo.manifest m cross join generate_series(1,4) w cross join generate_series(1,30) i
join public.time_accounts a on a.id=demo.ident('client',w,i) and a.workspace_id=demo.ident('ws',w)
where not m.client_tasks;
update demo.manifest set client_tasks=true where not client_tasks;
commit;
