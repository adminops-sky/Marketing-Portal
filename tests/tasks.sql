begin;
-- Tasks: who adds, gives, finishes and changes one, its lead, comments and files, the late alert, the risk, and time on a project's task.
create temp table people(name text primary key,id uuid default gen_random_uuid(),role text,dept text,teams text[] default '{}',crm text);
create temp table known(name text primary key,id uuid default gen_random_uuid());
-- "South" is below "West". The boss leads West, so also South. The leader leads South. "Sam" is a designer in South without a CRM role. The head and the lead of Digital sit in South too.
insert into people(name,role,dept,teams,crm) values('owner','owner',null,'{}',null),('admin','admin',null,'{}',null),('md','md',null,'{}',null),('super',null,null,'{}',null),
  ('head','head','DG','{South}',null),('other head','head','CR','{}',null),('lead','lead','DG','{South}',null),('member','member','DG','{}',null),('analyst','analyst','DG','{}',null),('viewer','viewer','SM','{}',null),
  ('stranger','member',null,'{}',null),('boss','member',null,'{West}','sales_manager'),('boss two','member',null,'{West}','sales_manager'),('leader','member',null,'{South}','team_leader'),
  ('rep','member','SM','{South}','sales_agent'),('west rep','member',null,'{West}','sales_agent'),('east rep','member',null,'{East}','sales_agent'),('sam','member',null,'{South}',null),
  ('chief','admin',null,'{South}',null),('viewing boss','viewer',null,'{West}','sales_manager'),('only looks','member','DG','{}',null),('outsider','owner',null,'{}',null);
insert into known(name) values('a'),('b'),('acme'),('far'),('work'),('free work'),('far work'),('campaign'),('ada'),('bob'),('villa'),('flat'),('gone');
grant select on people,known to authenticated,anon,service_role;

create function pg_temp.id(n text) returns uuid language sql as $$ select id from people where name=n union all select id from known where name=n $$;
create function pg_temp.ok(fact boolean,label text) returns void language plpgsql as $$ begin if fact is not true then raise exception 'Not true: %',label; end if; end $$;
create function pg_temp.is(got text,want text,label text) returns void language plpgsql as $$ begin
  if got is distinct from want then raise exception '%: got %, expected %',label,coalesce(got,'nothing'),coalesce(want,'nothing'); end if; end $$;
-- One request of the browser: the answer, or the error code.
create function pg_temp.ask(who text,call text) returns jsonb language plpgsql as $$
declare answer jsonb;
begin
  perform set_config('request.jwt.claim.sub',coalesce(pg_temp.id(who)::text,''),true);
  delete from private.api_rate_buckets;
  perform set_config('role',case who when 'signed out' then 'anon' else 'authenticated' end,true);
  begin execute 'select to_jsonb(('||call||'))' into answer;
  exception when others then answer:=jsonb_build_object('refused',sqlstate); end;
  perform set_config('role','none',true); perform set_config('request.jwt.claim.sub','',true);
  return coalesce(answer,'null');
