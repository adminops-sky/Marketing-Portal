begin;
-- Clients: who sees them, who changes them, the fee, what belongs to them, their leads and their health.
create temp table people(name text primary key,id uuid default gen_random_uuid(),role text,teams text[] default '{}',crm text);
create temp table known(name text primary key,id uuid default gen_random_uuid());
-- "Sky" works under "Accounts". The lead of Accounts reaches the clients of Sky, a member of Accounts does not.
insert into people(name,role,teams,crm) values('owner','owner','{}',null),('admin','admin','{}',null),('md','md','{Sky}','management'),('super',null,'{}',null),
  ('by hand','member','{}',null),('teammate','member','{Sky}',null),('lead above','lead','{Accounts}',null),('member above','member','{Accounts}',null),
  ('manager','member','{}',null),('analyst','analyst','{Sky}',null),('head','head','{Sky}',null),('viewer','viewer','{Sky}',null),('stranger','member','{}',null),
  ('rep','member','{Sky}','sales_agent'),('other rep','member','{West}','sales_agent'),('sales manager','member','{Sky}','sales_manager'),('marketing','member','{Sky}','marketing'),
  ('outsider','owner','{}',null);
insert into known(name) values('a'),('b'),('acme'),('beta'),('inner'),('far'),('old project');
grant select on people,known to authenticated,anon,service_role;

create function pg_temp.id(n text) returns uuid language sql as $$ select id from people where name=n union all select id from known where name=n $$;
create function pg_temp.know(n text,value uuid) returns void language sql as $$ insert into known values(n,value) on conflict(name) do update set id=excluded.id $$;
create function pg_temp.ok(fact boolean,label text) returns void language plpgsql as $$ begin if fact is not true then raise exception 'Not true: %',label; end if; end $$;
create function pg_temp.is(got text,want text,label text) returns void language plpgsql as $$ begin
  if got is distinct from want then raise exception '%: got %, expected %',label,coalesce(got,'nothing'),coalesce(want,'nothing'); end if; end $$;
create function pg_temp.act_as(who text) returns void language sql as $$ select set_config('request.jwt.claim.sub',coalesce(pg_temp.id(who)::text,''),true) $$;
-- One request of the browser: the answer, or the error code.
create function pg_temp.ask(who text,call text) returns jsonb language plpgsql as $$
declare answer jsonb;
begin
  perform pg_temp.act_as(who);
  delete from private.api_rate_buckets;
  perform set_config('role',case who when 'signed out' then 'anon' else 'authenticated' end,true);
  begin execute 'select to_jsonb(('||call||'))' into answer;
  exception when others then answer:=jsonb_build_object('refused',sqlstate); end;
  perform set_config('role','none',true);
  return coalesce(answer,'null');
end $$;
create function pg_temp.page(who text,client text default 'acme',ws text default 'a') returns jsonb language sql as $$
  select pg_temp.ask(who,format('public.client_page(%L,%L)',pg_temp.id(ws),pg_temp.id(client))) $$;
-- The client names on a person's Clients page.
create function pg_temp.sees(who text,ws text default 'a') returns text language sql as $$
  select case when x ? 'refused' then x->>'refused' else (select coalesce(string_agg(c->>'name',',' order by c->>'name'),'') from jsonb_array_elements(x->'clients') c) end
  from pg_temp.ask(who,format('public.client_list(%L)',pg_temp.id(ws))) x $$;
create function pg_temp.save(who text,change jsonb,client text default 'acme',seen int default null,ws text default 'a') returns text language sql as $$
  select coalesce(pg_temp.ask(who,format('public.save_client(%L,%L,%L,%L)',pg_temp.id(ws),pg_temp.id(client),
    coalesce(seen,(select version from public.time_accounts where id=pg_temp.id(client))),change))->>'refused','saved') $$;
