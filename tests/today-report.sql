begin;
-- Follow-up risk, the Today page, targets for a week, a month and a quarter, and the one report.
create temp table people(name text primary key,id uuid default gen_random_uuid(),role text,teams text[] default '{}');
create temp table known(name text primary key,id uuid default gen_random_uuid());
insert into people(name,role,teams) values('boss',null,'{}'),('manager','sales_manager','{East}'),('leader','team_leader','{East}'),
  ('ann','sales_agent','{East}'),('bob','telesales','{East}'),('wes','sales_agent','{West}'),('marketing','marketing','{}'),
  ('md','management','{}'),('settings','crm_admin','{}'),('outsider',null,'{}');
insert into known(name) values('a'),('b');
grant select on people,known to authenticated,anon;

create function pg_temp.id(n text) returns uuid language sql as $$ select id from people where name=n union all select id from known where name=n $$;
create function pg_temp.ok(fact boolean,label text) returns void language plpgsql as $$ begin if fact is not true then raise exception 'Not true: %',label; end if; end $$;
create function pg_temp.is(got text,want text,label text) returns void language plpgsql as $$ begin
  if got is distinct from want then raise exception '%: got %, expected %',label,coalesce(got,'nothing'),coalesce(want,'nothing'); end if; end $$;
-- One request of the browser: the answer, or the error code.
create function pg_temp.ask(who text,call text) returns jsonb language plpgsql as $$
declare answer jsonb;
begin
  perform set_config('request.jwt.claim.sub',coalesce(pg_temp.id(who)::text,''),true);
  perform set_config('role',case who when 'signed out' then 'anon' else 'authenticated' end,true);
  begin execute 'select to_jsonb(('||call||'))' into answer;
  exception when others then answer:=jsonb_build_object('refused',sqlstate); end;
  perform set_config('role','none',true);
  return coalesce(answer,'null');
end $$;
create function pg_temp.did(who text,cmd jsonb) returns uuid language plpgsql as $$
declare r jsonb:=pg_temp.ask(who,format('public.crm_command(%L,%L,%L)',pg_temp.id('a'),gen_random_uuid(),cmd));
begin perform pg_temp.is(r->>'refused',null,who||' '||cmd::text); return (r->>'id')::uuid; end $$;
create function pg_temp.find(who text,section text,filter jsonb default '{}') returns jsonb language sql as $$
  select pg_temp.ask(who,format('public.crm_find(%L,%L,%L,0)',pg_temp.id('a'),section,filter)) $$;