end $$;
create function pg_temp.does(who text,call text) returns text language sql as $$ select coalesce(pg_temp.ask(who,call)->>'refused','done') $$;
create function pg_temp.reads(who text,query text) returns text language sql as $$ select pg_temp.ask(who,'select coalesce(string_agg(x::text,'','' order by x::text),'''') from ('||query||') q(x)')#>>'{}' $$;
-- A new task the way the website saves it: a direct insert. Its title is its name in this test.
create function pg_temp.adds(who text,title text,person text,more jsonb default '{}',ws text default 'a') returns text language plpgsql as $$
declare fields text; vals text;
begin
  select string_agg(','||quote_ident(key),'' order by key),string_agg(','||quote_nullable(coalesce(pg_temp.id(value)::text,value)),'' order by key) into fields,vals from jsonb_each_text(more);
  perform set_config('request.jwt.claim.sub',coalesce(pg_temp.id(who)::text,''),true); perform set_config('role',case who when 'signed out' then 'anon' else 'authenticated' end,true);
  begin execute format('insert into public.tasks(workspace_id,created_by,title,assignee%s) values(%L,%L,%L,%L%s)',coalesce(fields,''),pg_temp.id(ws),pg_temp.id(who),title,pg_temp.id(person),coalesce(vals,''));
  exception when others then perform set_config('role','none',true); return sqlstate; end;
  perform set_config('role','none',true); return 'done';
end $$;
create function pg_temp.task(n text) returns uuid language sql as $$ select id from public.tasks where title=n $$;
create function pg_temp.moves(who text,n text,state text) returns text language sql as $$ select pg_temp.does(who,format('public.move_task(%L,%L,%L)',pg_temp.id('a'),pg_temp.task(n),state)) $$;
create function pg_temp.gives(who text,n text,person text) returns text language sql as $$ select pg_temp.does(who,format('public.assign_workspace_task(%L,%L,%L)',pg_temp.id('a'),pg_temp.task(n),pg_temp.id(person))) $$;
create function pg_temp.changes(who text,n text,change jsonb) returns text language sql as $$ select pg_temp.does(who,format('public.change_task(%L,%L,%L)',pg_temp.id('a'),pg_temp.task(n),change)) $$;
create function pg_temp.says(who text,n text,cmd jsonb,ws text default 'a') returns text language sql as $$ select pg_temp.does(who,format('public.task_comment(%L,%L,%L)',pg_temp.id(ws),pg_temp.task(n),cmd)) $$;
create function pg_temp.file(who text,cmd jsonb) returns jsonb language sql as $$ select pg_temp.ask(who,format('public.task_file(%L,%L)',pg_temp.id('a'),cmd)) $$;
create function pg_temp.thread(who text,n text) returns jsonb language sql as $$ select pg_temp.ask(who,format('public.task_thread(%L,%L)',pg_temp.id('a'),pg_temp.task(n))) $$;
create function pg_temp.names(who text,n text) returns text language sql as $$ select coalesce(pg_temp.ask(who,format('public.task_leads(%L,array[%L]::uuid[])',pg_temp.id('a'),pg_temp.task(n)))->>pg_temp.task(n)::text,'no lead') $$;
-- Who got the notices of one kind, by name. The look clears them.
create function pg_temp.told(kind text) returns text language plpgsql as $$
declare names text;
begin
  select string_agg(coalesce((select string_agg(p.name,',' order by p.name) from private.portal_notification_recipients r join people p on p.id=r.user_id where r.event_id=e.id),'nobody'),' | ' order by e.id)
    into names from private.portal_notification_events e where e.area='task' and e.detail_code=kind;
  delete from private.portal_notification_events where area='task';
  return coalesce(names,'');
end $$;

do $$ declare a uuid:=pg_temp.id('a'); b uuid:=pg_temp.id('b'); r record; begin
  insert into auth.users(id,email,email_confirmed_at) select id,id||'@tasks.test',now() from people;
  update private.account_approvals set approved_at=now() where approved_at is null;
  insert into private.platform_administrators(user_id) values(pg_temp.id('super'));
  insert into public.organizations(id,name) values(a,'Tasks');
  insert into public.workspaces(id,organization_id,name) values(a,a,'One'),(b,a,'Two');
  insert into public.workspace_departments(workspace_id,code,name) values(a,'DG','Digital'),(a,'CR','Creative'),(a,'SM','Sales') on conflict do nothing;
  insert into public.workspace_members(workspace_id,user_id,role,display_name,department_code) select case name when 'outsider' then b else a end,id,role,name,dept from people where role is not null;
  update public.workspace_members set access_level='view' where user_id=pg_temp.id('only looks');
  insert into private.teams(workspace_id,name) values(a,'West'),(a,'East');
  insert into private.teams(workspace_id,name,parent_id) select a,'South',id from private.teams where workspace_id=a and name='West';
  insert into tests.crm_access(workspace_id,user_id,role_code,teams) select a,id,crm,teams from people where crm is not null;
  insert into private.team_members(workspace_id,team_id,user_id) select a,t.id,p.id from people p join private.teams t on t.workspace_id=a and t.name=any(p.teams) where p.crm is null on conflict do nothing;
  insert into public.time_accounts(id,workspace_id,name,account_group,created_at) values(pg_temp.id('acme'),a,'Acme','ext',now()),(pg_temp.id('far'),b,'Far','ext',now());
  delete from public.time_account_assignments;
  insert into public.time_account_assignments(workspace_id,account_id,user_id) values(a,pg_temp.id('acme'),pg_temp.id('member'));
  insert into public.projects(id,workspace_id,name,client_id) values(pg_temp.id('work'),a,'Acme social',pg_temp.id('acme')),(pg_temp.id('free work'),a,'Office',null),(pg_temp.id('far work'),b,'Far social',null);
  insert into public.campaigns(id,workspace_id,project_id,name) values(pg_temp.id('campaign'),b,pg_temp.id('far work'),'Far campaign');
  insert into private.crm_people(workspace_id,id,name) values(a,pg_temp.id('ada'),'Ada Buyer'),(a,pg_temp.id('bob'),'Bob Buyer');
  insert into public.crm_lead_records(workspace_id,id,person_id,team_id,owner_id,source,interest,received_at)
    select a,pg_temp.id(x.n),pg_temp.id(x.n),t.id,pg_temp.id(x.rep),'test',x.interest,now() from (values('ada','South','rep','Villa'),('bob','East','east rep','Flat')) x(n,team,rep,interest) join private.teams t on t.workspace_id=a and t.name=x.team;
  insert into private.crm_deals(workspace_id,id,lead_id,name) values(a,pg_temp.id('villa'),pg_temp.id('ada'),'Villa deal'),(a,pg_temp.id('flat'),pg_temp.id('bob'),'Flat deal');
end $$;

-- 1. Who adds a task for whom.
do $$ declare r record; begin
  for r in select * from (values
    ('owner','owner','done'),('admin','admin','done'),('md','md','done'),('head','head','done'),('lead','lead','done'),('member','member','done'),('analyst','analyst','done'),('rep','rep','done'),('stranger','stranger','done'),
    ('viewer','viewer','23514'),('viewing boss','viewing boss','23514'),('only looks','only looks','23514'),('signed out','member','42501'),('outsider','outsider','23514'),
    -- For others: as before by department, and now by CRM team.
    ('member','analyst','42501'),('member',null,'42501'),('stranger','member','42501'),('lead','member','done'),('lead',null,'done'),('lead','rep','42501'),('head','rep','42501'),('md','head','done'),('md','member','42501'),('owner','rep','done'),
    ('leader','leader','done'),('leader','rep','done'),('leader','sam','done'),('leader','west rep','42501'),('leader','east rep','42501'),('leader','boss','42501'),('leader','chief','42501'),('leader','head','42501'),('leader','lead','42501'),('boss','head','42501'),('leader',null,'42501'),('leader','member','42501'),
    ('boss','leader','done'),('boss','rep','done'),('boss','sam','done'),('boss','west rep','done'),('boss','boss two','42501'),('boss','east rep','42501'),('boss','viewing boss','23514'),('rep','sam','42501'),('viewing boss','rep','42501')
  ) x(who,person,want) loop
    perform pg_temp.is(pg_temp.adds(r.who,r.who||' for '||coalesce(r.person,'nobody'),r.person),r.want,r.who||' adds a task for '||coalesce(r.person,'nobody')); end loop;
  perform pg_temp.is(pg_temp.does('member',format('public.assign_workspace_task(%L,%L,%L)',pg_temp.id('a'),gen_random_uuid(),pg_temp.id('member'))),'P0002','an unknown task');
  perform set_config('request.jwt.claim.sub',pg_temp.id('member')::text,true); perform set_config('role','authenticated',true);
  begin insert into public.tasks(workspace_id,created_by,title,assignee) values(pg_temp.id('a'),pg_temp.id('lead'),'in another name',pg_temp.id('member')); raise exception 'written in the name of the lead';
  exception when insufficient_privilege then null; end; perform set_config('role','none',true);
  -- The names that are offered are the same rule.
  for r in select * from (values('member','member'),('viewer',''),('leader','leader,rep,sam'),('boss','boss,leader,rep,sam,west rep'),('rep','rep')) x(who,want) loop
    perform pg_temp.is((select coalesce(string_agg(p.name,',' order by p.name),'') from pg_temp.ask(r.who,format('array(select public.task_assignees(%L))',pg_temp.id('a'))) x,jsonb_array_elements_text(x) i join people p on p.id=i::uuid),r.want,'offered to '||r.who);
    perform pg_temp.ok(r.want='' or string_to_array(r.want,',') <@ string_to_array(pg_temp.reads(r.who,format('select display_name from public.workspace_people(%L)',pg_temp.id('a'))),','),'with their names for '||r.who); end loop;
  -- A department is enough, also without "Reports to".
  for r in select name who,id from people where role is not null loop
    perform pg_temp.is((select string_agg(p.name,',' order by p.name) from pg_temp.ask(r.who,format('array(select public.task_assignees(%L))',pg_temp.id('a'))) x,jsonb_array_elements_text(x) i join people p on p.id=i::uuid
      where p.name<>all(string_to_array(pg_temp.reads(r.who,format('select display_name from public.workspace_people(%L)',pg_temp.id('a'))),','))),null,'nobody without a name for '||r.who); end loop;
end $$;

-- 2. The links. Neither project nor client is needed, both together are refused, and nothing points into another workspace.
do $$ begin
  perform pg_temp.is(pg_temp.adds('owner','one project','owner','{"project_id":"work"}'),'done','a project');
  perform pg_temp.is(pg_temp.adds('owner','one client','owner','{"client_account_id":"acme"}'),'done','a client');
  perform pg_temp.is(pg_temp.adds('owner','both','owner','{"client_account_id":"acme","project_id":"work"}'),'23514','a project and a client');
  perform pg_temp.is(pg_temp.adds('owner','far client','owner','{"client_account_id":"far"}'),'42501','a client of another workspace');
  perform pg_temp.is(pg_temp.adds('owner','far project','owner','{"project_id":"far work"}'),'23503','a project of another workspace');
  perform pg_temp.is(pg_temp.adds('owner','far campaign','owner','{"campaign_id":"campaign"}'),'23514','a campaign without its project');
  perform pg_temp.is(pg_temp.adds('owner','other campaign','owner','{"campaign_id":"campaign","project_id":"work"}'),'23503','a campaign of another project');
  perform pg_temp.is(pg_temp.adds('owner','a time','owner','{"due_time":"14:30"}'),'23514','a time without a day');
  perform pg_temp.is(pg_temp.adds('owner','day and time','owner','{"due_time":"14:30","due_on":"2026-12-31"}'),'done','a day with a time');
end $$;

-- 3. A lead or deal: linked by who can open it, named for who can open it, and "private" for everybody else who reads the task.
do $$ declare r record; begin
  for r in select * from (values('rep','ada',null,'done'),('rep','ada','villa','done'),('leader','ada','villa','done'),('boss','ada',null,'done'),('owner','ada','villa','done'),('east rep','ada',null,'42501'),('member','ada',null,'42501'),('md','ada',null,'42501'),
    ('rep','bob',null,'42501'),('rep','ada','flat','23503'),('rep',null,'villa','23514'),('rep','gone',null,'42501')) x(who,lead,deal,want) loop
    perform pg_temp.is(pg_temp.adds(r.who,concat_ws(' ',r.who,'about',r.lead,r.deal),r.who,jsonb_strip_nulls(jsonb_build_object('lead_id',r.lead,'deal_id',r.deal))),r.want,concat_ws(' ',r.who,'links',r.lead,r.deal)); end loop;
  perform pg_temp.is(pg_temp.names('rep','rep about ada villa'),jsonb_build_object('lead',pg_temp.id('ada'),'name','Ada Buyer','deal','Villa deal')::text,'the rep reads the names');
  perform pg_temp.is(pg_temp.names('boss','rep about ada villa'),pg_temp.names('rep','rep about ada villa'),'and so does the boss');
  -- A Viewer reads the tasks of the own department and an MD every task, but no lead.
  foreach r.who in array array['viewer','md'] loop
    perform pg_temp.ok(pg_temp.reads(r.who,'select title from public.tasks') like '%rep about ada villa%',r.who||' reads the task');
    perform pg_temp.is(pg_temp.ask(r.who,format('public.task_leads(%L,array[%L]::uuid[])',pg_temp.id('a'),pg_temp.task('rep about ada villa')))::text,jsonb_build_object(pg_temp.task('rep about ada villa'),null)::text,r.who||' learns that there is a lead, not whose'); end loop;
  perform pg_temp.ok(pg_temp.reads('viewer','select title from public.tasks') not like '%leader about%','a viewer reads no task of another department');
  -- Somebody who may not read the task learns nothing, not even that it has a lead.
  foreach r.who in array array['member','east rep','stranger','signed out'] loop
    perform pg_temp.ok(pg_temp.ask(r.who,format('public.task_leads(%L,array[%L]::uuid[])',pg_temp.id('a'),pg_temp.task('rep about ada villa')))::text in ('{}','{"refused": "42501"}'),r.who||' learns nothing'); end loop;
  perform pg_temp.is(pg_temp.names('rep','rep for rep'),'no lead','a task without a lead');
  -- An assignee who cannot open the lead reads "private" on their own task.
  perform pg_temp.is(pg_temp.gives('leader','leader about ada villa','sam'),'done','the leader gives it to Sam');
  perform pg_temp.is(pg_temp.ask('sam',format('public.task_leads(%L,array[%L]::uuid[])',pg_temp.id('a'),pg_temp.task('leader about ada villa')))::text,jsonb_build_object(pg_temp.task('leader about ada villa'),null)::text,'Sam works on it without the name');
  -- A role without contact details reads the interest, and a role that may not see money reads no deal.
  insert into private.crm_roles(workspace_id,name,scope,permissions) values(pg_temp.id('a'),'Reader','workspace','{history}');
  insert into tests.crm_access(workspace_id,user_id,role_code,teams,custom_role_id) select pg_temp.id('a'),pg_temp.id('stranger'),'custom','{East}',id from private.crm_roles where workspace_id=pg_temp.id('a') and name='Reader';
  update public.workspace_members set role='viewer',department_code='SM' where user_id=pg_temp.id('stranger');
  perform pg_temp.is(pg_temp.names('stranger','rep about ada villa'),jsonb_build_object('lead',pg_temp.id('ada'),'name','Villa','deal',null)::text,'no name and no deal without these rights');
  -- A deleted lead is private for everyone until it is restored.
  update public.crm_lead_records set deleted_at=now(),deleted_by=pg_temp.id('owner') where id=pg_temp.id('ada');
  perform pg_temp.is(pg_temp.ask('rep',format('public.task_leads(%L,array[%L]::uuid[])',pg_temp.id('a'),pg_temp.task('rep about ada villa')))::text,jsonb_build_object(pg_temp.task('rep about ada villa'),null)::text,'a deleted lead');
  perform pg_temp.is(pg_temp.adds('rep','after the end','rep','{"lead_id":"ada"}'),'42501','nobody links a deleted lead');
  update public.crm_lead_records set deleted_at=null,deleted_by=null where id=pg_temp.id('ada');
end $$;

-- 4. Finish: one's own task without a review, a task from somebody else only as far as the review.
do $$ declare r record; begin
  for r in select * from (values('member for member','doing','done'),('member for member','done','done'),('lead for member','doing','done'),('lead for member','done','42501'),('lead for member','cancelled','42501'),('lead for member','review','done'),
    ('analyst for analyst','backlog','done'),('analyst for analyst','cancelled','done')) x(n,state,want) loop
    perform pg_temp.is(pg_temp.moves(split_part(r.n,' for ',2),r.n,r.state),r.want,r.n||' to '||r.state); end loop;
  perform pg_temp.moves('rep','rep for rep','doing'); perform pg_temp.moves('rep','rep for rep','review');
  perform pg_temp.is(pg_temp.moves('rep','rep for rep','approved'),'42501','nobody approves their own task');
  -- Out of the review again, and then finished. Once the lead asked for changes, only a review ends it.
  perform pg_temp.is(pg_temp.moves('rep','rep for rep','changes')||pg_temp.moves('rep','rep for rep','doing')||pg_temp.moves('rep','rep for rep','review'),'donedonedone','the rep takes it back');
  perform pg_temp.adds('member','sent back','member'); perform pg_temp.moves('member','sent back','doing'); perform pg_temp.moves('member','sent back','review');
  perform pg_temp.is(pg_temp.does('lead',format('public.review_workspace_task(%L,%L,%L,null,''Do it again'',true)',pg_temp.id('a'),pg_temp.task('sent back'),pg_temp.id('member'))),'done','the lead asks for changes');
  perform pg_temp.is(pg_temp.moves('member','sent back','doing')||'/'||pg_temp.moves('member','sent back','done'),'done/42501','the member cannot end it alone any more');
  -- The same when the lead uses the move menu, and an approval from there stays.
  perform pg_temp.adds('member','by menu','member'); perform pg_temp.moves('member','by menu','doing'); perform pg_temp.moves('member','by menu','review');
  perform pg_temp.is(pg_temp.moves('lead','by menu','changes')||'/'||pg_temp.moves('member','by menu','doing')||'/'||pg_temp.moves('member','by menu','done'),'done/done/42501','sent back by the menu');
  perform pg_temp.moves('member','by menu','review'); perform pg_temp.moves('lead','by menu','approved');
  update public.tasks set reviewed_at=null where title='by menu';
  perform pg_temp.is(pg_temp.moves('member','by menu','changes'),'42501','an approved task stays approved');
  -- Somebody else gets an approved task as it is, for example when a person leaves.
  perform pg_temp.is(pg_temp.gives('lead','by menu','analyst'),'done','handed over');
  perform pg_temp.is((select status from public.tasks where title='by menu'),'approved','as it was');
  perform pg_temp.is(pg_temp.moves('member','lead for nobody','cancelled'),'42501','a member leaves unassigned tasks alone');
  perform pg_temp.is(pg_temp.moves('leader','lead for nobody','cancelled'),'42501','and so does a leader of the CRM');
  -- A leader of the CRM checks the work of the team, and never their own.
  perform pg_temp.moves('rep','leader for rep','doing'); perform pg_temp.moves('rep','leader for rep','review');
  perform pg_temp.is(pg_temp.does('leader',format('public.review_workspace_task(%L,%L,%L,4,''Good'',false)',pg_temp.id('a'),pg_temp.task('leader for rep'),pg_temp.id('rep'))),'done','the leader approves with a rating');
  -- Approved work that goes to somebody else and back is not approved any more.
  perform pg_temp.adds('owner','owner for leader','leader'); perform pg_temp.moves('leader','owner for leader','doing'); perform pg_temp.moves('leader','owner for leader','review');
  perform pg_temp.gives('leader','owner for leader','rep'); perform pg_temp.moves('leader','owner for leader','approved'); perform pg_temp.gives('leader','owner for leader','leader');
  perform pg_temp.is((select status from public.tasks where title='owner for leader'),'review','no way around the review');
  perform pg_temp.is(pg_temp.does('sam',format('public.review_workspace_task(%L,%L,%L,4,''Good'',false)',pg_temp.id('a'),pg_temp.task('rep for rep'),pg_temp.id('rep'))),'42501','a colleague does not');
  perform pg_temp.is(pg_temp.does('leader',format('public.review_workspace_task(%L,%L,%L,4,''Good'',false)',pg_temp.id('a'),pg_temp.task('leader for leader'),pg_temp.id('leader'))),'42501','nobody rates their own task');
  perform pg_temp.is(pg_temp.does('leader',format('public.delete_workspace_task(%L,%L,''leader for sam'')',pg_temp.id('a'),pg_temp.task('leader for sam'))),'42501','deleting stays with Team leads and above');
  -- Give, take over and hand on inside the team, not out of it.
  for r in select * from (values('leader','leader for sam','rep','done'),('leader','leader for sam','leader','done'),('leader','leader for sam','east rep','42501'),('leader','leader for sam',null,'42501'),('leader','lead for member','rep','42501'),
    ('leader','lead for nobody','rep','42501'),('sam','leader for sam','sam','42501'),('member','member for member','analyst','42501'),('member','lead for nobody','member','42501'),('lead','lead for nobody','member','done')) x(who,n,person,want) loop
    perform pg_temp.is(pg_temp.gives(r.who,r.n,r.person),r.want,concat_ws(' ',r.who,'gives',r.n,'to',coalesce(r.person,'nobody'))); end loop;
end $$;

-- A CRM role made by the workspace leads too, when it sees teams and may assign.
do $$ declare w uuid:=pg_temp.id('a'); begin
  insert into private.crm_roles(workspace_id,name,scope,permissions) values(w,'Coach','team','{assign}'),(w,'Watcher','team','{history}');
  update public.crm_workspace_access set role_code='custom',custom_role_id=(select id from private.crm_roles where workspace_id=w and name='Watcher') where user_id=pg_temp.id('leader');
  perform pg_temp.is(pg_temp.gives('leader','leader for sam','rep'),'42501','without the right to assign');
  update public.crm_workspace_access set custom_role_id=(select id from private.crm_roles where workspace_id=w and name='Coach') where user_id=pg_temp.id('leader');
  perform pg_temp.is(pg_temp.gives('leader','leader for sam','rep'),'done','with it');
  -- A role of the workspace that sees every lead leads no team, and no Manager leads it.
  insert into private.crm_roles(workspace_id,name,scope,permissions) values(w,'Director','workspace','{assign,revenue}');
  update public.crm_workspace_access set custom_role_id=(select id from private.crm_roles where workspace_id=w and name='Director') where user_id=pg_temp.id('leader');
  perform pg_temp.is(pg_temp.gives('leader','leader for sam','sam')||'/'||pg_temp.adds('boss','boss for director','leader'),'42501/42501','a director');
  update public.crm_workspace_access set role_code='team_leader',custom_role_id=null where user_id=pg_temp.id('leader');
end $$;

-- 5. Who reads a task. The leader reads all tasks of the team, and the numbers of nobody else.
do $$ declare r record; begin
  perform pg_temp.adds('rep','secret of rep','rep');
  for r in select * from (values('rep',true),('leader',true),('boss',true),('owner',true),('md',true),('viewer',true),('super',true),('sam',false),('west rep',false),('member',false),('lead',false),('head',false),('outsider',false)) x(who,want) loop
    perform pg_temp.is((pg_temp.reads(r.who,'select title from public.tasks where title=''secret of rep''')='secret of rep')::text,r.want::text,r.who||' reads the task of the rep');
    perform pg_temp.is((pg_temp.thread(r.who,'secret of rep') ? 'comments')::text,r.want::text,r.who||' and its comments'); end loop;
  perform pg_temp.is(pg_temp.thread('signed out','secret of rep')->>'refused','42501','signed out');
  -- The numbers above the list and the search know the same tasks.
  perform pg_temp.ok((select sum((x->>'active')::int+(x->>'in_review')::int) from pg_temp.ask('leader',format('(select jsonb_agg(p) from public.task_progress_details(%L,null,false) p)',pg_temp.id('a'))) a,jsonb_array_elements(a) x where x->>'assignee'=pg_temp.id('rep')::text)
    =(select count(*) from public.tasks where assignee=pg_temp.id('rep') and status in ('backlog','todo','doing','changes','review')),'the leader counts all tasks of the rep');
  perform pg_temp.ok(pg_temp.ask('leader',format('(select jsonb_agg(p) from public.portal_search_page(%L,''secret of'',''task'',20,null,null,null,null) p)',pg_temp.id('a')))::text like '%secret of rep%','and finds them');
  perform pg_temp.ok(coalesce(pg_temp.ask('sam',format('(select jsonb_agg(p) from public.portal_search_page(%L,''secret of'',''task'',20,null,null,null,null) p)',pg_temp.id('a')))::text,'') not like '%secret of rep%','Sam does not');
  -- A closed section closes everything.
  insert into private.workspace_feature_overrides(workspace_id,user_id,settings) values(pg_temp.id('a'),pg_temp.id('leader'),'{"tasks":false}');
  perform pg_temp.is(pg_temp.reads('leader','select title from public.tasks'),'','the section is closed for the leader');
  perform pg_temp.is(pg_temp.thread('leader','secret of rep')::text,'null','with its comments');
  perform pg_temp.is(pg_temp.says('leader','secret of rep','{"text":"Hello"}'),'42501','and writing');
  delete from private.workspace_feature_overrides where user_id=pg_temp.id('leader');