create function pg_temp.reads(who text,query text) returns text language sql as $$ select pg_temp.ask(who,'select coalesce(string_agg(x::text,'','' order by x::text),'''') from ('||query||') q(x)')#>>'{}' $$;
-- Company Portfolio of workspace "a": the accounts, their history, the older single Page and its daily numbers.
create function pg_temp.portfolio(who text) returns text language sql as $$
  select concat_ws('|',pg_temp.reads(who,format('select display_name from public.social_accounts(%L)',pg_temp.id('a'))),
    pg_temp.reads(who,format('select h.metrics->>''followers'' from unnest(%L::uuid[]) account cross join lateral public.social_history(%L,account,current_date,current_date) h',
      (select array_agg(id) from private.social_accounts),pg_temp.id('a'))),
    pg_temp.reads(who,'select page_name from public.meta_portfolios'),pg_temp.reads(who,'select fb_followers from public.meta_daily_metrics')) $$;
create function pg_temp.crm(who text,cmd jsonb) returns jsonb language sql as $$
  select pg_temp.ask(who,format('public.crm_command(%L,%L,%L)',pg_temp.id('a'),gen_random_uuid(),cmd)) $$;
-- A form fills in a lead. The answer is its team.
create function pg_temp.send(ref text,phone text,interest text,account text default 'Main',extra jsonb default '{}') returns text language plpgsql as $$
declare answer jsonb;
begin
  perform pg_temp.act_as('nobody');
  answer:=private.crm_ingest_row(pg_temp.id('a'),'Facebook',account,false,
    jsonb_build_object('ref',ref,'name','Contact '||right(phone,2),'phone',phone,'interest',interest)||extra);
  perform pg_temp.know(ref,(answer->>'id')::uuid);
  return (select t.name from public.crm_lead_records l join private.teams t on t.workspace_id=l.workspace_id and t.id=l.team_id where l.id=(answer->>'id')::uuid);
end $$;
-- Whose a lead is: its client, its team and its agent.
create function pg_temp.place(lead uuid) returns text language sql as $$
  select concat_ws('/',coalesce(a.name,'none'),t.name,coalesce(p.name,'nobody')) from public.crm_lead_records l join private.teams t on t.id=l.team_id
    left join public.time_accounts a on a.id=l.client_id left join people p on p.id=l.owner_id where l.id=lead $$;
create function pg_temp.place(lead text) returns text language sql as $$ select pg_temp.place(pg_temp.id(lead)) $$;
create function pg_temp.team(n text) returns uuid language sql as $$ select id from private.teams where name=n and workspace_id in (pg_temp.id('a'),pg_temp.id('b')) and name<>'General' $$;
create function pg_temp.adds(who text,phone text,interest text,more jsonb) returns jsonb language sql as $$
  select pg_temp.crm(who,jsonb_build_object('kind','create','name','Contact '||right(phone,2),'phone',phone,'interest',interest)||more) $$;
create function pg_temp.client_of(lead text) returns text language sql as $$
  select coalesce((select a.name from public.crm_lead_records l join public.time_accounts a on a.id=l.client_id where l.id=pg_temp.id(lead)),'none') $$;
-- The notes in the history of a lead.
create function pg_temp.history(who text,lead text) returns text language sql as $$
  select coalesce(string_agg(e#>>'{event,note}',',' order by e#>>'{event,note}'),'') from jsonb_array_elements(
    pg_temp.ask(who,format('public.crm_record(%L,%L,''read'')',pg_temp.id('a'),pg_temp.id(lead)))->'timeline') e where e->>'kind'='note' $$;
create function pg_temp.rules(client text) returns text language sql as $$
  select case when h.rules is null then 'none' else coalesce((select string_agg(r->>'rule',',' order by n) from jsonb_array_elements(h.rules) with ordinality x(r,n)),'good') end
  from (select 1) one left join private.client_health(pg_temp.id('a')) h on h.client_id=pg_temp.id(client) $$;

-- The old way of adding clients, people and projects. Nothing here names a new column.
do $$ declare a uuid:=pg_temp.id('a'); b uuid:=pg_temp.id('b'); begin
  insert into auth.users(id,email,email_confirmed_at) select id,id||'@clients.test',now() from people;
  update private.account_approvals set approved_at=now() where approved_at is null;
  insert into private.platform_administrators(user_id) values(pg_temp.id('super'));
  insert into public.organizations(id,name) values(a,'Clients');
  insert into public.workspaces(id,organization_id,name) values(a,a,'One'),(b,a,'Two');
  insert into public.time_accounts(id,workspace_id,name,account_group,created_at) values(pg_temp.id('acme'),a,'Acme','sky',now()),(pg_temp.id('beta'),a,'Beta','ext',now()),
    (pg_temp.id('inner'),a,'Inner','int',now()),(pg_temp.id('far'),b,'Far','ext',now());
  insert into public.workspace_departments(workspace_id,code,name) values(a,'DG','Digital') on conflict do nothing;
  insert into public.workspace_members(workspace_id,user_id,role,display_name,department_code)
    select case name when 'outsider' then b else a end,id,role,name,case when role in ('head','analyst') then 'DG' end from people where role is not null;
  -- New people get the internal client by themselves. That stays, but it is in the way here.
  delete from public.time_account_assignments;
  insert into public.time_account_assignments(workspace_id,account_id,user_id) values(a,pg_temp.id('acme'),pg_temp.id('by hand')),(a,pg_temp.id('beta'),pg_temp.id('viewer'));
  insert into private.teams(workspace_id,name) values(a,'Accounts'),(a,'West'),(a,'Design'),(b,'Elsewhere');
  insert into private.teams(workspace_id,name,parent_id) select a,'Sky',id from private.teams where workspace_id=a and name='Accounts';
  insert into tests.crm_access(workspace_id,user_id,role_code,teams) select a,id,crm,teams from people where crm is not null;
  insert into private.team_members(workspace_id,team_id,user_id) select a,t.id,p.id from people p join private.teams t on t.workspace_id=a and t.name=any(p.teams) on conflict do nothing;
  insert into public.projects(id,workspace_id,name,brand) values(pg_temp.id('old project'),a,'Old project','Some brand');
end $$;

-- 1. Before a client has a team, everybody sees what they saw.
do $$ declare who text; begin
  perform pg_temp.is(pg_temp.sees('by hand'),'Acme','one assigned client');
  foreach who in array array['owner','admin','md','super'] loop perform pg_temp.is(pg_temp.sees(who),'Acme,Beta,Inner','every client for '||who); end loop;
  foreach who in array array['teammate','lead above','head','analyst','stranger','viewer'] loop perform pg_temp.is(pg_temp.sees(who),'','no client yet for '||who); end loop;
  foreach who in array array['outsider','signed out'] loop perform pg_temp.is(pg_temp.sees(who),'42501','refused for '||who); end loop;
  perform pg_temp.is(pg_temp.reads('viewer','select name from public.time_accounts'),'Beta','an old assignment of a viewer stays readable');
  perform pg_temp.ok((select (paused,manager_id,contract_start,contract_end,notes,deal_id,version) is not distinct from (false,null::uuid,null::date,null::date,'',null::uuid,1)
    from public.time_accounts where id=pg_temp.id('acme')),'an old client starts empty and active');
  perform pg_temp.ok((select brand='Some brand' and client_id is null from public.projects where id=pg_temp.id('old project')),'an old project keeps its brand and has no client');
end $$;

-- 2. A team gets the client.
do $$ declare who text; sky uuid:=(select id from private.teams where name='Sky' and workspace_id=pg_temp.id('a')); west uuid:=(select id from private.teams where name='West'); begin
  perform pg_temp.is(pg_temp.save('owner',jsonb_build_object('teams',jsonb_build_array(jsonb_build_object('id',sky,'leads',true)))),'saved','a team for Acme');
  foreach who in array array['by hand','teammate','analyst','head','rep','lead above'] loop
    perform pg_temp.is(pg_temp.sees(who),'Acme',who||' works for Acme');
    perform pg_temp.is(pg_temp.reads(who,'select name from public.time_accounts'),'Acme',who||' reads only Acme from the table');
    perform pg_temp.is(pg_temp.ask(who,format('public.time_account_options(%L)',pg_temp.id('a')))#>>'{accounts,0,name}','Acme',who||' can log time on Acme');
    perform pg_temp.is(pg_temp.page(who)->>'name','Acme',who||' opens the page');
    perform pg_temp.is(pg_temp.page(who,'beta')->>'refused','42501',who||' cannot open Beta');
    perform pg_temp.is(pg_temp.reads(who,format('select title from public.portal_search_page(%L,''acme'',''client'',5,null,null,null,null)',pg_temp.id('a'))),'Acme',who||' finds it in search');
  end loop;
  foreach who in array array['member above','stranger','viewer','other rep','manager'] loop
    perform pg_temp.is(pg_temp.sees(who),'',who||' does not see Acme');
    perform pg_temp.is(pg_temp.page(who)->>'refused','42501',who||' cannot open the page'); end loop;
  perform pg_temp.is(pg_temp.page('viewer','beta')->>'refused','42501','a viewer opens no client page');
  perform pg_temp.is(pg_temp.reads('viewer',format('select title from public.portal_search_page(%L,''beta'',''client'',5,null,null,null,null)',pg_temp.id('a')))
    ||pg_temp.reads('viewer',format('select title from public.portal_search_entities(%L,''beta'',''client'',5,0)',pg_temp.id('a'))),'','and the search offers none');
  foreach who in array array['outsider','signed out'] loop perform pg_temp.is(pg_temp.page(who)->>'refused','42501','refused for '||who); end loop;
  perform pg_temp.is(pg_temp.page('outsider','acme','b')->>'refused','42501','a client is not found through another workspace');

  -- Time on a client of the team.
  perform pg_temp.is(pg_temp.ask('teammate',format('public.log_account_cairo_time(%L,null,''Plan'',''meeting'',(now() at time zone ''Africa/Cairo'')::date-1,''10:00'',''11:00'',null,%L)',
    pg_temp.id('a'),pg_temp.id('acme')))->>'refused',null,'a teammate logs time');
  perform pg_temp.is(pg_temp.ask('stranger',format('public.log_account_cairo_time(%L,null,''Plan'',''meeting'',(now() at time zone ''Africa/Cairo'')::date-1,''10:00'',''11:00'',null,%L)',
    pg_temp.id('a'),pg_temp.id('acme')))->>'refused','42501','a stranger does not');
  perform pg_temp.is(pg_temp.page('teammate')->>'logged','3600','own hours');
  perform pg_temp.is(pg_temp.page('by hand')->>'logged','0','not the hours of a colleague');
  perform pg_temp.is(pg_temp.page('md')->>'logged','3600','the MD sees all hours');

  -- Who works for the client is asked in one place.
  perform pg_temp.is(pg_temp.page('owner')->>'people','8','people of Acme: one by hand, six in Sky, one above');
  perform pg_temp.is(pg_temp.reads('owner',format('select active_accounts from public.owner_staff_workload(%L,%L::uuid[])',pg_temp.id('a'),array[pg_temp.id('teammate')])),'1','workload counts the client of the team');
  update public.time_accounts set name='Acme Group' where id=pg_temp.id('acme');
  perform pg_temp.ok(pg_temp.ask('teammate','public.portal_notification_feed(''history'',null,''all'',''client'',null,null)')->'items'@>'[{"record":"Acme Group"}]','a teammate hears that the client changed');
  perform pg_temp.is(pg_temp.ask('stranger','public.portal_notification_feed(''history'',null,''all'',''client'',null,null)')->>'items','[]','a stranger does not');
  update public.time_accounts set name='Acme' where id=pg_temp.id('acme');

  perform pg_temp.is(pg_temp.save('owner',jsonb_build_object('teams',jsonb_build_array(jsonb_build_object('id',sky,'leads',true),jsonb_build_object('id',west,'leads',true)))),
    '23514','two teams cannot both get the leads');
  perform pg_temp.is(pg_temp.save('owner',jsonb_build_object('teams',jsonb_build_array(jsonb_build_object('id',(select id from private.teams where name='Elsewhere'),'leads',true)))),'23503','a team of another workspace');
  begin delete from private.teams where id=sky; raise exception 'Deleted a team that has a client'; exception when foreign_key_violation then null; end;
end $$;

-- Hours, Google reports and people follow the same rules as the lists they lead to.
do $$ declare a uuid:=pg_temp.id('a'); acme uuid:=pg_temp.id('acme'); day date:=(now() at time zone 'Africa/Cairo')::date; begin
  -- The time list starts at midnight 29 days ago. One second earlier is a day too old for both.
  insert into public.time_entries(workspace_id,user_id,account_id,note,entry_kind,started_at,ended_at,elapsed_seconds,state)
    select a,pg_temp.id('stranger'),acme,'Edge','meeting',t,t+interval '1 minute',60,'stopped'
    from (select (day-29)::timestamp at time zone 'Africa/Cairo' t union all select (day-29)::timestamp at time zone 'Africa/Cairo'-interval '1 second') x;
  perform pg_temp.is(pg_temp.page('owner')->>'logged','3660','the hours of 30 days');
  perform pg_temp.is(pg_temp.ask('owner',format('public.time_insights(%L,''30'',''visible'',''all'',''all'',1,null,null,null,%L)',a,acme))#>>'{summary,seconds}',
    '3660','the time list has the same hours');
  perform pg_temp.is((select c->>'seconds' from jsonb_array_elements(pg_temp.ask('owner',format('public.client_list(%L)',a))->'clients') c where c->>'id'=acme::text),'3660','so does the list of clients');

  -- Somebody whose account is stopped is in none of the three.
  update private.account_approvals set approved_at=null where user_id=pg_temp.id('stranger');
  perform pg_temp.is(concat_ws(' ',pg_temp.page('owner')->>'logged',
    pg_temp.ask('owner',format('public.time_insights(%L,''30'',''visible'',''all'',''all'',1,null,null,null,%L)',a,acme))#>>'{summary,seconds}',
    (select c->>'seconds' from jsonb_array_elements(pg_temp.ask('owner',format('public.client_list(%L)',a))->'clients') c where c->>'id'=acme::text)),
    '3600 3600 3600','page, time list and list of clients without a stopped account');
  update private.account_approvals set approved_at=now() where user_id=pg_temp.id('stranger');
  -- Somebody who left keeps the hours in all three.
  begin
    perform pg_temp.ask('owner',format('public.remove_workspace_staff(%L,%L)',a,pg_temp.id('stranger')));
    perform pg_temp.is(concat_ws(' ',pg_temp.page('owner')->>'logged',
      pg_temp.ask('owner',format('public.time_insights(%L,''30'',''visible'',''all'',''all'',1,null,null,null,%L)',a,acme))#>>'{summary,seconds}',
      (select c->>'seconds' from jsonb_array_elements(pg_temp.ask('owner',format('public.client_list(%L)',a))->'clients') c where c->>'id'=acme::text)),
      '3660 3660 3660','page, time list and list of clients with somebody who left');
    perform pg_temp.is((select c->>'seconds' from jsonb_array_elements(pg_temp.ask('owner',format('public.command_center_range_analytics(%L,%L,%L)',a,day-29,day))->'accounts') c where c->>'id'=acme::text),
      '3660','and so does the Overview');
    raise sqlstate 'PT499';
  exception when sqlstate 'PT499' then null; end;

  -- Time that someone logged keeps the name of the client readable, but not its Google reports.
  insert into public.google_report_settings(workspace_id,enabled) values(a,true) on conflict(workspace_id) do update set enabled=true;
  insert into public.google_report_mappings(workspace_id,client_id,source,resource_id,resource_name,history_days,refresh_hours,priorities,status)
    values(a,acme,'ads','1','Acme Ads',30,24,'','ready');
  perform pg_temp.is(pg_temp.reads('stranger','select name from public.time_accounts'),'Acme','old time keeps the name');
  perform pg_temp.is(pg_temp.reads('stranger','select resource_name from public.google_report_mappings'),'','old time opens no Google report');
  perform pg_temp.is(pg_temp.reads('analyst','select resource_name from public.google_report_mappings'),'Acme Ads','the team reads it');
  perform pg_temp.is(pg_temp.reads('admin','select resource_name from public.google_report_mappings'),'Acme Ads','and so does an admin');
  -- Saved for the wrong client: whoever manages Integrations takes it away, and its saved days go with it.
  insert into public.google_report_days(mapping_id,report_date,metrics,detail_limited,synced_at)
    select id,day,'{"clicks":1}',false,now() from public.google_report_mappings where workspace_id=a;
  perform pg_temp.is(pg_temp.ask('teammate',format('public.google_remove_mapping(%L,%L)',a,(select id from public.google_report_mappings where workspace_id=a)))->>'refused','42501','a member removes no Google resource');
  perform pg_temp.is(pg_temp.ask('outsider',format('public.google_remove_mapping(%L,%L)',pg_temp.id('b'),(select id from public.google_report_mappings where workspace_id=a)))->>'refused','42501','nor does the owner of another workspace');
  perform pg_temp.ok(exists(select from public.google_report_days),'the saved day is still there');
  perform pg_temp.is(pg_temp.ask('owner',format('public.google_remove_mapping(%L,%L)',a,(select id from public.google_report_mappings where workspace_id=a)))->>'refused',null,'the owner removes it');
  perform pg_temp.ok(not exists(select from public.google_report_mappings where workspace_id=a) and not exists(select from public.google_report_days),'with its saved days');
  delete from public.time_entries where workspace_id=a and note='Edge';

  -- An MD sees through which team someone works for the client. A member of a team above does not come through it.
  perform pg_temp.is((select string_agg(p.name||' '||(m->>'team'),',' order by p.name) from jsonb_array_elements(
    pg_temp.ask('md',format('public.time_account_members(%L,%L)',a,acme))) m join people p on p.id::text=m->>'id' where m->>'team' is not null),
    'analyst Sky,head Sky,lead above Accounts,marketing Sky,rep Sky,sales manager Sky,teammate Sky','who comes from a team');
end $$;

-- 3. Details, the account manager and two people at once.
do $$ declare who text; bad jsonb; v int; begin
  perform pg_temp.is(pg_temp.save('owner',jsonb_build_object('manager',pg_temp.id('manager'),'fee',jsonb_build_object('amount','4321.50','currency','EGP'))),'saved','an account manager and a fee');
  perform pg_temp.is(pg_temp.sees('manager'),'Acme','the account manager is assigned by itself');
  perform pg_temp.is(pg_temp.ask('owner',format('public.set_time_account_assignment(%L,%L,%L,false)',pg_temp.id('a'),pg_temp.id('acme'),pg_temp.id('manager')))->>'refused','23514','and stays while managing');
  v:=(pg_temp.page('manager')->>'version')::int;
  perform pg_temp.is(pg_temp.save('manager','{"status":"paused","contractStart":"2030-01-01","contractEnd":"2030-12-31","notes":" Calls on Sunday ",
    "contacts":[{"name":" Mona ","job":"Marketing","email":"mona@acme.test","phone":"0100 000 0001"},{"name":"Ali"}]}','acme',v),'saved','the account manager changes the details');
  perform pg_temp.ok(pg_temp.page('teammate') @> '{"status":"paused","contractStart":"2030-01-01","contractEnd":"2030-12-31","notes":"Calls on Sunday","manager":{"name":"manager"},"canEdit":false,
    "contacts":[{"name":"Mona","job":"Marketing","email":"mona@acme.test","phone":"+201000000001"},{"name":"Ali","job":"","email":"","phone":""}]}','the team reads them');
  perform pg_temp.is(pg_temp.save('owner','{"notes":"From an old window"}','acme',v),'PT409','a save from an older window');
  perform pg_temp.is(pg_temp.page('owner')->>'notes','Calls on Sunday','changes nothing');
  v:=(pg_temp.page('manager')->>'version')::int;
  perform pg_temp.ask('admin',format('public.save_time_account(%L,%L,''Acme'',''ext'',false)',pg_temp.id('a'),pg_temp.id('acme')));
  perform pg_temp.is(pg_temp.save('manager','{"notes":"x"}','acme',v),'PT409','the older Edit form counts as a change too');
  update public.time_accounts set credits_used_current_period=credits_used_current_period+1 where id=pg_temp.id('acme');
  perform pg_temp.is(pg_temp.save('manager','{"status":"active","contractEnd":""}','acme',v+1),'saved','used credits do not');
  perform pg_temp.ok(pg_temp.page('owner') @> '{"status":"active","contractStart":"2030-01-01","contractEnd":null,"notes":"Calls on Sunday"}','what a save does not name stays');
  foreach bad in array array['{"fee":{"amount":"1","currency":"EGP"}}','{"fee":null}','{"teams":[]}','{"manager":""}','{"name":"Mine"}','{"group":"ext"}']::jsonb[] loop
    perform pg_temp.is(pg_temp.save('manager',bad),'42501','not for the account manager '||bad::text); end loop;
  foreach who in array array['by hand','teammate','lead above','head','analyst','rep','stranger','viewer','outsider','signed out'] loop
    perform pg_temp.is(pg_temp.save(who,'{"notes":"x"}'),'42501',who||' cannot change it'); end loop;
  foreach bad in array array['{"status":"gone"}','{"contacts":[{"name":" "}]}','{"contacts":[{"name":"x","email":"no"}]}','{"contacts":[{"name":"x","phone":"12"}]}','{"contacts":"x"}',
    '{"contractEnd":"2029-01-01"}','{"fee":{"amount":"-1","currency":"EGP"}}','{"fee":{"amount":"5","currency":"egp"}}','{"fee":{"amount":"5"}}','{"name":" "}','{"deal":""}','{"version":9}','{"credits":1}','[]']::jsonb[] loop
    perform pg_temp.is(pg_temp.save('owner',bad),'23514','refused '||bad::text); end loop;
  foreach who in array array['viewer','md','outsider'] loop
    perform pg_temp.is(pg_temp.save('owner',jsonb_build_object('manager',pg_temp.id(who))),'23514',who||' cannot be account manager'); end loop;
  perform pg_temp.is(pg_temp.save('owner','{"notes":"x"}','far'),'42501','not a client of another workspace');
  perform pg_temp.is(pg_temp.save('admin','{"name":" Acme Two ","group":"sky","notes":"Moved"}'),'saved','one form saves the name, the group and the notes');
  perform pg_temp.ok(pg_temp.page('owner') @> '{"name":"Acme Two","group":"sky","notes":"Moved","status":"active"}','all three');
  perform pg_temp.is(pg_temp.save('admin','{"name":"beta"}'),'23505','a name that another client has');
  perform pg_temp.is(pg_temp.save('admin','{"group":"none"}'),'23503','a group that does not exist');
  perform pg_temp.is(pg_temp.save('admin','{"name":"Acme"}'),'saved','the old name back');
  -- Another account manager. The one before stays one of the client's people until someone removes them, but changes nothing any more.
  perform pg_temp.is(pg_temp.save('owner',jsonb_build_object('manager',pg_temp.id('by hand'))),'saved','another account manager');
  perform pg_temp.is(pg_temp.sees('manager')||' '||pg_temp.save('manager','{"notes":"x"}'),'Acme 42501','the one before still reads');
  perform pg_temp.is(pg_temp.save('owner',jsonb_build_object('manager',pg_temp.id('manager'))),'saved','and back');
  -- Ended is the archive of today.
  perform pg_temp.is(pg_temp.save('manager','{"status":"ended"}'),'saved','the client ends');
  perform pg_temp.ok((select archived_at is not null and not paused from public.time_accounts where id=pg_temp.id('acme')),'it is archived');
  perform pg_temp.is(pg_temp.ask('by hand',format('public.time_account_options(%L)',pg_temp.id('a')))->>'accounts','[]','no more time on it');
  perform pg_temp.is(pg_temp.save('md','{"status":"active"}'),'saved','the MD brings it back');
  perform pg_temp.is(pg_temp.ask('by hand',format('public.time_account_options(%L)',pg_temp.id('a')))#>>'{accounts,0,name}','Acme','with its people');
end $$;

-- 4. The fee: Owner, Admin, MD and Super Admin, and nobody else by any way.
do $$ declare who text; t text; begin
  foreach who in array array['owner','admin','md','super'] loop perform pg_temp.is(pg_temp.page(who)#>>'{fee,amount}','4321.50','fee for '||who); end loop;
  foreach who in array array['by hand','manager','teammate','lead above','head','analyst','rep','sales manager','marketing'] loop
    perform pg_temp.ok(pg_temp.page(who) ? 'name' and not pg_temp.page(who) ? 'fee' and pg_temp.page(who)::text !~ '4321',who||' opens the page without the fee');
    perform pg_temp.ok(pg_temp.ask(who,format('public.client_list(%L)',pg_temp.id('a')))::text !~ '4321','not in the list of '||who); end loop;
  foreach who in array array['owner','md','manager','stranger','signed out'] loop
    foreach t in array array['client_fees','client_contacts','client_teams','client_settings'] loop
      perform pg_temp.is(pg_temp.ask(who,'(select count(*) from private.'||t||')')->>'refused','42501',who||' reads '||t||' directly'); end loop;
    perform pg_temp.is(pg_temp.ask(who,'(select count(notes) from public.time_accounts)')->>'refused','42501',who||' reads the notes directly');
    perform pg_temp.is(pg_temp.ask(who,format('private.client_rows(%L)',pg_temp.id('a')))->>'refused','42501',who||' calls an inner function'); end loop;
  perform pg_temp.ok(not has_table_privilege('service_role','private.client_fees','select'),'the server key cannot read fees either');
  -- The second lock: if a fee could be read, only these people would get rows.
  grant select on private.client_fees,private.client_contacts to authenticated;
  foreach who in array array['owner','admin','md','super'] loop perform pg_temp.is(pg_temp.reads(who,'select amount from private.client_fees'),'4321.50','row rule for '||who); end loop;
  foreach who in array array['manager','teammate','stranger','viewer','outsider'] loop perform pg_temp.is(pg_temp.reads(who,'select amount from private.client_fees'),'','no fee row for '||who); end loop;
  perform pg_temp.is(pg_temp.reads('stranger','select name from private.client_contacts'),'','no contact people for a stranger');
  perform pg_temp.is(pg_temp.reads('teammate','select name from private.client_contacts'),'Ali,Mona','contact people for the team');
  revoke select on private.client_fees,private.client_contacts from authenticated;
  -- A closed section and a connected assistant.
  insert into private.workspace_feature_overrides(workspace_id,user_id,settings) values(pg_temp.id('a'),pg_temp.id('md'),'{"accounts":false}');
  perform pg_temp.is(pg_temp.page('md')->>'refused','42501','an MD without the section');
  perform pg_temp.is(pg_temp.save('md','{"notes":"x"}'),'42501','cannot save either');
  delete from private.workspace_feature_overrides;
  insert into private.workspace_feature_overrides(workspace_id,user_id,settings) values(pg_temp.id('a'),pg_temp.id('admin'),'{"accounts":false}');
  perform pg_temp.is(pg_temp.page('admin')#>>'{fee,amount}','4321.50','an Admin always reads every section, so also the fee');
  perform pg_temp.is(pg_temp.save('admin','{"notes":"x"}'),'42501','but changes nothing in a closed one');
  delete from private.workspace_feature_overrides;
  -- An Admin who may not assign people or change clients.
  foreach t in array array['time_account_assignments.insert','time_account_assignments.delete'] loop
    insert into private.workspace_member_section_levels(workspace_id,user_id,levels,blocked_functions) values(pg_temp.id('a'),pg_temp.id('admin'),'{}',array[t]);
    perform pg_temp.is(pg_temp.save('admin',jsonb_build_object('teams',jsonb_build_array(jsonb_build_object('id',pg_temp.team('West'),'leads',true))),'beta'),'42501','no team without '||t);
    perform pg_temp.is(pg_temp.save('admin','{"notes":""}','beta'),'saved','the rest is still open');
    delete from private.workspace_member_section_levels; end loop;
  insert into private.workspace_member_section_levels(workspace_id,user_id,levels,blocked_functions) values(pg_temp.id('a'),pg_temp.id('admin'),'{}','{time_accounts.update}');
  perform pg_temp.is(pg_temp.save('admin','{"notes":"x"}'),'42501','no change to a client');
  perform pg_temp.is(pg_temp.ask('admin',format('public.save_client_limits(%L,%L)',pg_temp.id('a'),'{"lateDays":3,"contractDays":30,"leadsDrop":50,"leadsMin":10,"quietDays":14}'))->>'refused','42501','nor to the health limits');
  delete from private.workspace_member_section_levels;
  insert into private.workspace_member_section_levels(workspace_id,user_id,levels) values(pg_temp.id('a'),pg_temp.id('admin'),'{"accounts":"view"}'),(pg_temp.id('a'),pg_temp.id('manager'),'{"accounts":"view"}');
  foreach who in array array['admin','manager'] loop
    perform pg_temp.ok(pg_temp.page(who) @> '{"canEdit":false,"canManage":false}' and pg_temp.save(who,'{"notes":"x"}')='42501',who||' may only look'); end loop;
  delete from private.workspace_member_section_levels;
  perform set_config('request.jwt.claims','{"client_id":"assistant"}',true);
  perform pg_temp.is(pg_temp.page('owner')->>'refused','42501','an AI assistant');
  perform pg_temp.is(pg_temp.sees('owner'),'42501','an AI assistant gets no list');
  perform set_config('request.jwt.claims','{}',true);
  perform pg_temp.is(pg_temp.save('md','{"fee":null}'),'saved','the MD removes the fee');
  perform pg_temp.is(pg_temp.page('owner')->>'fee',null,'no fee');
end $$;

-- 5. Projects, files and pages of a client.
do $$ declare who text; made uuid; staged uuid; short uuid; begin
  perform pg_temp.is(pg_temp.ask('head',format('public.link_client(%L,''project'',%L,%L)',pg_temp.id('a'),pg_temp.id('old project'),pg_temp.id('acme')))->>'refused','42501','a head cannot change a project, as today');
  perform pg_temp.is(pg_temp.ask('admin',format('public.link_client(%L,''project'',%L,%L)',pg_temp.id('a'),pg_temp.id('old project'),pg_temp.id('far')))->>'refused','P0002','a client of another workspace');
  perform pg_temp.is(pg_temp.ask('admin',format('public.link_client(%L,''project'',%L,%L)',pg_temp.id('a'),pg_temp.id('old project'),pg_temp.id('acme')))->>'refused',null,'an admin links the project');
  perform pg_temp.ok((select client_id=pg_temp.id('acme') and brand='Some brand' from public.projects where id=pg_temp.id('old project')),'the brand text stays');
  perform pg_temp.act_as('head'); set local role authenticated;
  insert into public.projects(workspace_id,name,client_id) values(pg_temp.id('a'),'New project',pg_temp.id('acme'));
  insert into public.projects(workspace_id,name) values(pg_temp.id('a'),'Own project');
  begin insert into public.projects(workspace_id,name,client_id) values(pg_temp.id('a'),'Hidden',pg_temp.id('beta')); raise exception 'A project for a client the person cannot see'; exception when insufficient_privilege then null; end;
  begin insert into public.projects(workspace_id,name,client_id) values(pg_temp.id('a'),'Far',pg_temp.id('far')); raise exception 'A project for a client elsewhere'; exception when insufficient_privilege then null; end;
  reset role;
  insert into public.campaigns(workspace_id,project_id,name,meta_campaign_id,meta_account_id) values(pg_temp.id('a'),pg_temp.id('old project'),'Spring offer','777','888');
  insert into public.tasks(workspace_id,project_id,title,assignee,created_by,due_on) values
    (pg_temp.id('a'),pg_temp.id('old project'),'Through the project',pg_temp.id('teammate'),pg_temp.id('owner'),(now() at time zone 'Africa/Cairo')::date-1);
  insert into public.tasks(workspace_id,client_account_id,title,assignee,created_by) values(pg_temp.id('a'),pg_temp.id('acme'),'On the client',pg_temp.id('by hand'),pg_temp.id('owner'));
  perform pg_temp.ok(pg_temp.page('owner') @> '{"tasks":{"open":2,"late":1},"projects":[{"name":"New project","campaigns":0,"open":0},{"name":"Old project","campaigns":1,"open":1}]}','the owner counts all the work');
  perform pg_temp.ok(pg_temp.page('teammate') @> '{"tasks":{"open":1,"late":1}}','a member counts own tasks');
  perform pg_temp.ok(pg_temp.page('by hand') @> '{"tasks":{"open":1,"late":0}}','and another member other ones');
  begin perform pg_temp.act_as('owner'); perform public.delete_time_account(pg_temp.id('a'),pg_temp.id('acme'),'Acme'); raise exception 'Deleted a client with projects'; exception when foreign_key_violation then null; end;

  -- A file of the client.
  perform pg_temp.is(pg_temp.ask('teammate',format('public.reserve_client_file(%L,%L,''Contract'',''pdf'',10)',pg_temp.id('a'),pg_temp.id('acme')))->>'refused','42501','a member adds no files, as today');
  perform pg_temp.is(pg_temp.ask('head',format('public.reserve_client_file(%L,%L,''Contract'',''pdf'',10)',pg_temp.id('a'),pg_temp.id('beta')))->>'refused','42501','not for another client');
  made:=(pg_temp.ask('head',format('public.reserve_client_file(%L,%L,''Contract'',''pdf'',10)',pg_temp.id('a'),pg_temp.id('acme')))#>>'{}')::uuid;
  perform pg_temp.is(pg_temp.ask('head',format('public.finish_workspace_asset(%L,%L,true)',pg_temp.id('a'),made))->>'refused',null,'the head adds a file');
  insert into public.workspace_assets(workspace_id,created_by,object_name,file_format,byte_size,state) values(pg_temp.id('a'),pg_temp.id('owner'),'Logo','png',10,'ready');
  foreach who in array array['owner','md','super','head','teammate','by hand','manager'] loop perform pg_temp.is(pg_temp.reads(who,'select object_name from public.workspace_assets'),'Contract,Logo','both files for '||who); end loop;
  foreach who in array array['stranger','viewer','member above'] loop perform pg_temp.is(pg_temp.reads(who,'select object_name from public.workspace_assets'),'Logo','only the general file for '||who); end loop;
  perform pg_temp.is(pg_temp.page('teammate')->>'files','1','the page counts it');
  -- An assigned viewer reads the name of Beta, as before, but none of its files. A closed Clients section closes the files too.
  insert into public.workspace_assets(workspace_id,client_id,created_by,object_name,file_format,byte_size,state) values(pg_temp.id('a'),pg_temp.id('beta'),pg_temp.id('owner'),'Beta contract','pdf',10,'ready');
  perform pg_temp.is(pg_temp.reads('viewer','select object_name from public.workspace_assets'),'Logo','no client file for a viewer');
  delete from public.workspace_assets where object_name='Beta contract';
  insert into private.workspace_feature_overrides(workspace_id,user_id,settings) values(pg_temp.id('a'),pg_temp.id('teammate'),'{"accounts":false}');
  perform pg_temp.is(pg_temp.reads('teammate','select object_name from public.workspace_assets'),'Logo','no client file without the section');
  delete from private.workspace_feature_overrides;
  perform pg_temp.ok(not exists(select from private.portal_notification_events where area='file' and resource_id=made),'no notice carries its name');
  update public.workspace_members set role='lead' where user_id=pg_temp.id('stranger');
  perform pg_temp.is(pg_temp.ask('stranger',format('public.remove_workspace_asset(%L,%L,%L)',pg_temp.id('a'),made,made))->>'refused','P0002','someone else cannot remove it');
  perform pg_temp.is(pg_temp.ask('stranger',format('public.reserve_workspace_asset_replacement(%L,%L,%L,''x'',''pdf'',5)',pg_temp.id('a'),made,made))->>'refused','P0002','or replace it');
  update public.workspace_members set role='member' where user_id=pg_temp.id('stranger');
  -- Who lost the client cannot finish a replacement that they started before.
  staged:=(pg_temp.ask('head',format('public.reserve_workspace_asset_replacement(%L,%L,%L,''Changed'',''pdf'',5)',pg_temp.id('a'),made,made))#>>'{}')::uuid;
  perform pg_temp.is(pg_temp.save('owner','{"teams":[]}')||pg_temp.sees('head'),'saved','the client has no team');
  perform pg_temp.is(pg_temp.ask('head',format('public.finish_workspace_asset_replacement(%L,%L,%L,%L,true)',pg_temp.id('a'),made,staged,made))->>'refused','P0002','too late');
  perform pg_temp.is((select object_name from public.workspace_assets where id=made),'Contract','the file is as it was');
  perform pg_temp.is(pg_temp.save('owner',jsonb_build_object('teams',jsonb_build_array(jsonb_build_object('id',pg_temp.team('Sky'),'leads',true)))),'saved','the team is back');
  perform pg_temp.is(pg_temp.ask('head',format('public.finish_workspace_asset_replacement(%L,%L,%L,%L,true)',pg_temp.id('a'),made,staged,made))->>'refused',null,'and the replacement works');
  -- An upload that failed does not keep a client. A file that is there does.
  short:=(pg_temp.ask('owner',format('public.save_client(%L,null,null,''{"name":"Short","group":"ext"}'')',pg_temp.id('a')))#>>'{}')::uuid;
  made:=(pg_temp.ask('owner',format('public.reserve_client_file(%L,%L,''Broken'',''pdf'',10)',pg_temp.id('a'),short))#>>'{}')::uuid;
  update public.workspace_assets set state='ready' where id=made;
  perform pg_temp.is(pg_temp.ask('owner',format('public.delete_time_account(%L,%L,''Short'')',pg_temp.id('a'),short))->>'refused','23503','a client with a file');
  update public.workspace_assets set state='failed' where id=made;
  perform pg_temp.is(pg_temp.ask('owner',format('public.delete_time_account(%L,%L,''Short'')',pg_temp.id('a'),short))->>'refused',null,'a client with a failed upload');
  perform pg_temp.ok(not exists(select from public.time_accounts where id=short) and not exists(select from public.workspace_assets where id=made),'both are gone');

  -- The Google reports follow the client, so a team reads those of its clients. Their own section is closed for Members and Viewers.
  insert into public.google_report_settings(workspace_id,enabled) values(pg_temp.id('a'),true) on conflict(workspace_id) do update set enabled=true;
  insert into public.google_report_mappings(workspace_id,client_id,source,resource_id,resource_name,history_days,refresh_hours,priorities,status)
    values(pg_temp.id('a'),pg_temp.id('acme'),'ads','1','Acme Ads',30,24,'','ready');
  foreach who in array array['owner','admin','md','super','lead above','head','analyst'] loop perform pg_temp.is(pg_temp.reads(who,'select resource_name from public.google_report_mappings'),'Acme Ads','Google report for '||who); end loop;
  foreach who in array array['teammate','rep','by hand','manager','stranger','member above','viewer','outsider'] loop perform pg_temp.is(pg_temp.reads(who,'select resource_name from public.google_report_mappings'),'','no Google report for '||who); end loop;

  insert into public.google_report_days(mapping_id,report_date,metrics,detail_limited,synced_at) select id,current_date,'{"clicks":1}',false,now() from public.google_report_mappings where workspace_id=pg_temp.id('a');
  perform pg_temp.is(pg_temp.reads('analyst','select metrics from public.google_report_days')||pg_temp.reads('teammate','select metrics from public.google_report_days'),'{"clicks": 1}','the saved days follow');
  -- Allowed for one person or for the whole role. The section opens no other client, and a block on the role wins.
  insert into private.workspace_feature_overrides(workspace_id,user_id,settings) select pg_temp.id('a'),pg_temp.id(n),'{"google_reports":true}' from unnest(array['teammate','stranger']) n;
  perform pg_temp.is(pg_temp.reads('teammate','select resource_name from public.google_report_mappings')||' '||pg_temp.reads('stranger','select resource_name from public.google_report_mappings'),'Acme Ads ','allowed for two people, and one of them has the client');
  insert into private.workspace_builtin_permissions(workspace_id,role_code,section_access) values(pg_temp.id('a'),'member','{"google_reports":false}');
  perform pg_temp.is(pg_temp.reads('teammate','select resource_name from public.google_report_mappings'),'','a block on the role wins');
  delete from private.workspace_feature_overrides;
  update private.workspace_builtin_permissions set section_access='{"google_reports":true}';
  perform pg_temp.is(pg_temp.reads('rep','select resource_name from public.google_report_mappings')||' '||pg_temp.reads('stranger','select resource_name from public.google_report_mappings'),'Acme Ads ','allowed for the role');
  delete from private.workspace_builtin_permissions;
  insert into private.workspace_feature_overrides(workspace_id,user_id,settings) values(pg_temp.id('a'),pg_temp.id('analyst'),'{"google_reports":false}'),(pg_temp.id('a'),pg_temp.id('head'),'{"accounts":false}');
  perform pg_temp.is(pg_temp.reads('analyst','select resource_name from public.google_report_mappings')||pg_temp.reads('head','select resource_name from public.google_report_mappings'),'','closed for one person, and nothing without Clients');
  delete from private.workspace_feature_overrides;

  -- A page and an ad account.
  insert into private.social_accounts(workspace_id,provider,external_id,display_name,demo) values(pg_temp.id('a'),'facebook','500','Acme page',true),(pg_temp.id('a'),'meta_ads','600','Acme ads',true),(pg_temp.id('a'),'facebook','700','Beta page',true);
  perform pg_temp.is(pg_temp.ask('head',format('public.link_client(%L,''social'',%L,%L)',pg_temp.id('a'),(select id from private.social_accounts where external_id='500'),pg_temp.id('acme')))->>'refused','42501','a head cannot link a page');
  for made in select id from private.social_accounts where external_id in ('500','600') loop
    perform pg_temp.is(pg_temp.ask('owner',format('public.link_client(%L,''social'',%L,%L)',pg_temp.id('a'),made,pg_temp.id('acme')))->>'refused',null,'the owner links both'); end loop;
  perform pg_temp.is(pg_temp.reads('owner',format('select client_id from public.social_accounts(%L)',pg_temp.id('a'))),pg_temp.id('acme')||','||pg_temp.id('acme'),'the list of pages says whose they are');
  perform pg_temp.ask('owner',format('public.link_client(%L,''social'',%L,%L)',pg_temp.id('a'),(select id from private.social_accounts where external_id='700'),pg_temp.id('beta')));
  perform pg_temp.ok(pg_temp.page('owner')->'accounts' @> '[{"name":"Acme ads"},{"name":"Acme page"}]' and pg_temp.page('teammate')->>'accounts'='[]','the client page shows them to who may see pages');

  -- Company Portfolio shows the accounts of the clients a person opens. An account without a client is for who sees them all.
  insert into private.social_accounts(workspace_id,provider,external_id,display_name,demo) values(pg_temp.id('a'),'tiktok','800','Own profile',true),(pg_temp.id('b'),'facebook','900','Far page',true);
  insert into private.social_snapshots(account_id,day,observed_at,metrics) select id,current_date,now(),jsonb_build_object('followers',external_id) from private.social_accounts;
  insert into public.meta_portfolios(workspace_id,page_id,page_name,origin) values(pg_temp.id('a'),'500','Older Acme page','demo');
  insert into public.meta_daily_metrics(workspace_id,page_id,origin,day,collected_at,fb_followers) values(pg_temp.id('a'),'500','demo',current_date,now(),5);
  insert into private.workspace_feature_overrides(workspace_id,user_id,settings) values(pg_temp.id('a'),pg_temp.id('md'),'{"accounts":false}'),
    (pg_temp.id('a'),pg_temp.id('teammate'),'{"portfolio":true}'),(pg_temp.id('a'),pg_temp.id('stranger'),'{"portfolio":true}'),(pg_temp.id('a'),pg_temp.id('analyst'),'{"portfolio":false}');
  foreach who in array array['owner','admin','md','super'] loop
    perform pg_temp.is(pg_temp.portfolio(who),'Acme ads,Acme page,Beta page,Own profile|500,600,700,800|Older Acme page|5','every account for '||who); end loop;
  foreach who in array array['head','teammate'] loop perform pg_temp.is(pg_temp.portfolio(who),'Acme ads,Acme page|500,600|Older Acme page|5','the accounts of Acme for '||who); end loop;
  foreach who in array array['stranger','analyst','by hand','viewer','outsider'] loop perform pg_temp.is(pg_temp.portfolio(who),'|||','no account for '||who); end loop;
  -- The older Page belongs to the client of the same account. Without one it is for who sees them all.
  update private.social_accounts set client_id=null where external_id='500';
  perform pg_temp.is(pg_temp.portfolio('head'),'Acme ads|600||','a page that lost its client');
  perform pg_temp.is(pg_temp.portfolio('admin'),'Acme ads,Acme page,Beta page,Own profile|500,600,700,800|Older Acme page|5','stays with the admin');
  delete from private.social_accounts where external_id='500';
  perform pg_temp.is(pg_temp.portfolio('md'),'Acme ads,Beta page,Own profile|600,700,800|Older Acme page|5','also the older Page without an account');
  insert into private.social_accounts(workspace_id,provider,external_id,display_name,demo,client_id) values(pg_temp.id('a'),'facebook','500','Acme page',true,pg_temp.id('acme'));
  delete from private.social_accounts where external_id in ('800','900');
  delete from private.workspace_feature_overrides;
end $$;

-- 6. New leads go to the team of their client.
do $$ declare cfg jsonb; who text; n text; lead uuid; begin
  -- A workspace that saved no assignment settings yet: a form and a person reach the same team.
  perform pg_temp.send('first form','+201000000031','Villa','500');
  perform pg_temp.is(pg_temp.place('first form'),'Acme/Sky/rep','a form for Acme');
  foreach who in array array[jsonb_build_object('client',pg_temp.id('acme'))::text,'{"campaign":"Spring offer"}'] loop
    lead:=(pg_temp.adds('owner','+201000000032','Flat',who::jsonb)->>'id')::uuid;
    perform pg_temp.is(pg_temp.place(lead),'Acme/Sky/rep','the owner adds one with '||who); delete from public.crm_lead_records where id=lead; end loop;
  lead:=(pg_temp.adds('owner','+201000000032','Flat',jsonb_build_object('client',pg_temp.id('acme'),'owner',pg_temp.id('owner'),'team','General'))->>'id')::uuid;
  perform pg_temp.is(pg_temp.place(lead),'Acme/General/owner','a chosen owner and team stay'); delete from public.crm_lead_records where id=lead;
  lead:=(pg_temp.adds('owner','+201000000032','Flat','{}')->>'id')::uuid;
  perform pg_temp.is(pg_temp.place(lead),'none/General/owner','without a client it stays with who adds it, as today');
  delete from public.crm_lead_records where id in (lead,pg_temp.id('first form'));

  cfg:=private.crm_routing_config(pg_temp.id('a'))||'{"zone":"UTC","days":[1,2,3,4,5,6,7],"opens":"00:00","closes":"23:59","fallback":"West",
    "rules":[{"name":"VIP","field":"interest","value":"VIP","team":"West","owner":"","active":true}]}';
  perform pg_temp.is(pg_temp.ask('owner',format('public.crm_intake(%L,%L)',pg_temp.id('a'),jsonb_build_object('kind','routing','routing',cfg)))->>'refused',null,'assignment rules');
  perform pg_temp.is(pg_temp.send('by page','+201000000011','Villa','500'),'Sky','the page belongs to Acme');
  perform pg_temp.is(pg_temp.client_of('by page'),'Acme','so does the lead');
  perform pg_temp.is(pg_temp.send('by campaign','+201000000012','Villa','Main','{"campaign":"777"}'),'Sky','the campaign of a project of Acme');
  perform pg_temp.is(pg_temp.send('by campaign name','+201000000013','Villa','Main','{"campaign":" spring OFFER "}'),'Sky','or its name');
  perform pg_temp.is(pg_temp.send('nobody''s','+201000000014','Villa','Main','{"campaign":"Unknown"}'),'West','no client, so the default team');
  perform pg_temp.is(pg_temp.client_of('nobody''s'),'none','and no client');
  perform pg_temp.is(pg_temp.send('vip','+201000000015','VIP','500'),'West','an assignment rule comes first');
  perform pg_temp.is(pg_temp.client_of('vip'),'Acme','the client stays');
  perform pg_temp.is((select p.name from public.crm_lead_records l join people p on p.id=l.owner_id where l.id=pg_temp.id('by page')),'rep','the lead has an owner in the team');
  -- A team without a sales agent works for Beta, so no team is marked and the default team gets the lead.
  perform pg_temp.is(pg_temp.save('owner',jsonb_build_object('teams',jsonb_build_array(jsonb_build_object('id',pg_temp.team('Design'),'leads',false))),'beta'),'saved','a team that gets no leads');
  perform pg_temp.send('no lead team','+201000000033','Villa','700');
  perform pg_temp.is(pg_temp.place('no lead team'),'Beta/West/other rep','the default team works on it');
  cfg:=jsonb_build_object('teams',jsonb_build_array(jsonb_build_object('id',pg_temp.team('Design'),'leads',false),jsonb_build_object('id',pg_temp.team('West'),'leads',true)));
  perform pg_temp.is(pg_temp.save('owner',cfg,'beta'),'saved','West gets the leads of Beta');

  -- The Meta campaign is the surest sign, then the page. A name counts only without them, and two clients with the same campaign name give no answer.
  update public.projects set client_id=pg_temp.id('beta') where name='New project';
  insert into public.campaigns(workspace_id,project_id,name) select workspace_id,id,'Autumn' from public.projects where name in ('New project','Old project');
  insert into public.campaigns(workspace_id,project_id,name) select workspace_id,id,'Beta only' from public.projects where name='New project';
  perform pg_temp.send('by id','+201000000016','Villa','700','{"campaign":"777"}');
  perform pg_temp.is(pg_temp.place('by id'),'Acme/Sky/rep','the Meta campaign wins over the page');
  perform pg_temp.send('same name','+201000000019','Villa','700','{"campaign":"Spring offer"}');
  perform pg_temp.is(pg_temp.place('same name'),'Beta/West/other rep','the page of Beta wins over a campaign name of Acme');
  perform pg_temp.is(pg_temp.send('unclear','+201000000017','Villa','Main','{"campaign":"Autumn"}'),'West','two possible clients');
  perform pg_temp.is(pg_temp.client_of('unclear'),'none','is no client');
  -- The same person and interest: the same client joins, another client is another lead.
  perform pg_temp.send('again','+201000000011','Villa','500');
  perform pg_temp.ok(pg_temp.id('again')=pg_temp.id('by page'),'the same client joins the open lead');
  perform pg_temp.send('for beta','+201000000011','Villa','Main','{"campaign":"Beta only"}');
  perform pg_temp.ok(pg_temp.id('for beta')<>pg_temp.id('by page') and (select count(distinct person_id)=1 from public.crm_lead_records where id in (pg_temp.id('for beta'),pg_temp.id('by page'))),
    'another client gets its own lead of the same contact');
  -- A lead that was open before clients had leads: the next request says whose it is, and the one after that for another client is its own lead.
  perform pg_temp.send('old lead','+201000000034','Villa'); perform pg_temp.is(pg_temp.place('old lead'),'none/West/other rep','an open lead without a client');
  perform pg_temp.send('old lead again','+201000000034','Villa','500');
  perform pg_temp.ok(pg_temp.id('old lead again')=pg_temp.id('old lead'),'the request for Acme joins it');
  perform pg_temp.is(pg_temp.place('old lead'),'Acme/West/other rep','it is for Acme now and keeps its agent');
  perform pg_temp.send('old lead for beta','+201000000034','Villa','700');
  perform pg_temp.ok(pg_temp.id('old lead for beta')<>pg_temp.id('old lead'),'the request for Beta does not join it');
  perform pg_temp.is(pg_temp.place('old lead for beta'),'Beta/West/other rep','and is a lead of Beta');

  -- A customer of Acme asks for Beta. The agent they had before is not in Beta's team.
  perform pg_temp.is(private.crm_routing_config(pg_temp.id('a'))->>'returning','won','the starting value of the setting');
  perform pg_temp.send('customer','+201000000035','Villa','500'); perform pg_temp.is(pg_temp.place('customer'),'Acme/Sky/rep','a lead of Acme');
  update public.crm_lead_records set closed='won' where id=pg_temp.id('customer');
  update private.crm_people set customer_since=now() where id=(select person_id from public.crm_lead_records where id=pg_temp.id('customer'));
  perform pg_temp.send('customer for beta','+201000000035','Shop','700'); perform pg_temp.is(pg_temp.place('customer for beta'),'Beta/West/other rep','a customer of Acme asks for Beta');
  perform pg_temp.send('customer again','+201000000035','Office','500'); perform pg_temp.is(pg_temp.place('customer again'),'Acme/Sky/rep','and again for Acme');
  perform pg_temp.send('customer for nobody','+201000000035','Land'); perform pg_temp.is(pg_temp.place('customer for nobody'),'none/Sky/rep','without a client the agent of before gets it, as today');

  -- What was said about a lead for one client stays with who can open that lead.
  perform pg_temp.is(pg_temp.crm('other rep',jsonb_build_object('kind','note','id',pg_temp.id('for beta'),'note','Beta pays nine'))->>'refused',null,'a note on the lead for Beta');
  perform pg_temp.is(pg_temp.crm('owner',jsonb_build_object('kind','note','id',pg_temp.id('by page'),'note','Acme pays ten'))->>'refused',null,'a note on the lead for Acme');
  perform pg_temp.is(pg_temp.history('rep','by page'),'Acme pays ten','the agent of Acme does not read the other note');
  perform pg_temp.is(pg_temp.history('other rep','for beta'),'Beta pays nine','nor the agent of Beta');
  perform pg_temp.is(pg_temp.history('owner','by page'),'Acme pays ten,Beta pays nine','the owner reads both');
  -- A lead from before the sales workflow has a shorter history, with the same rule.
  select to_jsonb(l) into cfg from public.crm_lead_records l where l.id=pg_temp.id('by page');
  update public.crm_lead_records set pipeline=null where id=pg_temp.id('by page');
  perform pg_temp.is((select count(*)::text from jsonb_array_elements(pg_temp.ask('rep',format('public.crm_record(%L,%L,''read'')',pg_temp.id('a'),pg_temp.id('by page')))->'timeline') e where e->>'kind'='note'),'1','one note in an old lead');
  update public.crm_lead_records set pipeline=cfg->>'pipeline' where id=pg_temp.id('by page');
  update public.crm_lead_records set owner_id=pg_temp.id('rep') where id=pg_temp.id('for beta');
  perform pg_temp.is(pg_temp.history('rep','by page'),'Acme pays ten,Beta pays nine','and an agent who has both leads');
  update public.crm_lead_records set owner_id=pg_temp.id('other rep'),client_id=null where id=pg_temp.id('for beta');
  perform pg_temp.is(pg_temp.history('rep','by page'),'Acme pays ten,Beta pays nine','a lead without a client is shared as today');
  update public.crm_lead_records set client_id=pg_temp.id('beta') where id=pg_temp.id('for beta');

  -- A message on the page.
  perform pg_temp.ask('owner',format('public.crm_social(%L,''{"kind":"configure","channel":"messenger","account":"500","mode":"auto"}'')',pg_temp.id('a')));
  perform pg_temp.act_as('nobody');
  perform public.crm_social_receive(pg_temp.id('a'),'messenger','500','{"ref":"m1","sender":"someone"}');
  perform pg_temp.is((select a.name from public.crm_lead_records l join private.crm_receipts r on r.lead_id=l.id and r.ref='m1' join public.time_accounts a on a.id=l.client_id),'Acme','a message on the page is for Acme');
  update public.crm_lead_records l set client_id=null from private.crm_receipts r where r.lead_id=l.id and r.ref='m1';
  perform public.crm_social_receive(pg_temp.id('a'),'messenger','500','{"ref":"m2","sender":"someone"}');
  perform pg_temp.is((select a.name from public.crm_lead_records l join private.crm_receipts r on r.lead_id=l.id and r.ref='m2' join public.time_accounts a on a.id=l.client_id),'Acme','the next message fills an empty client');
  -- An ended client gets no new leads.
  update public.time_accounts set archived_at=now() where id=pg_temp.id('acme');
  perform pg_temp.is(pg_temp.send('late','+201000000018','Villa','500'),'West','the client ended');
  perform pg_temp.is(pg_temp.client_of('late'),'none','so the lead is not for it');
  perform pg_temp.send('late too','+201000000036','Villa','500','{"campaign":"Beta only"}');
  perform pg_temp.is(pg_temp.client_of('late too'),'none','and its page is not free for a campaign name');
  update public.time_accounts set archived_at=null where id=pg_temp.id('acme');

  -- By hand, for a client the person may open.
  n:=pg_temp.crm('rep',jsonb_build_object('kind','create','name','Hand','phone','+201000000021','interest','Flat','client',pg_temp.id('acme')))->>'id';
  perform pg_temp.know('hand',n::uuid); perform pg_temp.is(pg_temp.client_of('hand'),'Acme','the rep names the client');
  n:=pg_temp.crm('owner',jsonb_build_object('kind','create','name','Walk-in','phone','+201000000023','interest','Flat','client',pg_temp.id('acme')))->>'id';
  perform pg_temp.is((select t.name from public.crm_lead_records l join private.teams t on t.id=l.team_id where l.id=n::uuid),'Sky','a lead that the owner adds for Acme goes to its team');
  delete from public.crm_lead_records where id=n::uuid;
  -- A client the rep cannot open, also when the contact exists. The answer must not say for which client a phone number has a lead.
  select count(*)::text into n from private.crm_lead_sources;
  foreach who in array array['+201000000022','+201000000033','+201000000014'] loop
    foreach lead in array array[pg_temp.id('beta'),pg_temp.id('far'),gen_random_uuid()] loop
      perform pg_temp.is(pg_temp.adds('rep',who,'Villa',jsonb_build_object('client',lead))->>'refused','42501','not a client the rep cannot open, '||who); end loop; end loop;
  perform pg_temp.is((select count(*)::text from private.crm_lead_sources),n,'nothing was written');
  perform pg_temp.is(pg_temp.adds('rep','+201000000033','Villa','{"campaign":"Beta only"}')::text,'{"joined": true}','a campaign of Beta, for a contact of Beta');
  perform pg_temp.is(pg_temp.adds('rep','+201000000015','VIP','{"campaign":"Beta only"}')::text,'{"joined": true}','gets the same answer as for a contact of Acme');
  -- The contact has another agent, so a manager decides. The client goes along.
  perform pg_temp.is(pg_temp.adds('rep','+201000000014','Shop',jsonb_build_object('client',pg_temp.id('acme')))::text,'{"submitted": true}','a contact of another agent');
  cfg:=pg_temp.ask('owner',format('public.crm_intake(%L,''{"kind":"data","page":"crmNeedsReview"}'')',pg_temp.id('a')))#>'{disputes,0}';
  perform pg_temp.is(cfg->>'client','Acme','the review says for which client');
  lead:=(pg_temp.ask('owner',format('public.crm_intake(%L,%L)',pg_temp.id('a'),jsonb_build_object('kind','match','id',cfg->'id','decision','new','lead',pg_temp.id('nobody''s'))))->>'id')::uuid;
  perform pg_temp.is(pg_temp.place(lead),'Acme/Sky/rep','and the lead goes to its team');
  -- An agent in two teams adds a lead for Acme in the team of Acme.
  insert into private.team_members(workspace_id,team_id,user_id) values(pg_temp.id('a'),pg_temp.team('Accounts'),pg_temp.id('rep'));
  lead:=(pg_temp.adds('rep','+201000000037','Flat',jsonb_build_object('client',pg_temp.id('acme')))->>'id')::uuid;
  perform pg_temp.is(pg_temp.place(lead),'Acme/Sky/rep','the team of the client, not the first team of the agent');
  delete from private.team_members where team_id=pg_temp.team('Accounts') and user_id=pg_temp.id('rep');
  perform pg_temp.is(pg_temp.crm('rep',jsonb_build_object('kind','profile','id',pg_temp.id('hand'),'client',''))->>'refused',null,'the client can be cleared');
  perform pg_temp.is(pg_temp.client_of('hand'),'none','cleared');
  perform pg_temp.is(pg_temp.crm('rep',jsonb_build_object('kind','profile','id',pg_temp.id('hand'),'client',pg_temp.id('acme')))->>'refused',null,'and set again');
  foreach who in array array['beta','far'] loop
    perform pg_temp.is(pg_temp.crm('rep',jsonb_build_object('kind','profile','id',pg_temp.id('hand'),'client',pg_temp.id(who)))->>'refused','42501','not to a client the rep cannot open'); end loop;
  perform pg_temp.is(pg_temp.crm('other rep',jsonb_build_object('kind','profile','id',pg_temp.id('hand'),'client',''))->>'refused','42501','not by another agent');
  -- The rule sent this lead of Acme to an agent who cannot open Acme.
  foreach who in array array['',pg_temp.id('beta')::text] loop
    perform pg_temp.is(pg_temp.crm('other rep',jsonb_build_object('kind','profile','id',pg_temp.id('vip'),'client',who))->>'refused','42501','an agent cannot take a lead away from a client they cannot open'); end loop;
  perform pg_temp.is(pg_temp.client_of('vip'),'Acme','it is still a lead of Acme');
  perform pg_temp.is(pg_temp.ask('rep',format('public.crm_record(%L,%L,''read'')',pg_temp.id('a'),pg_temp.id('hand')))#>>'{client,name}','Acme','the lead says for which client it is');
end $$;

-- 7. The client page counts only leads the person can open, and each number opens a list of the same length.
do $$ declare who text; part text; begin
  update public.crm_lead_records set closed='won' where id=pg_temp.id('by campaign');
  -- One lead of the client is with another agent, and one is deleted.
  update public.crm_lead_records set deleted_at=now(),deleted_by=pg_temp.id('owner') where id=pg_temp.id('by campaign name');
  update public.crm_lead_records set owner_id=null where id=pg_temp.id('by campaign');
  foreach who in array array['owner','super','sales manager','rep'] loop
    foreach part in array array['all','open','won'] loop
      perform pg_temp.is(pg_temp.page(who)#>>array['leads',part],pg_temp.ask(who,format('public.crm_find(%L,''crmLeads'',%L,0)',pg_temp.id('a'),
        jsonb_build_object('client',pg_temp.id('acme'))||case part when 'all' then '{}' else jsonb_build_object('state',part) end))#>>'{listing,total}',who||' '||part); end loop; end loop;
  perform pg_temp.ok((pg_temp.page('owner')#>>'{leads,all}')::int>(pg_temp.page('sales manager')#>>'{leads,all}')::int
    and (pg_temp.page('sales manager')#>>'{leads,all}')::int>(pg_temp.page('rep')#>>'{leads,all}')::int and (pg_temp.page('rep')#>>'{leads,all}')::int>0,'each role counts fewer');
  foreach who in array array['by hand','manager','head','md','marketing'] loop
    perform pg_temp.ok(pg_temp.page(who)->'leads'='null' and pg_temp.page(who)::text !~ 'Contact|2010000000[12][1-9]',who||' gets nothing about leads'); end loop;
  perform pg_temp.is(pg_temp.ask('rep','(select count(client_id) from public.crm_lead_records)')->>'refused','42501','the lead table does not give the client');
  perform pg_temp.is(pg_temp.ask('rep',format('public.crm_find(%L,''crmLeads'',''{"client":"x"}'',0)',pg_temp.id('a')))->>'refused','23514','a wrong client in the address');
end $$;

-- 8. A won deal becomes a client, once.
do $$ declare lead uuid:=pg_temp.id('hand'); deal uuid; made jsonb; change jsonb; begin
  perform pg_temp.crm('rep',jsonb_build_object('kind','deal','id',lead,'name','Retainer','value','900','currency','EGP'));
  select id into strict deal from private.crm_deals where lead_id=lead;
  change:=jsonb_build_object('name','Hand Trading','group','ext','deal',deal,'contacts','[{"name":"Hand"}]'::jsonb);
  perform pg_temp.is(pg_temp.ask('owner',format('public.save_client(%L,null,null,%L)',pg_temp.id('a'),change))->>'refused','42501','the deal is not won yet');
  perform pg_temp.crm('rep',jsonb_build_object('kind','deal','id',lead,'deal',deal,'stage','won'));
  perform pg_temp.is(pg_temp.ask('rep',format('public.save_client(%L,null,null,%L)',pg_temp.id('a'),change))->>'refused','42501','an agent cannot add clients, as today');
  perform pg_temp.is(pg_temp.ask('md',format('public.save_client(%L,null,null,%L)',pg_temp.id('a'),change))->>'refused','42501','an MD who sees no leads cannot use the deal');
  perform pg_temp.is(pg_temp.ask('outsider',format('public.save_client(%L,null,null,%L)',pg_temp.id('b'),change))->>'refused','42501','a deal of another workspace');
  made:=pg_temp.ask('admin',format('public.save_client(%L,null,null,%L)',pg_temp.id('a'),change));
  perform pg_temp.know('from deal',(made#>>'{}')::uuid);
  perform pg_temp.ok(pg_temp.page('admin','from deal') @> '{"name":"Hand Trading","status":"active","contacts":[{"name":"Hand"}],"fee":null}','the client');
  perform pg_temp.is(pg_temp.ask('owner',format('public.save_client(%L,null,null,%L)',pg_temp.id('a'),change||'{"name":"Again"}'))->>'refused','PT409','a second time');
  perform pg_temp.is(pg_temp.ask('owner',format('public.save_client(%L,null,null,%L)',pg_temp.id('a'),'{"name":" hand trading","group":"ext"}'))->>'refused','23505','a name that exists');
  perform pg_temp.is(pg_temp.ask('rep',format('public.crm_record(%L,%L,''read'')',pg_temp.id('a'),lead))#>>'{deals,0,client}',pg_temp.id('from deal')::text,'the deal knows its client');
end $$;

-- 9. Health, at the exact limits.
do $$ declare a uuid:=pg_temp.id('a'); c uuid:=pg_temp.id('beta'); today date:=(now() at time zone 'Africa/Cairo')::date; job uuid; days int; want text; who text; bad jsonb; begin
  delete from public.campaigns where name in ('Beta only','Autumn'); delete from public.projects where client_id=c;
  update public.crm_lead_records set client_id=null where client_id=c;
  perform pg_temp.is(pg_temp.rules('beta'),'good','nothing wrong');
  insert into public.tasks(workspace_id,client_account_id,title,assignee,created_by,due_on) values(a,c,'Report',pg_temp.id('by hand'),pg_temp.id('owner'),today) returning id into job;
  for days,want in values(0,'good'),(1,'late'),(3,'late'),(4,'overdue') loop
    update public.tasks set due_on=today-days where id=job; perform pg_temp.is(pg_temp.rules('beta'),want,days||' days late'); end loop;
  update public.tasks set status='cancelled' where id=job; perform pg_temp.is(pg_temp.rules('beta'),'good','a cancelled task');
  for days,want in values(31,'good'),(30,'contract'),(-5,'contract') loop
    update public.time_accounts set contract_end=today+days where id=c; perform pg_temp.is(pg_temp.rules('beta'),want,'contract ends in '||days); end loop;
  update public.time_accounts set contract_end=null,created_at=now()-interval '14 days 1 minute' where id=c; perform pg_temp.is(pg_temp.rules('beta'),'quiet','14 days without finished work');
  update public.tasks set status='done' where id=job; perform pg_temp.is(pg_temp.rules('beta'),'good','work was finished today');
  update private.task_first_completions set completed_at=now()-interval '13 days' where task_id=job; perform pg_temp.is(pg_temp.rules('beta'),'good','13 days ago');
  update private.task_first_completions set completed_at=now()-interval '15 days' where task_id=job; perform pg_temp.is(pg_temp.rules('beta'),'quiet','15 days ago');
  update private.task_first_completions set completed_at=now() where task_id=job;
  -- Leads: 10 in the 30 days before, then 6, 5 and 5 with only 9 before.
  insert into public.crm_lead_records(workspace_id,team_id,source,client_id,received_at)
    select a,(select id from private.teams where name='West'),'Health '||n,c,now()-case when n<=10 then interval '40 days' else interval '2 days' end from generate_series(1,16) n;
  perform pg_temp.is(pg_temp.rules('beta'),'good','6 leads after 10');
  delete from public.crm_lead_records where source='Health 16'; perform pg_temp.is(pg_temp.rules('beta'),'leads','5 leads after 10');
  delete from public.crm_lead_records where source='Health 1'; perform pg_temp.is(pg_temp.rules('beta'),'good','too few leads to say');
  -- Several rules, the serious ones first. The page shows them to the team without numbers or names.
  update public.tasks set status='todo',due_on=today-9 where id=job; update public.time_accounts set contract_end=today where id=c;
  perform pg_temp.is(pg_temp.rules('beta'),'overdue,contract','two rules');
  perform pg_temp.is(pg_temp.page('owner','beta')#>>'{health,0,at}',(today-9)::text,'since when');
  update public.time_accounts set paused=true where id=c; perform pg_temp.is(pg_temp.rules('beta'),'none','a paused client');
  update public.time_accounts set paused=false,account_group='int' where id=c; perform pg_temp.is(pg_temp.rules('beta'),'none','an internal client');
  update public.time_accounts set account_group='ext' where id=c;
  -- The workspace changes a limit.
  foreach who in array array['manager','teammate','viewer','outsider','signed out'] loop
    perform pg_temp.is(pg_temp.ask(who,format('public.save_client_limits(%L,%L)',a,'{"lateDays":9,"contractDays":30,"leadsDrop":50,"leadsMin":10,"quietDays":14}'))->>'refused','42501',who||' cannot set limits'); end loop;
  foreach bad in array array['{}','{"lateDays":-1,"contractDays":30,"leadsDrop":50,"leadsMin":10,"quietDays":14}','{"lateDays":9,"contractDays":30,"leadsDrop":50,"leadsMin":10,"quietDays":14,"more":1}']::jsonb[] loop
    perform pg_temp.is(pg_temp.ask('owner',format('public.save_client_limits(%L,%L)',a,bad))->>'refused','23514','refused '||bad::text); end loop;
  perform pg_temp.is(pg_temp.ask('md',format('public.save_client_limits(%L,%L)',a,'{"lateDays":9,"contractDays":30,"leadsDrop":50,"leadsMin":10,"quietDays":14}'))->>'refused',null,'the MD sets limits');
  perform pg_temp.is(pg_temp.rules('beta'),'contract,late','9 days late is within the new limit');
  perform pg_temp.ok(pg_temp.ask('owner',format('public.client_list(%L)',a)) @> '{"limits":{"lateDays":9}}' and pg_temp.ask('owner',format('public.client_list(%L)',pg_temp.id('b'))) ->>'refused'='42501'
    and pg_temp.ask('outsider',format('public.client_list(%L)',pg_temp.id('b'))) @> '{"limits":{"lateDays":3}}','only in this workspace');
end $$;

-- A project made by mistake goes with its campaigns. A task, a source or a lead of a campaign keeps it.
do $$ declare a uuid:=pg_temp.id('a'); p uuid; c uuid; held uuid; removal text; known_as text; begin
  perform pg_temp.act_as('owner');
  insert into public.projects(workspace_id,name) values(a,'Mistake') returning id into p;
  insert into public.campaigns(workspace_id,project_id,name,meta_campaign_id,meta_account_id) values(a,p,'Imported by mistake','991','888') returning id into c;
  removal:=format('public.delete_workspace_project(%L,%L,''Mistake'')',a,p);
  insert into public.tasks(workspace_id,project_id,title,assignee,created_by) values(a,p,'Real work',pg_temp.id('by hand'),pg_temp.id('owner')) returning id into held;
  perform pg_temp.is(pg_temp.ask('owner',removal)->>'refused','23503','a task keeps the project');
  delete from public.tasks where id=held;
  insert into public.sources(workspace_id,project_id,name,platform,reference) values(a,p,'Real page','facebook_page','real.page') returning id into held;
  perform pg_temp.is(pg_temp.ask('owner',removal)->>'refused','23503','a source keeps the project');
  delete from public.sources where id=held;
  foreach known_as in array array['991',' imported BY mistake'] loop
    perform pg_temp.send('of '||known_as,'+201000000041','Villa','Main',jsonb_build_object('campaign',known_as)); held:=pg_temp.id('of '||known_as);
    perform pg_temp.is(pg_temp.ask('owner',removal)->>'refused','23503','a lead of a campaign keeps the project, known as '||known_as);
    delete from public.crm_lead_records where id=held;
  end loop;
  -- An inquiry that waits for a decision still finds its client through the campaign.
  insert into private.crm_disputes(workspace_id,source,account,historical,input,reason,candidates) values(a,'Facebook','Main',false,'{"campaign":"991"}','match','{}');
  perform pg_temp.is(pg_temp.ask('owner',removal)->>'refused','23503','an inquiry that waits keeps the project');
  update private.crm_disputes set decision='separate' where workspace_id=a and input='{"campaign":"991"}';
  insert into private.crm_channels(workspace_id,channel,account,mode,changed_by) values(a,'google','mistake','review',pg_temp.id('owner'));
  insert into private.crm_submissions(workspace_id,channel,account,ref,input,state) values(a,'google','mistake','m1','{"campaign":"imported BY mistake"}','review');
  perform pg_temp.is(pg_temp.ask('owner',removal)->>'refused','23503','and so does one from a form');
  delete from private.crm_channels where workspace_id=a and account='mistake';
  insert into private.workspace_feature_overrides(workspace_id,user_id,settings) values(a,pg_temp.id('admin'),'{"campaigns":false}');
  perform pg_temp.is(pg_temp.ask('admin',removal)->>'refused','23503','an Admin who may not change campaigns');
  delete from private.workspace_feature_overrides;
  insert into private.workspace_member_section_levels(workspace_id,user_id,levels,blocked_functions) values(a,pg_temp.id('admin'),'{}','{campaigns.delete}');
  perform pg_temp.is(pg_temp.ask('admin',removal)->>'refused','23503','an Admin who may not delete campaigns');
  delete from private.workspace_member_section_levels;
  perform pg_temp.is(pg_temp.ask('head',removal)->>'refused','42501','a head deletes no project, as today');
  perform pg_temp.ok(exists(select from public.campaigns where id=c),'a refusal deletes nothing');
  perform pg_temp.is(pg_temp.ask('admin',removal)->>'refused',null,'an Admin deletes the project');
  perform pg_temp.ok(not exists(select from public.projects where id=p) and not exists(select from public.campaigns where id=c),'and its campaigns are gone');
  perform pg_temp.is((select string_agg(area||' '||action,',') from private.portal_notification_events where action='removed' and resource_id in (p,c)),'project removed','one notice for the project, none for each campaign');
end $$;

-- 10. Too many changes in a minute, then a person leaves and the workspace goes.
do $$ begin
  perform pg_temp.act_as('owner');
  begin
    for n in 1..61 loop perform public.save_client(pg_temp.id('a'),pg_temp.id('beta'),(select version from public.time_accounts where id=pg_temp.id('beta')),'{"notes":"x"}'); end loop;
    raise exception 'No limit on changes';
  exception when sqlstate 'PT429' then null; end;
  delete from public.workspace_members where workspace_id=pg_temp.id('a') and user_id=pg_temp.id('manager');
  perform pg_temp.ok((select manager_id is null from public.time_accounts where id=pg_temp.id('acme')),'the client has no account manager any more');
  delete from public.workspace_members where workspace_id=pg_temp.id('a') and user_id=pg_temp.id('viewer');
  perform pg_temp.act_as('owner');
  perform public.delete_workspace(pg_temp.id('a'),'One');
  perform pg_temp.ok(not exists(select from public.time_accounts where workspace_id=pg_temp.id('a')) and not exists(select from private.client_teams)
    and not exists(select from private.client_contacts) and not exists(select from private.client_settings),'nothing of the clients is left');
  perform pg_temp.is(pg_temp.sees('outsider','b'),'Far','the other workspace is as it was');
end $$;
rollback;