create function pg_temp.total(who text,section text,filter jsonb default '{}') returns int language sql as $$ select (pg_temp.find(who,section,filter)#>>'{listing,total}')::int $$;
create function pg_temp.report(who text,filter jsonb default '{}') returns jsonb language sql as $$
  select pg_temp.ask(who,format('public.crm_report(%L,%L,false)',pg_temp.id('a'),filter)) $$;
create function pg_temp.targets(who text,cmd jsonb default '{}') returns jsonb language sql as $$
  select pg_temp.ask(who,format('public.crm_targets(%L,%L)',pg_temp.id('a'),'{"kind":"data"}'::jsonb||cmd)) $$;
create function pg_temp.add(lead text,owner text,team text,n int,source text default 'Meta') returns void language sql as $$
  insert into known values(lead,pg_temp.did('boss',jsonb_build_object('kind','create','name','Customer '||lead,'phone','+2010000000'||lpad(n::text,2,'0'),
    'interest','Villa','owner',pg_temp.id(owner),'team',team,'source',source))) $$;
-- Moves the clock of one lead: when its owner got it, the first try, the last contact, and the next follow-up.
create function pg_temp.clock(lead text,given interval,tried interval,touched interval,next interval) returns void language sql as $$
  update public.crm_lead_records set assigned_at=now()-given,received_at=now()-given,attempt=now()-tried,last_contact_at=now()-touched where id=pg_temp.id(lead);
  delete from private.crm_tasks where lead_id=pg_temp.id(lead);
  insert into private.crm_tasks(workspace_id,lead_id,kind,due) select pg_temp.id('a'),pg_temp.id(lead),'followup',now()+next where next is not null $$;
create function pg_temp.rule(who text,lead text) returns text language sql as $$
  select coalesce(pg_temp.find(who,'crmLeads','{"size":"100"}')#>>array['listing','risks',pg_temp.id(lead)::text,'rule'],'low') $$;

do $$
declare a uuid:=pg_temp.id('a'); b uuid:=pg_temp.id('b'); cfg jsonb;
begin
  insert into auth.users(id,email,email_confirmed_at) select id,id||'@today.test',now() from people;
  update private.account_approvals set approved_at=now() where approved_at is null;
  insert into public.organizations(id,name) values(a,'Today');
  insert into public.workspaces(id,organization_id,name) values(a,a,'One'),(b,a,'Two');
  insert into public.workspace_members(workspace_id,user_id,role,display_name)
    select case name when 'outsider' then b else a end,id,case when name in ('boss','outsider') then 'admin' else 'member' end,initcap(name) from people;
  insert into tests.crm_access(workspace_id,user_id,role_code,teams) select a,id,role,teams from people where role is not null;
  -- Every day is a working day of 1439 minutes, so one working day late is one day late.
  cfg:=pg_temp.ask('boss',format('public.crm_intake(%L,%L)',a,jsonb_build_object('kind','routing','routing',private.crm_routing_config(a)||
    '{"zone":"UTC","days":[1,2,3,4,5,6,7],"opens":"00:00","closes":"23:59"}')));
  perform pg_temp.is(cfg->>'refused',null,'routing');
end $$;

-- 1. The rules, each at its exact limit. The limits here are 1 to 4 days back.
do $$ declare r record; t timestamptz:='2026-06-10 12:00Z'; s interval:='1 second'; begin
  for r in select * from (values
    ('one second more than a working day late',t-interval '1 day'-s,t-interval '1 day'-s,null,t,'late'),
    ('exactly one working day late',t-interval '1 day',t-interval '1 day',null,t,null),
    ('no attempt at the limit',null,null,t-interval '2 days',t,'attempt'),
    ('one second left for the first attempt',null,null,t-interval '2 days'+s,t,null),
    ('high limit without contact, nothing planned',null,null,null,t-interval '4 days','quiet'),
    ('one second before it',null,null,null,t-interval '4 days'+s,'unplanned'),
    ('contact now, nothing planned',null,null,null,t,'unplanned'),
    ('medium limit without contact, meeting planned',null,t,null,t-interval '3 days','silent'),
    ('one second before that',null,t,null,t-interval '3 days'+s,null),
    ('no contact for long, but planned',null,t,null,t-interval '9 days','silent'),
    ('a late follow-up comes first',t-interval '5 days',t-interval '5 days',t-interval '9 days',t-interval '9 days','late')
  ) x(label,follow,next,waiting,contact,want) loop
    perform pg_temp.is(private.crm_risk(r.follow,r.next,r.waiting,r.contact,t-interval '1 day',t-interval '2 days',t-interval '4 days',t-interval '3 days'),r.want,r.label);
  end loop;
end $$;

-- 2. The same rules on real leads, for the list, the badge and the record.
select pg_temp.add('late','ann','East',1),pg_temp.add('nearly late','ann','East',2),pg_temp.add('new','ann','East',3),pg_temp.add('not called','ann','East',4),
  pg_temp.add('quiet','bob','East',5),pg_temp.add('unplanned','bob','East',6),pg_temp.add('silent','bob','East',7),pg_temp.add('fine','bob','East',8),
  pg_temp.add('west','wes','West',9,'Website'),pg_temp.add('stopped','ann','East',10);
select pg_temp.clock('late','4 days','4 days','2 hours','-1 day -5 minutes'),pg_temp.clock('nearly late','4 days','4 days','2 hours','-23 hours -55 minutes'),
  pg_temp.clock('new','1 minute',null,null,null),pg_temp.clock('not called','3 hours',null,null,null),
  pg_temp.clock('quiet','9 days','9 days','5 days 1 minute',null),pg_temp.clock('unplanned','9 days','9 days','4 days 23 hours',null),
  pg_temp.clock('silent','9 days','9 days','3 days 1 minute','2 hours'),pg_temp.clock('fine','9 days','9 days','2 days 23 hours','2 hours'),
  pg_temp.clock('west','9 days','9 days','9 days','-4 days'),pg_temp.clock('stopped','9 days','9 days','9 days','-4 days');
update private.crm_people set opt_out=true where id=(select person_id from public.crm_lead_records where id=pg_temp.id('stopped'));
do $$ declare r record; f jsonb; begin
  for r in select * from (values('late','late'),('nearly late','low'),('new','low'),('not called','attempt'),('quiet','quiet'),('unplanned','unplanned'),
    ('silent','silent'),('fine','low'),('west','late'),('stopped','low')) x(lead,want) loop
    perform pg_temp.is(pg_temp.rule('boss',r.lead),r.want,'the list on '||r.lead);
    perform pg_temp.is(coalesce(pg_temp.ask('boss',format('public.crm_record(%L,%L,''read'')',pg_temp.id('a'),pg_temp.id(r.lead)))#>>'{risk,rule}','low'),r.want,'the record of '||r.lead);
  end loop;
  f:=pg_temp.find('boss','crmLeads','{"view":"high"}');
  perform pg_temp.is(f#>>'{listing,total}','4','leads with a high risk');
  perform pg_temp.is(f#>>'{listing,views,high}','4','the number says the same');
  perform pg_temp.is(f#>>'{listing,views,medium}','2','leads with a medium risk');
  perform pg_temp.is(pg_temp.total('boss','crmLeads','{"view":"medium"}')::text,'2','and their list');
  perform pg_temp.is((f#>>array['listing','risks',pg_temp.id('late')::text,'at'])::timestamptz::text,(now()-interval '1 day 5 minutes')::text,'the badge knows since when');
  f:=pg_temp.find('boss','crmLeads','{"sort":"risk"}')#>'{listing,order}';
  perform pg_temp.ok((select bool_and(f->>n in (select id::text from known where name in ('late','not called','quiet','west'))) from generate_series(0,3) n),'high risk first');
end $$;
-- A closed lead has no risk, however late it was.
do $$ begin
  update public.crm_lead_records set closed='lost' where id=pg_temp.id('late');
  perform pg_temp.is(pg_temp.ask('boss',format('public.crm_record(%L,%L,''read'')',pg_temp.id('a'),pg_temp.id('late')))->>'risk',null,'the record of a closed lead');
  perform pg_temp.is(pg_temp.rule('boss','late'),'low','the list on a closed lead');
  raise sqlstate 'UNDO1'; exception when sqlstate 'UNDO1' then null;
end $$;

-- 3. The limits belong to the workspace.
create function pg_temp.limits(who text,risk jsonb) returns text language sql as $$
  select coalesce(pg_temp.ask(who,format('public.crm_command(%L,%L,%L)',pg_temp.id('a'),gen_random_uuid(),
    jsonb_build_object('kind','configure','config',private.crm_rules(pg_temp.id('a'))||jsonb_build_object('risk',risk))))->>'refused','saved') $$;
do $$ declare bad jsonb; begin
  perform pg_temp.is(private.crm_rules(pg_temp.id('a'))->>'risk','{"highDays": 5, "lateDays": 1, "mediumDays": 3}','starting limits');
  perform pg_temp.is(pg_temp.limits('manager','{"lateDays":2,"highDays":10,"mediumDays":4}'),'42501','only settings managers change them');
  foreach bad in array array['{"lateDays":0,"highDays":5,"mediumDays":3}','{"lateDays":1,"highDays":3,"mediumDays":5}','{"lateDays":1,"highDays":999,"mediumDays":3}',
    '{"lateDays":1,"highDays":5}','{"lateDays":1,"highDays":5,"mediumDays":3,"more":1}']::jsonb[] loop
    perform pg_temp.is(pg_temp.limits('boss',bad),'23514',bad::text); end loop;
  perform pg_temp.is(pg_temp.limits('boss','{"lateDays":2,"highDays":10,"mediumDays":4}'),'saved','new limits');
  perform pg_temp.is(pg_temp.rule('boss','late'),'low','one day late is fine now');
  perform pg_temp.is(pg_temp.rule('boss','west'),'late','four days is not');
  perform pg_temp.is(pg_temp.rule('boss','quiet'),'unplanned','five quiet days are medium now');
  perform pg_temp.is(pg_temp.rule('boss','silent'),'low','and three planned ones are low');
end $$;
-- A page that was open before the update sends no risk limits. They stay as they are.
do $$ begin
  perform pg_temp.is(pg_temp.ask('boss',format('public.crm_command(%L,%L,%L)',pg_temp.id('a'),gen_random_uuid(),
    jsonb_build_object('kind','configure','config',private.crm_rules(pg_temp.id('a'))-'risk')))->>'refused',null,'settings without limits');
  perform pg_temp.is(private.crm_rules(pg_temp.id('a'))#>>'{risk,highDays}','10','kept');
  perform pg_temp.is(pg_temp.limits('boss','{"lateDays":1,"highDays":5,"mediumDays":3}'),'saved','back');
end $$;

-- 4. Today: one page. What a person sees follows the role, and every number opens a list with the same count.
do $$ declare r record; f jsonb; p jsonb; k text; begin
  for r in select * from (values('boss',10),('manager',9),('leader',9),('ann',5),('bob',4),('wes',1)) x(who,want) loop
    f:=pg_temp.find(r.who,'crmToday');
    perform pg_temp.is(f#>>'{listing,total}',r.want::text,'Today of '||r.who);
    for k in select unnest(array['late','high','medium','attempt','contact','meetings','followups','unassigned']) loop
      perform pg_temp.is(pg_temp.total(r.who,'crmToday',jsonb_build_object('view',k))::text,f#>>array['listing','views',k],r.who||' '||k);
    end loop;
    if r.who in ('boss','manager','leader') then
      perform pg_temp.ok(jsonb_array_length(f#>'{listing,people}')>=2,'people of '||r.who);
      for p in select * from jsonb_array_elements(f#>'{listing,people}') loop
        for k in select unnest(array['late','high','contact']) loop
          perform pg_temp.is(pg_temp.total(r.who,'crmToday',jsonb_build_object('view',k,'owner',p->>'id'))::text,p->>k,r.who||' opens '||k); end loop;
      end loop;
    else perform pg_temp.is(f#>>'{listing,people}',null,r.who||' sees no table of people'); end if;
  end loop;
  perform pg_temp.ok(not pg_temp.find('leader','crmToday')::text like '%'||pg_temp.id('wes')||'%','a Team Leader sees no other team');
  perform pg_temp.is(pg_temp.total('boss','crmToday','{"owner":"me"}')::text,'0','only my own');
  f:=pg_temp.find('ann','crmToday')#>'{listing,order}';
  perform pg_temp.ok((select bool_and(f->>n in (pg_temp.id('late')::text,pg_temp.id('not called')::text)) from generate_series(0,1) n),'high risk comes first');
  perform pg_temp.is(f->>2,pg_temp.id('nearly late')::text,'then what is late');
  foreach k in array array['marketing','md','settings','outsider','signed out'] loop
    perform pg_temp.is(pg_temp.find(k,'crmToday')->>'refused','42501','no leads for '||k); end loop;
  foreach k in array array['crmTeamToday','crmFollowUps','crmMeetings'] loop
    perform pg_temp.is(pg_temp.find('boss',k)->>'refused','23514',k||' is gone'); end loop;
end $$;

-- 5. The calendar shows everything, or only meetings.
insert into private.crm_tasks(workspace_id,lead_id,kind,due,ends) values(pg_temp.id('a'),pg_temp.id('fine'),'meeting',now()+interval '1 minute',now()+interval '1 hour');
do $$ declare m text:=to_char(now()+interval '1 minute','YYYY-MM'); begin
  perform pg_temp.ok(pg_temp.total('boss','crmCalendar',jsonb_build_object('month',m))>1,'the whole month');
  perform pg_temp.is(pg_temp.find('boss','crmCalendar',jsonb_build_object('month',m,'as','meetings'))#>>'{listing,order}',jsonb_build_array(pg_temp.id('fine'))::text,'only the meeting');
end $$;

-- 6. Targets for a week, a month and a quarter, with calls and a note.
create function pg_temp.aim(who text,cmd jsonb) returns text language sql as $$
  select coalesce(pg_temp.ask(who,format('public.crm_targets(%L,%L)',pg_temp.id('a'),'{"kind":"save"}'::jsonb||cmd))->>'refused','saved') $$;
-- Monday to Sunday with Friday, Saturday and one holiday off.
select pg_temp.is(private.crm_work_days('2026-06-01','2026-06-08','{"days":[1,2,3,4,7],"holidays":["2026-06-02"]}')::text,'4','working days');
do $$ declare r record; d date:=(now() at time zone 'UTC')::date; t jsonb; begin
  perform pg_temp.did('ann',jsonb_build_object('kind','call','id',pg_temp.id('late'),'outcome','Connected'));
  perform pg_temp.did('ann',jsonb_build_object('kind','call','id',pg_temp.id('late'),'outcome','No answer','due',now()+interval '3 days'));
  for r in select * from (values('week',date_trunc('week',d)::date,7),('month',date_trunc('month',d)::date,null),('quarter',date_trunc('quarter',d)::date,null)) x(period,start,days) loop
    perform pg_temp.is(pg_temp.aim('manager',jsonb_build_object('period',r.period,'on',d,'measure','calls','owner',pg_temp.id('ann'),'amount',10,'note','Call before noon')),'saved',r.period);
    t:=pg_temp.targets('manager',jsonb_build_object('period',r.period,'on',d));
    perform pg_temp.is(t->>'start',r.start::text,'start of the '||r.period);
    perform pg_temp.is(jsonb_array_length(t->'rows')::text,'1','one target in the '||r.period);
    perform pg_temp.ok(t->'rows'->0 @> jsonb_build_object('measure','calls','amount',10,'actual',2,'note','Call before noon','period',r.period),'calls count '||(t->'rows')::text);
    -- Today still counts, so the days left include it.
    perform pg_temp.is(t#>>'{rows,0,left}',(case r.period when 'week' then r.start+7 when 'month' then (r.start+interval '1 month')::date else (r.start+interval '3 months')::date end-d)::text,'days left in the '||r.period);
  end loop;
  perform pg_temp.is(jsonb_array_length(pg_temp.targets('ann')->'rows')::text,'3','Today shows every target that runs now');
  perform pg_temp.is(pg_temp.targets('ann','{"period":"week","on":"2020-01-01"}')#>>'{rows}','[]','an old week is empty');
  perform pg_temp.is(pg_temp.aim('manager',jsonb_build_object('period','week','on',d+6,'measure','calls','owner',pg_temp.id('ann'),'amount',20)),'saved','a day of that or the next week');
  for r in select * from (values('hour','calls','23514'),('day','calls','23514'),('week','emails','23514')) x(period,measure,want) loop
    perform pg_temp.is(pg_temp.aim('manager',jsonb_build_object('period',r.period,'on',d,'measure',r.measure,'owner',pg_temp.id('ann'),'amount',1)),r.want,r.period||' '||r.measure); end loop;
  perform pg_temp.is(pg_temp.aim('manager',jsonb_build_object('period','week','on','soon','measure','calls','owner',pg_temp.id('ann'),'amount',1)),'23514','a wrong date');
  perform pg_temp.is(pg_temp.aim('manager',jsonb_build_object('period','week','on',d,'measure','calls','owner',pg_temp.id('ann'),'amount',1,'note',repeat('x',501))),'23514','a long note');
  perform pg_temp.is(pg_temp.aim('manager',jsonb_build_object('period','week','on',d,'measure','calls','owner',pg_temp.id('wes'),'amount',1)),'42501','a person of another team');
  perform pg_temp.is(pg_temp.aim('ann',jsonb_build_object('period','week','on',d,'measure','calls','owner',pg_temp.id('ann'),'amount',1)),'42501','Sales set no targets');
  perform pg_temp.is(pg_temp.aim('manager',jsonb_build_object('period','month','on',d,'measure','won','team','East','amount',4)),'saved','a team target');
  perform pg_temp.is(pg_temp.aim('manager',jsonb_build_object('period','month','on',d,'measure','revenue','team','East','amount',900,'currency','EGP')),'saved','a money target');
  -- Management and Marketing see what teams have to reach, and no person.
  t:=pg_temp.targets('md');
  perform pg_temp.is(jsonb_array_length(t->'rows')::text,'2','team targets for Management');
  perform pg_temp.ok(t->'people'='[]' and t->>'canManage'='false' and not t::text like '%Ann%','no names for Management');
  perform pg_temp.is(jsonb_array_length(pg_temp.targets('marketing')->'rows')::text,'1','no money for Marketing');
  perform pg_temp.is(pg_temp.targets('settings')->>'refused','42501','a role without leads or reports');
  perform pg_temp.is(pg_temp.aim('md',jsonb_build_object('period','month','on',d,'measure','won','team','East','amount',4)),'42501','Management sets none');
end $$;

-- 7. The report. One lead counts once, and each number opens a list with the same count.
do $$ declare won uuid; lost uuid; begin
  update public.crm_lead_records set received_at=now()-interval '45 days' where id=pg_temp.id('stopped');
  update public.crm_lead_records set attempt=assigned_at+interval '30 minutes',connected=assigned_at+interval '90 minutes' where id in (pg_temp.id('quiet'),pg_temp.id('silent'));
  perform pg_temp.did('bob',jsonb_build_object('kind','qualify','id',pg_temp.id('quiet')));
  perform pg_temp.did('bob',jsonb_build_object('kind','deal','id',pg_temp.id('quiet'),'name','Won one','stage','won','value','1000','currency','EGP'));
  perform pg_temp.did('bob',jsonb_build_object('kind','deal','id',pg_temp.id('quiet'),'name','Lost one','value','50','currency','EGP','stage','lost','reason','Price is too high'));
  perform pg_temp.did('bob',jsonb_build_object('kind','deal','id',pg_temp.id('silent'),'name','Private one','value','70','currency','EGP','stage','lost','reason','Mr Private said no'));
  perform pg_temp.did('bob',jsonb_build_object('kind','deal','id',pg_temp.id('silent'),'name','Open one','value','300','currency','EGP'));
  perform pg_temp.did('ann',jsonb_build_object('kind','move','id',pg_temp.id('nearly late'),'stage','low-budget','reason','Budget'));
  -- Three that must not count: a deal lost before the period, a past meeting among the late follow-ups, and a call by Bob in the report of Ann.
  perform pg_temp.did('bob',jsonb_build_object('kind','deal','id',pg_temp.id('fine'),'name','Old one','value','5','currency','EGP','stage','lost','reason','Price is too high'));
  update private.crm_deals set closed_at=now()-interval '40 days' where lead_id=pg_temp.id('fine');
  insert into private.crm_tasks(workspace_id,lead_id,kind,due,ends,state) values(pg_temp.id('a'),pg_temp.id('fine'),'meeting',now()-interval '2 hours',now()-interval '1 hour','scheduled');
  insert into private.crm_activity_log(workspace_id,lead_id,author_id,credited_to,kind,event) values(pg_temp.id('a'),pg_temp.id('late'),pg_temp.id('bob'),pg_temp.id('bob'),'call','{"outcome":"Connected"}');
end $$;
do $$ declare r record; who text; f jsonb; k jsonb; begin
  foreach who in array array['boss','manager','leader','ann','bob'] loop
    foreach k in array array['{"period":"last30"}','{"period":"last30","team":"East"}','{"period":"last30","source":"Website"}','{}']::jsonb[] loop
      f:=pg_temp.report(who,k);
      perform pg_temp.is(f->>'refused',null,'report of '||who||k::text);
      for r in select * from (values
        ('{funnel,now,new}','crmLeads','{}','received'),('{funnel,now,contacted}','crmLeads','{"has":"contacted"}','received'),
        ('{funnel,now,qualified}','crmLeads','{"has":"qualified"}','received'),('{funnel,now,won}','crmLeads','{"state":"won"}','received'),
        ('{funnel,now,lost}','crmLeads','{"state":"lost"}','received'),
        ('{totals,inquiries}','crmLeads','{}','received'),('{totals,qualified}','crmLeads','{"has":"qualified"}','qualified'),
        ('{deals,open}','crmDeals','{"state":"open"}',null),('{totals,won}','crmDeals','{"state":"won"}','closed'),('{deals,lost}','crmDeals','{"state":"lost"}','closed')
      ) x(path,section,filter,dated) loop
        perform pg_temp.is(pg_temp.total(who,r.section,r.filter::jsonb||(k-'period')||case when r.dated is not null and k ? 'period' then jsonb_build_object(r.dated,k->>'period') else '{}' end)::text,
          f#>>r.path::text[],who||' '||k::text||' '||r.path);
      end loop;
    end loop;
  end loop;
  -- Weeks start on Sunday, and no lead is lost between them.
  f:=pg_temp.report('boss',jsonb_build_object('period',(current_date-100)||'..'||current_date));
  perform pg_temp.is(f->>'unit'||(select string_agg(distinct extract(dow from (d->>'day')::date)::text,',') from jsonb_array_elements(f->'trend') d),'week0','the weeks of the chart');
  perform pg_temp.is((select sum((d->>'inquiries')::int)::text from jsonb_array_elements(f->'trend') d),f#>>'{totals,inquiries}','every lead is in a week');
  f:=pg_temp.report('boss','{"period":"last30"}');
  perform pg_temp.is(f->'funnel'->>'now','{"new": 9, "won": 1, "lost": 1, "contacted": 3, "qualified": 1}','the steps');
  perform pg_temp.is(f#>>'{funnel,before,new}','1','against the period before');
  -- The first try after 30 minutes and the first contact after 90, for the two leads of Bob.
  perform pg_temp.ok((f#>>'{speed,attempt}')::numeric is not null and (f#>>'{speed,contact}')::numeric is not null,'speed');
  perform pg_temp.is(f#>>'{deals,reasons}','[{"count": 1, "reason": "Mr Private said no"}, {"count": 1, "reason": "Price is too high"}]','reasons');
  perform pg_temp.is(f#>>'{revenue}','[{"amount": 1000, "currency": "EGP"}]','money of the period');
  perform pg_temp.is(f#>>'{deals,value}','[{"amount": 300, "currency": "EGP"}]','money of the open deals');
  perform pg_temp.is(f#>>'{work,by}','person','people');
  perform pg_temp.ok(f#>'{work,rows}' @> '[{"label":"Ann","calls":2,"answered":1},{"label":"Bob","won":1,"open":3},{"label":"Wes","overdue":1}]','work '||(f#>>'{work,rows}'));
  -- The late follow-ups of a person open the same leads on Today.
  for r in select x->>'id' id,x->>'overdue' late from jsonb_array_elements(f#>'{work,rows}') x loop
    perform pg_temp.is(pg_temp.total('boss','crmToday',jsonb_build_object('view','late','owner',r.id))::text,r.late,'late follow-ups'); end loop;
end $$;

-- 8. Who sees what in the report.
do $$ declare f jsonb; who text; begin
  f:=pg_temp.report('ann','{"period":"last30"}');
  perform pg_temp.is(f#>>'{totals,inquiries}','4','Sales see their own numbers');
  perform pg_temp.is(jsonb_array_length(f#>'{work,rows}')::text,'1','and only their own row');
  perform pg_temp.is(pg_temp.report('bob','{"period":"last30"}')#>>'{revenue,0,amount}','1000','and the money of their own deals');
  perform pg_temp.is(pg_temp.report('leader')->>'revenue',null,'a Team Leader sees no money');
  perform pg_temp.ok(not pg_temp.report('leader')::text ~ 'EGP|1000','anywhere');
  perform pg_temp.is(pg_temp.report('manager')#>>'{revenue,0,amount}','1000','a Manager does');
  foreach who in array array['marketing','md'] loop
    f:=pg_temp.report(who,'{"period":"last30"}');
    perform pg_temp.is(f#>>'{totals,inquiries}','9','the whole workspace for '||who);
    perform pg_temp.is(f#>>'{work,by}','team','by team for '||who);
    perform pg_temp.ok(not f::text ~ '\y(Customer|Ann|Bob|Wes|Private)\y|2010000000','no names for '||who||' '||f::text);
    perform pg_temp.is(f#>>'{deals,reasons}','[{"count": 1, "reason": "Other"}, {"count": 1, "reason": "Price is too high"}]','reasons for '||who);
    perform pg_temp.is(pg_temp.find(who,'crmLeads')->>'refused','42501','no leads for '||who);
  end loop;
  -- A stage is a reason of the workspace, and capital letters make no second row.
  update private.crm_deals set reason=case reason when 'Price is too high' then 'Low Budget' else 'NOT INTERESTED' end where stage='lost' and closed_at>now()-interval '30 days';
  foreach who in array array['boss','md'] loop
    perform pg_temp.is(pg_temp.report(who,'{"period":"last30"}')#>>'{deals,reasons}','[{"count": 1, "reason": "Low Budget"}, {"count": 1, "reason": "Not interested"}]','stages as reasons for '||who); end loop;
  update private.crm_deals set reason='not interested ' where stage='lost' and reason='Low Budget';
  perform pg_temp.is(pg_temp.report('boss','{"period":"last30"}')#>>'{deals,reasons}','[{"count": 2, "reason": "Not interested"}]','one reason, one row');
  perform pg_temp.is(pg_temp.report('md')#>>'{revenue,0,amount}','1000','money for Management');
  perform pg_temp.ok(not pg_temp.report('marketing')::text like '%EGP%','no money for Marketing');
  foreach who in array array['settings','outsider','signed out'] loop
    perform pg_temp.is(pg_temp.report(who)->>'refused','42501','no report for '||who); end loop;
  perform pg_temp.is(pg_temp.report('boss','{"by":"owner"}')->>'refused','23514','people have their own table');
end $$;

-- 9. The speed in the report is the same working time as everywhere else.
do $$ declare a uuid:=pg_temp.id('a'); cfg jsonb; want numeric; begin
  update private.crm_routing_settings set config=config||'{"days":[1,2,3,4,7],"opens":"09:00","closes":"17:00","holidays":[]}' where workspace_id=a;
  update public.crm_lead_records set assigned_at=now()-interval '9 days',attempt=now()-interval '9 days'+n*interval '7 hours',connected=now()-interval '9 days'+n*interval '19 hours'
    from (select id k,row_number() over(order by name) n from known where name in ('late','new','not called','quiet','silent','fine')) x where id=k;
  cfg:=private.crm_routing_config(a);
  select round(avg(private.crm_response_minutes(assigned_at,attempt,cfg)),1) into want from public.crm_lead_records
    where workspace_id=a and deleted_at is null and assigned_at is not null and attempt>=(now() at time zone 'UTC')::date-29;
  perform pg_temp.is(pg_temp.report('boss','{"period":"last30"}')#>>'{speed,attempt}',want::text,'first attempt');
  select round(avg(private.crm_response_minutes(assigned_at,connected,cfg)),1) into want from public.crm_lead_records
    where workspace_id=a and deleted_at is null and assigned_at is not null and connected>=(now() at time zone 'UTC')::date-29;
  perform pg_temp.is(pg_temp.report('boss','{"period":"last30"}')#>>'{speed,contact}',want::text,'first contact');
  -- A working day of 8 hours: a follow-up may be 8 working hours late.
  perform pg_temp.ok(abs(private.crm_response_minutes((private.crm_risk_limits(a)->>'late')::timestamptz,now(),cfg)-480)<=1,'one working day');
end $$;
rollback;