end $$;

-- 6. Change a saved task.
do $$ declare r record; begin
  for r in select * from (values('rep','secret of rep','done'),('leader','secret of rep','done'),('owner','secret of rep','done'),('viewer','secret of rep','42501'),('md','secret of rep','42501'),('sam','secret of rep','42501'),('member','secret of rep','42501'),
    ('lead','lead for member','done'),('member','lead for member','42501'),('member','member for member','PT409'),('signed out','secret of rep','42501'),('outsider','secret of rep','42501'),('stranger','stranger for stranger','42501')) x(who,n,want) loop
    perform pg_temp.is(pg_temp.changes(r.who,r.n,'{"priority":"high"}'),r.want,r.who||' changes '||r.n); end loop;
  perform pg_temp.is(pg_temp.changes('rep','secret of rep','{"due_on":"2027-01-05","due_time":"09:15","description":" More "}'),'done','date, time and text');
  perform pg_temp.is((select concat_ws('/',title,description,priority,due_on,due_time) from public.tasks where title='secret of rep'),'secret of rep/More/high/2027-01-05/09:15:00','and only what was sent');
  perform pg_temp.is(pg_temp.changes('rep','secret of rep','{"due_on":null}'),'23514','a time without a day');
  perform pg_temp.is(pg_temp.changes('rep','secret of rep','{"due_on":null,"due_time":null}'),'done','both away');
  perform pg_temp.is(pg_temp.changes('rep','secret of rep','{"title":"  "}'),'23514','an empty title');
  perform pg_temp.is(pg_temp.changes('rep','secret of rep','{"due_on":"infinity"}')||pg_temp.changes('rep','secret of rep','{"due_on":"-infinity"}')||pg_temp.adds('rep','endless','rep','{"due_on":"infinity"}'),'235142351423514','a day that is no day');
  -- Nobody moves the date of a task that came from above, only Owners and Admins do.
  perform pg_temp.adds('owner','from above','lead'); perform pg_temp.adds('admin','for the owner','owner'); perform pg_temp.adds('boss','from the boss','leader');
  perform pg_temp.is(pg_temp.changes('lead','from above','{"priority":"low"}')||'/'||pg_temp.changes('leader','from the boss','{"priority":"low"}')||'/'||pg_temp.changes('owner','for the owner','{"priority":"low"}')||'/'||pg_temp.changes('head','from above','{"priority":"low"}'),
    '42501/42501/done/done','tasks from above');
  perform pg_temp.says('owner','from above','{"text":"Today"}');
  perform pg_temp.is(pg_temp.says('lead','from above',jsonb_build_object('remove',(select id from private.task_comments where body='Today'))),'42501','and the comment of the owner stays');
  perform pg_temp.is(pg_temp.thread('lead','from above')->>'manages','false','so the page offers neither');
  delete from public.tasks where title in ('from above','for the owner','from the boss'); delete from private.portal_notification_events;
  perform pg_temp.is(pg_temp.changes('rep','secret of rep','{"assignee":"x","status":"approved","created_by":"x"}'),'done','nothing else can be changed');
  perform pg_temp.is((select status||'/'||(assignee=pg_temp.id('rep')) from public.tasks where title='secret of rep'),'todo/true','status and person stay');
  perform pg_temp.adds('member','given away','member'); perform pg_temp.gives('lead','given away','analyst');
  perform pg_temp.is(pg_temp.changes('member','given away','{"priority":"low"}'),'42501','its creator does not have it any more');
  update public.tasks set status='approved' where title='given away'; perform pg_temp.is(pg_temp.changes('lead','given away','{"priority":"low"}'),'PT409','an approved task stays');
  update public.tasks set status='cancelled' where title='given away'; perform pg_temp.is(pg_temp.changes('lead','given away','{"priority":"low"}'),'PT409','and a cancelled one');
end $$;

-- 7. Comments: read by who opens the task, written by who can be given one, removed by the writer or who leads the person.
do $$ declare r record; note uuid; begin
  perform pg_temp.told('comment');
  for r in select * from (values('rep','done'),('leader','done'),('md','done'),('viewer','42501'),('sam','42501'),('member','42501'),('outsider','42501'),('signed out','42501')) x(who,want) loop
    perform pg_temp.is(pg_temp.says(r.who,'secret of rep',jsonb_build_object('text','From '||r.who)),r.want,r.who||' writes'); end loop;
  update private.task_comments set created_at=now()+case body when 'From rep' then 1 when 'From leader' then 2 else 3 end*interval '1 second';
  perform pg_temp.is((select string_agg(c->>'by'||':'||(c->>'text')||':'||(c->>'mine'),' ' order by n) from jsonb_array_elements(pg_temp.thread('viewer','secret of rep')->'comments') with ordinality x(c,n)),'rep:From rep:false leader:From leader:false md:From md:false','a viewer reads them, oldest first');
  perform pg_temp.is(pg_temp.thread('viewer','secret of rep')->>'writes','false','and gets no box to write');
  perform pg_temp.is(pg_temp.thread('rep','secret of rep')->>'writes','true','the rep does');
  -- The person, the creator and everyone who wrote before hear of it. Never the writer, and never the text.
  perform pg_temp.is((select string_agg(coalesce((select string_agg(p.name,',' order by p.name) from people p where pg_temp.ask(p.name,'public.portal_notification_feed(''history'',null,''all'',null,null,null)')->'items' @> jsonb_build_array(jsonb_build_object('id',e.id::text,'action','comment'))),'nobody'),' | ' order by e.id)
    from private.portal_notification_events e where e.detail_code='comment'),'nobody | rep | leader,rep','who reads it in the bell');
  perform pg_temp.ok((select private.notification_delivery_allowed(max(e.id),pg_temp.id('leader')) from private.portal_notification_events e where e.detail_code='comment'),'the leader, who wrote before, may get the last one by email');
  perform pg_temp.is(pg_temp.told('comment'),'nobody | rep | leader,rep','and nobody else is stored');
  perform pg_temp.is(pg_temp.says('rep','secret of rep','{"text":" "}'),'23514','an empty comment');
  perform pg_temp.is(pg_temp.says('rep','secret of rep','{"text":"\n\n\t "}'),'23514','only line breaks');
  perform pg_temp.is(pg_temp.says('rep','secret of rep',jsonb_build_object('text',repeat('x',1001))),'23514','at most 1,000 letters');
  select id into note from private.task_comments where body='From leader';
  perform pg_temp.is(pg_temp.says('rep','secret of rep',jsonb_build_object('remove',note)),'42501','the rep keeps the comment of the leader');
  perform pg_temp.is(pg_temp.says('md','secret of rep',jsonb_build_object('remove',note)),'42501','and so does the MD, who does not lead the rep');
  perform pg_temp.is(pg_temp.says('rep','rep for rep',jsonb_build_object('remove',(select id from private.task_comments where body='From rep'))),'42501','not through another task');
  perform pg_temp.is(pg_temp.says('rep','secret of rep',jsonb_build_object('remove',(select id from private.task_comments where body='From rep'))),'done','their own');
  perform pg_temp.is(pg_temp.says('boss','secret of rep',jsonb_build_object('remove',note)),'done','the boss removes any');
  perform pg_temp.is(pg_temp.says('super','secret of rep','{"text":"From above"}'),'done','a Super Admin who is no member writes');
  perform pg_temp.ok(pg_temp.thread('rep','secret of rep')->'comments' @> '[{"by":"Super Admin","text":"From above"}]','and is named as such');
  update public.workspace_members set display_name='' where user_id=pg_temp.id('rep'); update auth.users set raw_user_meta_data='{"display_name":"Rana"}' where id=pg_temp.id('rep'); perform pg_temp.says('rep','secret of rep','{"text":"No name here"}');
  perform pg_temp.ok(pg_temp.thread('leader','secret of rep')->'comments' @> '[{"by":"Rana","text":"No name here"}]','the name of the account, when the workspace has none'); update public.workspace_members set display_name='rep' where user_id=pg_temp.id('rep');
  perform pg_temp.is(pg_temp.does('owner','(select count(*) from private.task_comments)'),'42501','the table itself is closed');
end $$;

-- 8. Files follow the task. Nobody finds them on the Files page, and no notice names them.
do $$ declare f uuid; r record; begin
  delete from private.portal_notification_events;
  for r in select * from (values('rep',null),('leader',null),('viewer','42501'),('sam','42501'),('outsider','42501')) x(who,want) loop
    perform pg_temp.is(pg_temp.file(r.who,jsonb_build_object('kind','add','task',pg_temp.task('secret of rep'),'name',r.who||'.pdf','format','pdf','bytes',10))->>'refused',r.want,r.who||' adds a file'); end loop;
  select id into f from public.workspace_assets where object_name='rep.pdf';
  perform pg_temp.is(pg_temp.file('rep',jsonb_build_object('kind','open','file',f))->>'refused','42501','nobody opens an upload that is not done');
  perform pg_temp.is(pg_temp.does('rep',format('public.finish_workspace_asset(%L,%L,true)',pg_temp.id('a'),f)),'42501','the Files page does not finish it');
  perform pg_temp.is(pg_temp.file('leader',jsonb_build_object('kind','done','file',f))->>'refused','42501','only the uploader finishes the upload');
  perform pg_temp.is(pg_temp.file('rep',jsonb_build_object('kind','done','file',f))->>'refused',null,'the upload is done');
  perform pg_temp.is((select string_agg(x->>'name','') from jsonb_array_elements(pg_temp.thread('viewer','secret of rep')->'files') x),'rep.pdf','a viewer sees the ready file only');
  for r in select * from (values('viewer',null),('md',null),('leader',null),('sam','42501'),('member','42501'),('outsider','42501'),('signed out','42501')) x(who,want) loop
    perform pg_temp.is(pg_temp.file(r.who,jsonb_build_object('kind','open','file',f))->>'refused',r.want,r.who||' opens it'); end loop;
  perform pg_temp.is(pg_temp.reads('owner','select object_name from public.workspace_assets'),'','not on the Files page, not even for the owner');
  perform pg_temp.is(pg_temp.ask('owner',format('public.remove_workspace_asset(%L,%L,%L)',pg_temp.id('a'),f,f))->>'refused','P0002','nor through its functions');
  perform pg_temp.is((select count(*)::text from private.portal_notification_events),'0','no notice');
  perform pg_temp.is(pg_temp.file('md',jsonb_build_object('kind','remove','file',f))->>'refused','42501','the MD does not remove it');
  -- Somebody whose Files section only shows can still work with the files of a task. Deleting the task takes comments and files along and puts the object on the clean-up list.
  insert into private.workspace_member_section_levels(workspace_id,user_id,levels) values(pg_temp.id('a'),pg_temp.id('lead'),'{"assets":"view"}');
  perform pg_temp.adds('lead','with a file','member');
  f:=(pg_temp.file('lead',jsonb_build_object('kind','add','task',pg_temp.task('with a file'),'name','x.pdf','format','pdf','bytes',10))->>'file')::uuid;
  perform pg_temp.is(pg_temp.file('lead',jsonb_build_object('kind','done','file',f))->>'refused',null,'without the Files section');
  perform pg_temp.says('lead','with a file','{"text":"Look"}');
  perform pg_temp.is(pg_temp.does('lead',format('public.delete_workspace_task(%L,%L,''with a file'')',pg_temp.id('a'),pg_temp.task('with a file'))),'done','the task goes');
  perform pg_temp.is((select count(*) from public.workspace_assets where id=f)||'/'||(select count(*) from private.task_comments where body='Look')||'/'||(select count(*) from private.workspace_asset_cleanup c where to_jsonb(c)::text like '%'||f||'%'),'0/0/1','with its comments and files');
end $$;

-- 9. The late alert: on the second and third morning, once for each due date, to the manager.
do $$ declare today date:=(now() at time zone 'Africa/Cairo')::date; w uuid:=pg_temp.id('a'); e private.portal_notification_events; begin
  insert into private.workspace_staff_settings(workspace_id,user_id,reports_to) values(w,pg_temp.id('member'),pg_temp.id('lead')) on conflict(workspace_id,user_id) do update set reports_to=excluded.reports_to;
  delete from public.tasks;
  perform pg_temp.adds('lead','late','member',jsonb_build_object('due_on',today-2)); perform pg_temp.adds('lead','old','member',jsonb_build_object('due_on',today-9));
  perform pg_temp.adds('lead','yesterday','member',jsonb_build_object('due_on',today-1)); perform pg_temp.adds('lead','finished','member',jsonb_build_object('due_on',today-2));
  update public.tasks set status='done' where title='finished';
  delete from private.portal_notification_events; perform private.inbox_reminders();
  select * into e from private.portal_notification_events where detail_code='late';
  perform pg_temp.ok(e.resource_id=pg_temp.task('late'),'only the task of two days ago');
  perform pg_temp.is((select count(*)::text from private.portal_notification_deliveries),'0','nobody switched on email');
  perform pg_temp.ok(private.notification_delivery_allowed(e.id,pg_temp.id('lead')),'the team lead may get it by email');
  perform pg_temp.ok(not private.notification_delivery_allowed(e.id,pg_temp.id('member')),'its person gets no second message');
  perform private.inbox_reminders();
  perform pg_temp.is((select count(*)::text from private.portal_notification_events where detail_code='late'),'1','once');
  perform pg_temp.gives('lead','late','analyst'); perform private.inbox_reminders();
  perform pg_temp.is((select count(*)::text from private.portal_notification_events where detail_code='late'),'1','also when the task goes to somebody else in between');
  perform pg_temp.gives('lead','late','member');
  -- "Ready for review" to a Team lead was cancelled as an email before.
  perform pg_temp.adds('owner','from the owner','member'); perform pg_temp.moves('member','from the owner','doing'); perform pg_temp.moves('member','from the owner','review');
  perform pg_temp.ok((select private.notification_delivery_allowed(id,pg_temp.id('lead')) from private.portal_notification_events where detail_code='review' and resource_id=pg_temp.task('from the owner')),'and "ready for review" too');
  perform pg_temp.ok(exists(select from jsonb_array_elements(pg_temp.ask('lead','public.portal_notification_feed(''history'',null,''all'',null,null,null)')->'items') i where i->>'action'='late' and i->>'taskId'=pg_temp.task('late')::text),'the lead reads it in the bell');
  perform pg_temp.is(pg_temp.told('late'),'lead','the manager and nobody else');
  -- Nobody in "Reports to", a manager of another department, one without the section: Owners and Admins. An Owner's task tells nobody.
  update private.workspace_staff_settings set reports_to=null where user_id=pg_temp.id('member'); perform private.inbox_reminders();
  perform pg_temp.is(pg_temp.told('late'),'admin,chief,owner','without a manager');
  update private.workspace_staff_settings set reports_to=pg_temp.id('lead') where user_id=pg_temp.id('member');
  update public.workspace_members set department_code='CR' where user_id=pg_temp.id('lead'); perform private.inbox_reminders();
  perform pg_temp.is(pg_temp.told('late'),'admin,chief,owner','a manager in another department'); update public.workspace_members set department_code='DG' where user_id=pg_temp.id('lead');
  -- The move ended the line, so it is set again for the next one.
  update private.workspace_staff_settings set reports_to=pg_temp.id('lead') where user_id=pg_temp.id('member');
  update public.workspace_members set role='member' where user_id=pg_temp.id('lead'); perform private.inbox_reminders();
  perform pg_temp.is(pg_temp.told('late'),'admin,chief,owner','a manager who became a Member'); update public.workspace_members set role='lead' where user_id=pg_temp.id('lead');
  -- A Super Admin who is a plain Member here opens every task, so the alert reaches them.
  insert into private.platform_administrators(user_id) values(pg_temp.id('stranger')); perform set_config('request.jwt.claim.sub',pg_temp.id('owner')::text,true);
  update public.workspace_members set role='member' where user_id=pg_temp.id('stranger'); update private.workspace_staff_settings set reports_to=pg_temp.id('stranger') where user_id=pg_temp.id('member'); perform set_config('request.jwt.claim.sub','',true); perform private.inbox_reminders();
  perform pg_temp.is(pg_temp.told('late'),'stranger','a Super Admin'); delete from private.platform_administrators where user_id=pg_temp.id('stranger'); update private.workspace_staff_settings set reports_to=pg_temp.id('lead') where user_id=pg_temp.id('member');
  insert into private.workspace_feature_overrides(workspace_id,user_id,settings) values(w,pg_temp.id('lead'),'{"tasks":false}'); perform private.inbox_reminders();
  perform pg_temp.is(pg_temp.told('late'),'admin,chief,owner','a manager who cannot open it');
  delete from private.workspace_feature_overrides where user_id=pg_temp.id('lead'); delete from public.tasks;
  -- "Ready for review" goes to the same people, so a task without a manager behind it does not wait unseen.
  -- A manager who may not review it does not count, and a Super Admin does, whatever they are here.
  declare r record; begin for r in select * from (values('lead','lead'),(null,'admin,chief,owner'),('md','admin,chief,owner'),('stranger','stranger'),('far head','admin,chief,owner'),('blocked','admin,chief,owner')) x(boss,want) loop
    if r.boss='stranger' then insert into private.platform_administrators(user_id) values(pg_temp.id('stranger')); end if;
    -- A head of another department whom an Owner chose, and a lead who may not change tasks.
    if r.boss='far head' then update public.workspace_members set role='head',department_code='CR' where user_id=pg_temp.id('lead'); end if;
    if r.boss='blocked' then update public.workspace_members set role='lead',department_code='DG' where user_id=pg_temp.id('lead');
      insert into private.workspace_member_section_levels(workspace_id,user_id,levels,blocked_functions) values(w,pg_temp.id('lead'),'{}','{tasks.update}') on conflict(workspace_id,user_id) do update set blocked_functions=excluded.blocked_functions; end if;
    alter table private.workspace_staff_settings disable trigger user;
    update private.workspace_staff_settings set reports_to=pg_temp.id(case when r.boss in ('far head','blocked') then 'lead' else r.boss end) where user_id=pg_temp.id('member');
    alter table private.workspace_staff_settings enable trigger user;
    perform pg_temp.adds('member','own idea '||coalesce(r.boss,'alone'),'member','{}'); perform pg_temp.ask('member',format('public.move_task(%L,%L,''doing'')',w,pg_temp.task('own idea '||coalesce(r.boss,'alone')))); delete from private.portal_notification_events;
    perform pg_temp.is(pg_temp.ask('member',format('public.move_task(%L,%L,''review'')',w,pg_temp.task('own idea '||coalesce(r.boss,'alone'))))->>'refused',null,'to review');
    perform pg_temp.is(pg_temp.told('review'),r.want,'told that it is ready, with '||coalesce(r.boss,'nobody')||' as the manager');
  end loop; end;
  delete from private.platform_administrators where user_id=pg_temp.id('stranger'); update private.workspace_member_section_levels set blocked_functions='{}' where user_id=pg_temp.id('lead');
  update private.workspace_staff_settings set reports_to=pg_temp.id('lead') where user_id=pg_temp.id('member'); delete from public.tasks;
  perform pg_temp.adds('owner','mine','owner',jsonb_build_object('due_on',today-2)); delete from private.portal_notification_events; perform private.inbox_reminders();
  perform pg_temp.is(pg_temp.told('late'),'nobody','an owner is their own manager');
  -- A missed morning loses nothing, and nothing older comes.
  perform pg_temp.adds('owner','three days','member',jsonb_build_object('due_on',today-3)); perform pg_temp.adds('owner','four days','member',jsonb_build_object('due_on',today-4)); perform private.inbox_reminders();
  perform pg_temp.is((select string_agg(t.title,',') from private.portal_notification_events n join public.tasks t on t.id=n.resource_id where n.detail_code='late' and t.title<>'mine'),'three days','the third morning is the last');
end $$;

-- 10. The risk, the same for everyone who reads the task.
do $$ declare today date:=(now() at time zone 'Africa/Cairo')::date; w uuid:=pg_temp.id('a'); r record; begin
  delete from public.tasks;
  for r in select * from (values('late in review',-1,'review','4'),('today',0,'todo','3'),('tomorrow',1,'backlog','3'),('tomorrow, started',1,'doing','0'),('in two days',2,'todo','2'),('in three days',3,'todo','2'),('in three days, started',3,'changes','0'),('in four days',4,'todo','0'),
    ('late but done',-1,'done','0'),('late but cancelled',-1,'cancelled','0'),('no date',null,'todo','0')) x(n,days,state,want) loop
    insert into public.tasks(workspace_id,title,assignee,created_by,due_on,status) values(w,r.n,pg_temp.id('rep'),pg_temp.id('rep'),today+r.days,r.state);
    foreach r.state in array array['rep','leader','viewer'] loop
      perform pg_temp.is(pg_temp.ask(r.state,format('(select risk from public.tasks_with_logged_time(%L,null,null,%L,''all'',''all'',null,null,false))',w,pg_temp.task(r.n)))#>>'{}',r.want,r.n||' for '||r.state); end loop; end loop;
  -- The next tasks on Today: by time within a day, with the client.
  insert into public.tasks(workspace_id,title,assignee,created_by,due_on,due_time,client_account_id) values(w,'at two',pg_temp.id('sam'),pg_temp.id('sam'),today,'14:00',null),(w,'at nine',pg_temp.id('sam'),pg_temp.id('sam'),today,'09:00',pg_temp.id('acme'));
  perform pg_temp.is((select string_agg(concat_ws(' ',q->>'title',q->>'due_time',(q->>'client_account_id' is not null)::text),', ' order by n) from jsonb_array_elements(pg_temp.ask('sam',format('public.mission_control_period(%L,true,true,false,%L,%L)',w,today,today))->'queue') with ordinality x(q,n)),
    'at nine 09:00:00 true, at two 14:00:00 false','the next tasks'); delete from public.tasks where title like 'at %';
  update public.tasks set status='cancelled' where title='no date';
  perform pg_temp.is(pg_temp.reads('rep',format('select title||risk from public.tasks_with_logged_time(%L,null,null,%L,''all'',''all'',null,null,false)',w,pg_temp.task('no date'))),'no date0','a cancelled task still opens');
  -- Five open tasks on one day make it a busy one, also for somebody who sees only one of them.
  insert into public.tasks(workspace_id,title,assignee,created_by,due_on) select w,'busy '||n,pg_temp.id('rep'),pg_temp.id(case n when 1 then 'sam' else 'rep' end),today+7 from generate_series(1,5) n;
  perform pg_temp.is(pg_temp.reads('sam',format('select title||risk from public.tasks_with_logged_time(%L,null,null,null,''all'',''all'',null,null,false)',w)),'busy 11','a busy day');
  update public.tasks set status='cancelled' where title='busy 5';
  perform pg_temp.is(pg_temp.reads('sam',format('select title||risk from public.tasks_with_logged_time(%L,null,null,null,''all'',''all'',null,null,false)',w)),'busy 10','four are not busy');
end $$;

-- 11. Time on a task counts for its client, or for the client of its project, for who works for the client. Nobody loses the timer.
do $$ declare w uuid:=pg_temp.id('a'); r record; begin
  delete from public.tasks;
  -- "acme" is the client itself, the others are projects.
  for r in select * from (values('member','work','Acme'),('analyst','work','none'),('member','free work','none'),('member','acme','Acme'),('analyst','acme','none'),('owner','acme','none')) x(who,project,want) loop
    insert into public.tasks(workspace_id,project_id,client_account_id,title,assignee,created_by) values(w,case when r.project<>'acme' then pg_temp.id(r.project) end,
      case when r.project='acme' then pg_temp.id('acme') end,r.who||r.project,pg_temp.id(r.who),pg_temp.id(r.who));
    perform pg_temp.is(pg_temp.does(r.who,format('public.change_live_timer(%L,''start'',null,%L,'''',''task'',null)',w,pg_temp.task(r.who||r.project))),'done',r.who||' starts the timer');
    perform pg_temp.is((select coalesce(a.name,'none') from public.time_entries e left join public.time_accounts a on a.id=e.account_id where e.task_id=pg_temp.task(r.who||r.project)),r.want,'the client of the time of '||r.who);
    delete from public.time_entries;
    perform pg_temp.is(pg_temp.does(r.who,format('public.log_account_cairo_time(%L,%L,'''',''task'',(now() at time zone ''Africa/Cairo'')::date-1,''10:00'',''11:00'',null,null)',w,pg_temp.task(r.who||r.project))),'done',r.who||' writes the time by hand');
    perform pg_temp.is((select coalesce(a.name,'none') from public.time_entries e left join public.time_accounts a on a.id=e.account_id where e.task_id=pg_temp.task(r.who||r.project)),r.want,'the same client by hand for '||r.who); end loop;
end $$;

-- An ended client gets no new time, and the timer still starts.
do $$ declare w uuid:=pg_temp.id('a'); work text; begin
  delete from public.time_entries; update public.time_accounts set archived_at=now() where id=pg_temp.id('acme');
  foreach work in array array['memberwork','memberacme'] loop
    perform pg_temp.is(pg_temp.does('member',format('public.change_live_timer(%L,''start'',null,%L,'''',''task'',null)',w,pg_temp.task(work))),'done','the timer on '||work);
    perform pg_temp.is((select count(*)||'/'||count(account_id) from public.time_entries),'1/0','without the client on '||work); delete from public.time_entries; end loop;
end $$;

-- Hours count on the day their entry starts. A timer goes on in an entry of today with the same work type, unless another note was typed.
-- Otherwise the earlier time is saved and a new entry starts. The result reads: days ago, state, hours, work type, note.
do $$ declare w uuid:=pg_temp.id('a'); work uuid:=pg_temp.task('memberwork'); today date:=(now() at time zone 'Africa/Cairo')::date; entry uuid; r record; begin
  for r in select * from (values
    ('stopped',1,'start','task','','1 stopped 1 task draft, 0 running 0 task'),
    ('paused',1,'start','task','','1 stopped 1 task draft, 0 running 0 task'),
    ('paused',1,'resume','task','','1 stopped 1 task draft, 0 running 0 task draft'),
    ('running',1,'start','task','','1 running 1 task draft'),
    ('stopped',0,'start','task','','0 running 1 task draft'),
    ('stopped',0,'start','task','draft','0 running 1 task draft'),
    ('stopped',0,'start','task','call','0 stopped 1 task draft, 0 running 0 task call'),
    ('stopped',0,'start','meeting','','0 stopped 1 task draft, 0 running 0 meeting'),
    ('paused',0,'resume','task','','0 running 1 task draft'),
    ('paused',0,'start','task','call','0 stopped 1 task draft, 0 running 0 task call'),
    ('paused',0,'start','meeting','','0 stopped 1 task draft, 0 running 0 meeting'),
    ('running',0,'start','task','','0 running 1 task draft'),
    ('running',0,'start','task','call','0 stopped 1 task draft, 0 running 0 task call'),
    ('returned',0,'start','task','','0 stopped 1 task draft, 0 running 0 task'),
    ('approved',0,'start','task','','0 stopped 1 task draft, 0 running 0 task')) x(was,ago,command,kind,typed,want) loop
    insert into public.time_entries(workspace_id,user_id,task_id,note,state,started_at,resumed_at,ended_at,elapsed_seconds,review_status,review_rating,review_note,reviewed_by,reviewed_at)
      select w,pg_temp.id('member'),work,'draft',case when r.was in ('running','paused') then r.was else 'stopped' end,d,case r.was when 'running' then d end,
        case when r.was not in ('running','paused') then d end,3600,case when r.was in ('returned','approved') then r.was else 'pending' end,
        case r.was when 'approved' then 5 end,case r.was when 'returned' then 'Which client?' else '' end,
        case when r.was in ('returned','approved') then pg_temp.id('owner') end,case when r.was in ('returned','approved') then now() end
      from (select case r.ago when 0 then now() else (today-1+time '09:00') at time zone 'Africa/Cairo' end) x(d) returning id into entry;
    perform pg_temp.is(pg_temp.does('member',format('public.change_live_timer(%L,%L,%L,%L,%L,%L,null)',w,r.command,case r.command when 'resume' then entry end,
      case r.command when 'start' then work end,r.typed,r.kind)),'done',r.command||' after '||r.was);
    perform pg_temp.is((select string_agg(concat_ws(' ',today-(e.started_at at time zone 'Africa/Cairo')::date,e.state,e.elapsed_seconds/3600,e.entry_kind,nullif(e.note,'')),', ' order by e.started_at)
      from public.time_entries e),r.want,concat_ws(' ',r.command,r.kind,r.typed,'after',r.was,r.ago,'days ago'));
    delete from public.time_entries;
  end loop;

  -- A corrected note or work type keeps the hours of an entry that ended on another day. New times count from start to end on one day. The result reads: seconds, days until the end, note.
  insert into public.time_entries(workspace_id,user_id,task_id,note,state,started_at,ended_at,elapsed_seconds)
    values(w,pg_temp.id('member'),work,'draft','stopped',(today-2+time '22:00:00.25') at time zone 'Africa/Cairo',(today-1+time '01:30:00.25') at time zone 'Africa/Cairo',7200) returning id into entry;
  for r in select * from (values
    ('member','public.log_account_cairo_time(%1$L,%2$L,''better'',''meeting'',%4$L,''22:00'',''01:30'',%3$L,null)','done','7200 1 better'),
    ('owner','public.correct_reviewed_time_entry(%1$L,%3$L,''best'',''meeting'',%4$L,''22:00'',''01:30'',''Typing error'')','done','7200 1 best'),
    ('member','public.log_account_cairo_time(%1$L,%2$L,''best'',''meeting'',%4$L,''21:00'',''01:30'',%3$L,null)','23514','7200 1 best'),
    ('member','public.log_account_cairo_time(%1$L,%2$L,''best'',''meeting'',%4$L,''22:00'',''22:30'',%3$L,null)','done','1800 0 best')) x(who,call,want,after) loop
    perform pg_temp.is(pg_temp.does(r.who,format(r.call,w,work,entry,today-2)),r.want,'a correction by the '||r.who);
    perform pg_temp.is((select concat_ws(' ',e.elapsed_seconds,(e.ended_at at time zone 'Africa/Cairo')::date-(e.started_at at time zone 'Africa/Cairo')::date,e.note) from public.time_entries e where e.id=entry),
      r.after,'the hours after the correction by the '||r.who);
  end loop;
  delete from public.time_entries;
end $$;

-- 12. The assistant never learns a lead, and an account with tasks can be deleted.
do $$ declare w uuid:=pg_temp.id('a'); seen jsonb; before jsonb; begin
  perform pg_temp.adds('rep','for the assistant','rep','{"lead_id":"ada"}');
  perform set_config('request.jwt.claims','{"client_id":"assistant"}',true);
  perform pg_temp.is(pg_temp.ask('owner',format('public.task_leads(%L,array[%L]::uuid[])',w,pg_temp.task('for the assistant')))::text,'{}','no names');
  perform pg_temp.is(pg_temp.thread('owner','for the assistant')::text,'null','no comments');
  perform set_config('request.jwt.claims','',true);
  -- It clears a date, and the time with it.
  perform pg_temp.changes('rep','for the assistant','{"due_on":"2027-01-05","due_time":"09:15"}');
  insert into private.agent_workspace_grants(workspace_id,user_id,oauth_client_id,resource_uri,expires_at,management_enabled) values(w,pg_temp.id('owner'),'assistant','https://tasks.test/api/mcp',now()+interval '1 hour',true);
  perform set_config('request.jwt.claims','{"client_id":"assistant","aud":"https://tasks.test/api/mcp"}',true);
  perform pg_temp.is(pg_temp.does('owner',format('public.agent_workspace_operation(''https://tasks.test/api/mcp'',%L,''update_task'',%L)',w,jsonb_build_object('record_id',pg_temp.task('for the assistant'),'due_on',null))),'done','the assistant clears the date');
  -- It adds a task without a project too, but a campaign still needs its project. What it reads says nothing about a lead.
  perform pg_temp.is(pg_temp.does('owner',format('public.agent_workspace_operation(''https://tasks.test/api/mcp'',%L,''create_task'',''{"title":"from the assistant"}'')',w)),'done','the assistant adds a task without a project');
  perform pg_temp.is(pg_temp.does('owner',format('public.agent_workspace_operation(''https://tasks.test/api/mcp'',%L,''create_task'',%L)',w,jsonb_build_object('title','no','campaign_id',pg_temp.id('campaign')))),'23514','a campaign without its project');
  perform pg_temp.is(((pg_temp.ask('owner',format('public.agent_workspace_operation(''https://tasks.test/api/mcp'',%L,''list_records'',%L)',w,jsonb_build_object('record_type','task','record_id',pg_temp.task('for the assistant'))))->0) ?| array['lead_id','deal_id','due_time'])::text,'false','the list says nothing about the lead');
  perform set_config('request.jwt.claims','',true); perform pg_temp.is((select concat_ws('/',due_on,due_time) from public.tasks where title='for the assistant'),'','date and time are away');
  -- Nor does the assistant help an Admin to approve their own work.
  perform pg_temp.adds('owner','own work','admin'); perform pg_temp.moves('admin','own work','doing'); perform pg_temp.moves('admin','own work','review');
  insert into private.agent_workspace_grants(workspace_id,user_id,oauth_client_id,resource_uri,expires_at,management_enabled) values(w,pg_temp.id('admin'),'assistant','https://tasks.test/api/mcp',now()+interval '1 hour',true);
  perform set_config('request.jwt.claims','{"client_id":"assistant","aud":"https://tasks.test/api/mcp"}',true);
  perform pg_temp.is(pg_temp.does('admin',format('public.agent_workspace_operation(''https://tasks.test/api/mcp'',%L,''update_task'',%L)',w,jsonb_build_object('record_id',pg_temp.task('own work'),'assignee_id',pg_temp.id('lead'))))
    ||pg_temp.does('admin',format('public.agent_workspace_operation(''https://tasks.test/api/mcp'',%L,''review_task'',%L)',w,jsonb_build_object('record_id',pg_temp.task('own work'),'assignee_id',pg_temp.id('lead'),'status','approved','rating',5)))
    ||pg_temp.does('admin',format('public.agent_workspace_operation(''https://tasks.test/api/mcp'',%L,''update_task'',%L)',w,jsonb_build_object('record_id',pg_temp.task('own work'),'assignee_id',pg_temp.id('admin')))),'donedonedone','away, approved, back');
  perform set_config('request.jwt.claims','',true); perform pg_temp.is((select status from public.tasks where title='own work'),'review','it waits for a review again');
  -- Whoever leads a CRM team reads the same numbers on the Overview as on Tasks. The people of the team stay out of the own team.
  perform set_config('request.jwt.claims','',true);
  insert into tests.crm_access(workspace_id,user_id,role_code,teams) values(w,pg_temp.id('other head'),'team_leader','{South}');
  before:=pg_temp.ask('other head',format('public.command_center_range_analytics(%L,(now() at time zone ''Africa/Cairo'')::date-1,(now() at time zone ''Africa/Cairo'')::date)',w));
  insert into public.projects(workspace_id,name) values(w,'Only sales');
  perform pg_temp.adds('owner','late sale','rep'); update public.tasks set project_id=(select id from public.projects where name='Only sales') where title='late sale'; update public.tasks set due_on=current_date-3 where title='late sale';
  seen:=pg_temp.ask('other head',format('public.command_center_range_analytics(%L,(now() at time zone ''Africa/Cairo'')::date-1,(now() at time zone ''Africa/Cairo'')::date)',w));
  perform pg_temp.is(concat_ws('/',(seen#>>'{tasks,active}')::int+(seen#>>'{tasks,review}')::int,seen#>>'{tasks,overdue}'),pg_temp.reads('other head','select count(*) filter(where status not in (''approved'',''done'',''cancelled''))||''/''||count(*) filter(where status not in (''approved'',''done'',''cancelled'') and due_on<(now() at time zone ''Africa/Cairo'')::date) from public.tasks'),'open and late tasks of a head with a CRM team');
  perform pg_temp.ok((seen#>>'{tasks,overdue}')::int>0 and not seen->'members' @> jsonb_build_array(jsonb_build_object('id',pg_temp.id('rep'))),'the late one counts, its person is not in the own team');
  perform pg_temp.ok(seen#>'{tasks,assigned}'=before#>'{tasks,assigned}' and seen->'projects'=before->'projects','the work of the period and its projects stay those of the own people');
  delete from public.crm_workspace_access where user_id=pg_temp.id('other head'); delete from public.tasks where title='late sale'; delete from public.projects where name='Only sales';
  -- A finished task stays as it was reviewed. Giving it to somebody else is still possible.
  perform pg_temp.adds('owner','approved one','lead'); update public.tasks set status='approved',review_rating=5 where title='approved one';
  perform set_config('request.jwt.claims','{"client_id":"assistant","aud":"https://tasks.test/api/mcp"}',true);
  perform pg_temp.is(pg_temp.does('owner',format('public.agent_workspace_operation(''https://tasks.test/api/mcp'',%L,''update_task'',%L)',w,jsonb_build_object('record_id',pg_temp.task('approved one'),'title','Another text')))
    ||pg_temp.does('owner',format('public.agent_workspace_operation(''https://tasks.test/api/mcp'',%L,''update_task'',%L)',w,jsonb_build_object('record_id',pg_temp.task('approved one'),'assignee_id',pg_temp.id('member')))),'PT409done','the assistant and a finished task');
  perform set_config('request.jwt.claims','',true);
  perform pg_temp.says('rep','for the assistant','{"text":"Stays"}');
  delete from public.time_entries; update public.tasks set assignee=null; delete from public.workspace_members where user_id=pg_temp.id('rep'); delete from auth.users where id=pg_temp.id('rep');
  perform pg_temp.is((select c->>'by'||':'||(c->>'text') from jsonb_array_elements(pg_temp.thread('owner','for the assistant')->'comments') c),'Former member:Stays','the comment stays, the name goes');
  perform pg_temp.is(pg_temp.says('owner','for the assistant','{"text":"Next"}')||pg_temp.moves('owner','for the assistant','doing')||pg_temp.changes('owner','for the assistant','{"priority":"low"}'),'donedonedone','and people go on working with the task');
end $$;
rollback;
