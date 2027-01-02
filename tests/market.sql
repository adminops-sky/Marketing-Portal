begin;
-- Market intelligence: whose a source is, who reads its posts by each way, word search, alerts, the daily summary, credits, found businesses, health.
create temp table people(name text primary key,id uuid default gen_random_uuid(),role text,dept text,teams text[] default '{}',crm text);
create temp table known(name text primary key,id uuid default gen_random_uuid());
-- "Sky" works for Acme and "West" for Beta. Only people of Digital have Market Intelligence by their role.
insert into people(name,role,dept,teams,crm) values('owner','owner',null,'{}',null),('admin','admin',null,'{}',null),('md','md',null,'{}',null),('super',null,null,'{}',null),
  ('head','head','DG','{Sky}',null),('analyst','analyst','DG','{Sky}',null),('other head','head','DG','{West}',null),('no client','lead','DG','{}',null),
  ('teammate','member',null,'{Sky}',null),('manager','member',null,'{}',null),('closed','analyst','DG','{Sky}',null),('viewer','viewer',null,'{Sky}',null),
  ('rep','member',null,'{West}','sales_agent'),('sales head','member',null,'{West}','sales_manager'),('outsider','owner',null,'{}',null);
insert into known(name) values('a'),('b'),('acme'),('beta'),('inner'),('far'),('acme work'),('beta work'),('inner work'),('free work'),('far work'),
  ('acme page'),('acme rival'),('beta page'),('inner page'),('free page'),('far page');
grant select on people,known to authenticated,anon,service_role;

create function pg_temp.id(n text) returns uuid language sql as $$ select id from people where name=n union all select id from known where name=n $$;
create function pg_temp.ok(fact boolean,label text) returns void language plpgsql as $$ begin if fact is not true then raise exception 'Not true: %',label; end if; end $$;
create function pg_temp.is(got text,want text,label text) returns void language plpgsql as $$ begin
  if got is distinct from want then raise exception '%: got %, expected %',label,coalesce(got,'nothing'),coalesce(want,'nothing'); end if; end $$;
create function pg_temp.same(got jsonb,want jsonb,label text) returns void language sql as $$ select pg_temp.is(got::text,want::text,label) $$;
-- One request of the browser: the answer, or the error code.
create function pg_temp.ask(who text,call text) returns jsonb language plpgsql as $$
declare answer jsonb;
begin
  perform set_config('request.jwt.claim.sub',coalesce(pg_temp.id(who)::text,''),true);
  delete from private.api_rate_buckets;
  perform set_config('role',case who when 'signed out' then 'anon' when 'server' then 'service_role' else 'authenticated' end,true);
  begin execute 'select to_jsonb(('||call||'))' into answer;
  exception when others then answer:=jsonb_build_object('refused',sqlstate); end;
  perform set_config('role','none',true); perform set_config('request.jwt.claim.sub','',true);
  return coalesce(answer,'null');
end $$;
create function pg_temp.reads(who text,query text) returns text language sql as $$
  select coalesce(x->>'refused',x#>>'{}') from (select case jsonb_typeof(x) when 'object' then x else x end x from pg_temp.ask(who,'select coalesce(string_agg(x::text,'','' order by x::text),'''') from ('||query||') q(x)') x) y $$;
create function pg_temp.posts(who text) returns text language sql as $$ select pg_temp.reads(who,'select content from public.signals') $$;
-- One page from a provider: a run of a source, finished by the worker.
create function pg_temp.collect(source text,items jsonb,result text default 'complete',charged int default 1,by text default 'owner',parent uuid default null) returns int language plpgsql as $$
declare rid uuid;
begin
  insert into public.sync_runs(workspace_id,project_id,source_id,requested_by,state,started_at,parent_signal_id)
    select workspace_id,project_id,id,pg_temp.id(by),'running',now(),parent from public.sources where id=pg_temp.id(source) returning id into rid;
  perform pg_temp.ok((pg_temp.ask('server',format('public.finish_collection_page(%L,%L,%L,%L,null)',rid,result,charged,items)))->>'refused' is null,'the worker finishes');
  return (select rows_saved from public.sync_runs where id=rid);
end $$;
create function pg_temp.post(ref text,more jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_array(jsonb_build_object('external_id',ref,'content',ref,'search_text',lower(ref),'url','https://www.facebook.com/page/posts/'||ref,'published_at',now()-interval '1 hour',
    'sentiment','neutral','topic','other','segment','unassigned','summary','Short','classification_method','gemini-flash')||more) $$;
create function pg_temp.bad(ref text,more jsonb default '{}') returns jsonb language sql as $$ select pg_temp.post(ref,'{"sentiment":"negative","topic":"service","alert_type":"complaint"}'||more) $$;
-- Who got the alerts of a client since the last look, by name.
create function pg_temp.told(client text) returns text language plpgsql as $$
declare names text;
begin
  select string_agg(e.detail_code||':'||coalesce((select string_agg(p.name,',' order by p.name) from private.portal_notification_recipients r join people p on p.id=r.user_id where r.event_id=e.id),''),' ' order by e.detail_code)
    into names from private.portal_notification_events e where e.area='client' and e.detail_code in ('complaint','emergency') and e.resource_id=pg_temp.id(client);
  delete from private.portal_notification_events where area='client';
  return coalesce(names,'');
end $$;
-- Who reads a notice of one kind, by name.
create function pg_temp.hears(kind text,about text default null) returns text language sql as $$
  select coalesce(string_agg(name,',' order by name),'') from people where name<>'outsider' and exists(select from
    jsonb_array_elements(pg_temp.ask(name,format('public.portal_notification_feed(''history'',null,''all'',%L,null,null)',kind))->'items') i where about is null or i->>'record'=about) $$;
create function pg_temp.rules(client text) returns text language sql as $$
  select coalesce((select string_agg(r->>'rule',',' order by n) from private.client_health(pg_temp.id('a')) h,jsonb_array_elements(h.rules) with ordinality x(r,n) where h.client_id=pg_temp.id(client)),'') $$;

do $$ declare a uuid:=pg_temp.id('a'); b uuid:=pg_temp.id('b'); begin
  insert into auth.users(id,email,email_confirmed_at) select id,id||'@market.test',now() from people;
  update private.account_approvals set approved_at=now() where approved_at is null;
  insert into private.platform_administrators(user_id) values(pg_temp.id('super'));
  insert into public.organizations(id,name) values(a,'Market');
  insert into public.workspaces(id,organization_id,name) values(a,a,'One'),(b,a,'Two');
  insert into public.time_accounts(id,workspace_id,name,account_group,created_at) values(pg_temp.id('acme'),a,'Acme','sky',now()),(pg_temp.id('beta'),a,'Beta','ext',now()),
    (pg_temp.id('inner'),a,'Our agency','int',now()),(pg_temp.id('far'),b,'Far','ext',now());
  insert into public.workspace_departments(workspace_id,code,name) values(a,'DG','Digital') on conflict do nothing;
  insert into public.workspace_members(workspace_id,user_id,role,display_name,department_code) select case name when 'outsider' then b else a end,id,role,name,dept from people where role is not null;
  delete from public.time_account_assignments where account_id<>pg_temp.id('inner');
  insert into private.teams(workspace_id,name) values(a,'Sky'),(a,'West');
  insert into tests.crm_access(workspace_id,user_id,role_code,teams) select a,id,crm,teams from people where crm is not null;
  insert into private.team_members(workspace_id,team_id,user_id) select a,t.id,p.id from people p join private.teams t on t.workspace_id=a and t.name=any(p.teams) on conflict do nothing;
  insert into private.client_teams(workspace_id,client_id,team_id) select a,pg_temp.id(c),t.id from (values('acme','Sky'),('beta','West')) x(c,team) join private.teams t on t.workspace_id=a and t.name=team;
  insert into public.projects(id,workspace_id,name,client_id) values(pg_temp.id('acme work'),a,'Acme social',pg_temp.id('acme')),(pg_temp.id('beta work'),a,'Beta social',null),
    (pg_temp.id('inner work'),a,'Our own pages',pg_temp.id('inner')),(pg_temp.id('free work'),a,'No client yet',null),(pg_temp.id('far work'),b,'Far social',pg_temp.id('far'));
  -- An old assignment of a viewer opens no client, so also no post and no alert.
  insert into public.time_account_assignments values(a,pg_temp.id('acme'),pg_temp.id('viewer'));
  insert into private.workspace_feature_overrides(workspace_id,user_id,settings) values(a,pg_temp.id('closed'),'{"accounts":false}'),(a,pg_temp.id('viewer'),'{"listening":true}');
  -- Sources as a worker or a migration adds them. Nothing here names a client.
  insert into public.sources(id,workspace_id,project_id,name,platform,reference,provider,eligibility,listening_purpose,brand_name)
    select pg_temp.id(s),w,pg_temp.id(p),s,'facebook_page',replace(s,' ','.'),'scrapecreators','approved',kind,case kind when 'community' then '' else s end
    from (values('acme page',a,'acme work','owned'),('acme rival',a,'acme work','competitor'),('beta page',a,'beta work','owned'),('inner page',a,'inner work','owned'),
      ('free page',a,'free work','owned'),('far page',b,'far work','owned')) x(s,w,p,kind);
end $$;

-- 1. Whose a source is.
do $$ declare who text; begin
  perform pg_temp.is((select string_agg(s.name||'='||coalesce(c.name,'nobody'),', ' order by s.name) from public.sources s left join public.time_accounts c on c.id=s.time_account_id where s.workspace_id=pg_temp.id('a')),
    'acme page=Acme, acme rival=Acme, beta page=nobody, free page=nobody, inner page=Our agency','a source belongs to the client of its project');
  perform pg_temp.is(pg_temp.ask('owner',format('public.link_client(%L,''project'',%L,%L)',pg_temp.id('a'),pg_temp.id('beta work'),pg_temp.id('beta')))->>'refused',null,'the project gets its client');
  perform pg_temp.is((select time_account_id::text from public.sources where id=pg_temp.id('beta page')),pg_temp.id('beta')::text,'and its sources follow');
  -- The old way to name a client cannot make a source and its project disagree.
  perform pg_temp.ask('owner',format('public.set_source_time_account(%L,%L,%L)',pg_temp.id('a'),pg_temp.id('beta page'),pg_temp.id('acme')));
  perform pg_temp.is((select time_account_id::text from public.sources where id=pg_temp.id('beta page')),pg_temp.id('beta')::text,'the project still decides');
  -- Another client for the project moves its posts too. So it needs the right to change sources, but only when there are some.
  insert into private.workspace_member_section_levels(workspace_id,user_id,levels) values(pg_temp.id('a'),pg_temp.id('admin'),'{"listening":"view"}');
  insert into known(name) values('empty work'); insert into public.projects(id,workspace_id,name) values(pg_temp.id('empty work'),pg_temp.id('a'),'No sources');
  perform pg_temp.is(pg_temp.ask('admin',format('public.link_client(%L,''project'',%L,%L)',pg_temp.id('a'),pg_temp.id('acme work'),pg_temp.id('beta')))->>'refused','42501','an Admin who may only read sources does not move them');
  perform pg_temp.is(pg_temp.ask('admin',format('public.link_client(%L,''project'',%L,%L)',pg_temp.id('a'),pg_temp.id('empty work'),pg_temp.id('beta')))->>'refused',null,'a project without sources is no problem');
  delete from private.workspace_member_section_levels where user_id=pg_temp.id('admin'); delete from public.projects where id=pg_temp.id('empty work');
end $$;
create function pg_temp.registers(who text,work text,word text default 'new.page',network text default 'instagram') returns text language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub',pg_temp.id(who)::text,true); set local role authenticated;
  insert into public.sources(workspace_id,project_id,name,platform,reference,provider) values(pg_temp.id('a'),pg_temp.id(work),'New source',network,word,'creatorcrawl');
  reset role; delete from public.sources where name='New source';
  return 'saved';
exception when others then reset role; return sqlstate; end $$;
do $$ declare who text; word text; begin
  foreach who in array array['owner','admin','super','head','analyst'] loop perform pg_temp.is(pg_temp.registers(who,'acme work'),'saved',who||' adds a source for Acme'); end loop;
  foreach who in array array['other head','no client','teammate','manager','closed','viewer','md','rep','outsider'] loop perform pg_temp.is(pg_temp.registers(who,'acme work'),'42501',who||' does not'); end loop;
  perform pg_temp.is(pg_temp.registers('owner','free work'),'42501','a project without a client gets no new source');
  perform pg_temp.is(pg_temp.registers('head','beta work'),'42501','not for a client the head cannot open');
  -- A search word: Arabic, spaces, no account of a person.
  foreach word in array array['شقق للبيع','new cairo flats','ab'] loop perform pg_temp.is(pg_temp.registers('owner','acme work',word,'tiktok_search'),'saved','the word '||word); end loop;
  foreach word in array array['@someone','a',' flats','flats '||chr(10)||'x',repeat('x',81)] loop perform pg_temp.is(pg_temp.registers('owner','acme work',word,'tiktok_search'),'23514','not a word: '||left(word,20)); end loop;
  perform pg_temp.is(pg_temp.registers('owner','acme work','two words'),'23514','a page name still has no spaces');
  -- Only CreatorCrawl collects TikTok, also when the website does not ask.
  foreach word in array array['tiktok','tiktok_search'] loop
    begin insert into public.sources(workspace_id,project_id,name,platform,reference,provider) values(pg_temp.id('a'),pg_temp.id('acme work'),'New source',word,'flats','scrapecreators'); raise exception 'saved % with the wrong provider',word;
    exception when check_violation then null; end; end loop;
end $$;

-- 2. Who reads a post: Market Intelligence and the client, both.
insert into public.signals(workspace_id,project_id,source_id,external_id,content,search_text,sentiment,segment,topic,url,published_at)
  select s.workspace_id,s.project_id,s.id,'first',s.name,s.name,'inquiry','purchase intent','price','https://www.facebook.com/x/posts/1',now() from public.sources s where s.workspace_id in (pg_temp.id('a'),pg_temp.id('b'));
insert into public.sync_runs(workspace_id,project_id,source_id,requested_by,state,started_at,finished_at,created_at,credits,rows_saved)
  select workspace_id,project_id,id,pg_temp.id('owner'),'complete',now()-interval '3 days',now()-interval '3 days',now()-interval '3 days',1,1 from public.sources where workspace_id in (pg_temp.id('a'),pg_temp.id('b'));
create temp table sight(who text,sees text);
insert into sight values('owner','acme page,acme rival,beta page,free page,inner page'),('admin','acme page,acme rival,beta page,free page,inner page'),('md','acme page,acme rival,beta page,free page,inner page'),
  ('super','acme page,acme rival,beta page,far page,free page,inner page'),('head','acme page,acme rival,inner page'),('analyst','acme page,acme rival,inner page'),('other head','beta page,inner page'),
  ('no client','inner page'),('teammate',''),('manager',''),('closed',''),('viewer',''),('rep',''),('outsider','far page');
do $$ declare r record; n int; w uuid:=pg_temp.id('a'); chart text; begin
  for r in select * from sight loop
    n:=cardinality(string_to_array(nullif(replace(r.sees,'far page,',''),''),','));
    perform pg_temp.is(pg_temp.posts(r.who),r.sees,'posts for '||r.who);
    perform pg_temp.is(pg_temp.reads(r.who,'select name from public.sources'),r.sees,'sources for '||r.who);
    perform pg_temp.is(pg_temp.reads(r.who,'select s.name from public.sync_runs y join public.sources s on s.id=y.source_id'),r.sees,'runs for '||r.who);
    perform pg_temp.is(pg_temp.reads(r.who,'select count(*) from public.sync_runs'),cardinality(string_to_array(r.sees,','))::text,'and no run without its source for '||r.who);
    if r.who<>'outsider' then
      perform pg_temp.is(pg_temp.reads(r.who,format('select sum(records) from public.listening_breakdown(%L)',w)),coalesce(nullif(n-(r.sees ~ 'acme rival')::int,0)::text,''),'the overview counts, without competitors, for '||r.who);
      perform pg_temp.is(pg_temp.ask(r.who,format('public.personal_dashboard_totals(%L,true,true)',w))->>'signals',(coalesce(n,0)-(r.sees ~ 'acme rival')::int)::text,'and so do their own totals, for '||r.who);
      -- The charts beside those numbers count the same posts.
      if n>0 then foreach chart in array array['(select sum(posts+comments) from public.listening_activity(%1$L))','(select sum(posts+comments) from public.listening_activity_range(%1$L,%2$L::date-2,%2$L))',
        '(select sum((d->>''total'')::int) from jsonb_array_elements(public.dashboard_listening_activity(%1$L,%2$L::date-2,%2$L)->''series'') d)'] loop
        perform pg_temp.is(pg_temp.ask(r.who,format(chart,w,(now() at time zone 'Africa/Cairo')::date))#>>'{}',(n-(r.sees ~ 'acme rival')::int)::text,'a chart for '||r.who||': '||chart); end loop; end if;
      perform pg_temp.is(coalesce((pg_temp.ask(r.who,format('public.facebook_voice(%L,%L,30)',w,pg_temp.id('beta work')))->>'evidence')::int,0)::text,
        case when r.sees ~ 'beta' then '1' else '0' end,'competitor watch for '||r.who); end if;
  end loop;
  perform pg_temp.is(pg_temp.posts('signed out'),'42501','signed out');
  -- Who becomes account manager gets Market Intelligence with it.
  update public.time_accounts set manager_id=pg_temp.id('manager') where id=pg_temp.id('acme');
  insert into public.time_account_assignments values(w,pg_temp.id('acme'),pg_temp.id('manager')) on conflict do nothing;
  perform pg_temp.is(pg_temp.posts('manager'),'acme page,acme rival,inner page','the account manager reads the posts of the client');
  insert into private.workspace_feature_overrides(workspace_id,user_id,settings) values(w,pg_temp.id('manager'),'{"listening":false}');
  perform pg_temp.is(pg_temp.posts('manager'),'','unless a setting closes it');
  delete from private.workspace_feature_overrides where user_id=pg_temp.id('manager');
  update public.time_accounts set archived_at=now() where id=pg_temp.id('acme');
  perform pg_temp.is(pg_temp.posts('manager'),'','or the client ended');
  update public.time_accounts set archived_at=null where id=pg_temp.id('acme');
end $$;

-- 3. The ways around the row rules.
do $$ declare w uuid:=pg_temp.id('a'); who text; mine uuid:=(select id from public.signals where content='acme page'); theirs uuid:=(select id from public.signals where content='beta page');
  rival uuid:=(select id from public.signals where content='acme rival'); x jsonb; owners uuid; heads uuid; one bigint; begin
  -- Reviews. The account manager works too, now that they have the section.
  foreach who in array array['owner','super','head','manager'] loop
    perform pg_temp.is(pg_temp.ask(who,format('public.review_signal(%L,%L,''reviewed'',''inquiry'')',w,mine))->>'refused',null,who||' reviews a post of Acme'); end loop;
  foreach who in array array['other head','no client','teammate','closed','viewer','md','rep','outsider','signed out'] loop
    perform pg_temp.ok(pg_temp.ask(who,format('public.review_signal(%L,%L,''ignored'',''noise'')',w,mine))->>'refused' in ('42501','P0002'),who||' does not'); end loop;
  perform pg_temp.is(pg_temp.ask('head',format('public.review_signal(%L,%L,''ignored'',''noise'')',w,theirs))->>'refused','P0002','not a post of Beta');
  -- The level "view" reads and changes nothing, also not by a direct call.
  insert into private.workspace_member_section_levels(workspace_id,user_id,levels) values(w,pg_temp.id('analyst'),'{"listening":"view"}');
  perform pg_temp.ok(pg_temp.posts('analyst') like '%acme page%','the level view reads');
  perform pg_temp.is(pg_temp.ask('analyst',format('public.review_signal(%L,%L,''ignored'',''noise'')',w,mine))->>'refused','42501','and does not review');
  delete from private.workspace_member_section_levels where user_id=pg_temp.id('analyst');
  update public.signals set review_status='pending',sentiment='unclassified',segment=null,topic=null,competitor_dismissed_at=null where workspace_id=w;
  -- Posts that AI missed: one client at a time, with its market description.
  update public.time_accounts set market='Flats in New Cairo' where id=pg_temp.id('acme');
  update public.signals set observed_at=now()-interval '1 minute' where content like 'acme%';
  update public.signals set observed_at=now()-interval '1 hour' where workspace_id=w and content not like 'acme%';
  perform pg_temp.is(pg_temp.reads('head',format('select content||''/''||market from public.pending_signal_classification(%L)',w)),'acme page/Flats in New Cairo,acme rival/Flats in New Cairo','unsorted posts of one client');
  perform pg_temp.is(pg_temp.reads('no client',format('select content from public.pending_signal_classification(%L)',w)),'inner page','nothing of a client that is not theirs');
  perform pg_temp.is(pg_temp.reads('teammate',format('select content from public.pending_signal_classification(%L)',w)),'42501','nor without the section');
  -- A photo without a caption is the newest post, and of another client. AI has nothing to read in it, so it may not hide the others.
  insert into public.signals(workspace_id,project_id,source_id,external_id,content,search_text) select workspace_id,project_id,id,'photo',E' \n','' from public.sources where id=pg_temp.id('beta page');
  perform pg_temp.is(pg_temp.reads('owner',format('select content from public.pending_signal_classification(%L)',w)),'acme page,acme rival','a post without text is left out');
  delete from public.signals where external_id='photo';
  x:=jsonb_build_array(jsonb_build_object('id',theirs,'revision',md5('beta page'),'sentiment','positive','topic','price','segment','unassigned','summary','x','safety',false));
  perform pg_temp.is(pg_temp.ask('server',format('public.save_signal_classifications(%L,%L,''gemini'',%L)',w,pg_temp.id('head'),x))#>>'{}','0','an answer for a post of Beta is not saved for the head of Acme');
  perform pg_temp.is(pg_temp.ask('server',format('public.save_signal_classifications(%L,%L,''gemini'',%L)',w,pg_temp.id('other head'),x))#>>'{}','1','for the head of Beta it is');
  -- The category of a competitor's post.
  perform pg_temp.is(pg_temp.ask('head',format('public.begin_ai_category_classification(%L,''competitor'',%L)',w,rival))->>'text','acme rival','the head of Acme');
  perform pg_temp.is(pg_temp.ask('other head',format('public.begin_ai_category_classification(%L,''competitor'',%L)',w,rival))#>>'{}',null,'the head of Beta gets nothing');
  perform pg_temp.is(pg_temp.ask('server',format('public.finish_ai_category_classification(%L,%L,''competitor'',%L,%L,''Launch'',''gemini'')',w,pg_temp.id('other head'),rival,md5('acme rival')))#>>'{}','false','and saves nothing');
  -- A topic that somebody added can be deleted, but not over phrases that were added meanwhile. Its posts keep it.
  perform pg_temp.is(pg_temp.ask('owner',format('public.add_signal_topic(%L,''parking'')',w))#>>'{}','parking','a topic of the workspace');
  perform pg_temp.ask('owner',format('public.save_signal_topic_keywords(%L,''parking'',''[]'',''["garage"]'')',w));
  update public.signals set topic='parking' where id=mine;
  foreach who in array array['teammate','viewer','md','outsider','signed out','no client'] loop
    perform pg_temp.is(pg_temp.ask(who,format('public.delete_signal_topic(%L,''parking'',''["garage"]'')',w))->>'refused','42501',who||' deletes no topic'); end loop;
  perform pg_temp.is(pg_temp.ask('owner',format('public.delete_signal_topic(%L,''parking'',''[]'')',w))->>'refused','PT409','not over phrases that the screen did not show');
  perform pg_temp.is(pg_temp.ask('owner',format('public.delete_signal_topic(%L,''safety'',''[]'')',w))->>'refused','23514','not a built-in one');
  foreach who in array array['owner','admin'] loop
    perform pg_temp.is(pg_temp.ask(who,format('public.delete_signal_topic(%L,''parking'',''["garage"]'')',w))->>'refused',null,who||' deletes it, and a second time changes nothing'); end loop;
  perform pg_temp.is(pg_temp.ask('owner',format('public.workspace_signal_topic_types(%L)',w))::text,'[]','it is gone from the menu');
  perform pg_temp.is((select topic from public.signals where id=mine),'parking','its posts keep it');
  update public.signals set topic=null where id=mine;
  -- The numbers on the Overview.
  foreach who in array array['head/2/3','other head/2/2','owner/4/5'] loop
    perform pg_temp.is((select concat_ws('/',split_part(who,'/',1),o#>>'{listening,signals}',o#>>'{listening,sources}') from pg_temp.ask(split_part(who,'/',1),
      format('public.command_center_range_analytics(%L,(now() at time zone ''Africa/Cairo'')::date-1,(now() at time zone ''Africa/Cairo'')::date)',w)) o),who,'posts without competitors, and sources, on the Overview'); end loop;
  -- A task from a post.
  perform set_config('request.jwt.claim.sub',pg_temp.id('head')::text,true); set local role authenticated;
  insert into public.tasks(workspace_id,project_id,signal_id,title,created_by,assignee) values(w,pg_temp.id('acme work'),mine,'Answer a question about Acme',pg_temp.id('head'),pg_temp.id('head'));
  begin insert into public.tasks(workspace_id,project_id,signal_id,title,created_by,assignee) values(w,pg_temp.id('beta work'),theirs,'Not mine',pg_temp.id('head'),pg_temp.id('head'));
    raise exception 'A task from a post the head cannot open'; exception when insufficient_privilege then null; end;
  reset role;
  perform pg_temp.is(pg_temp.ask('owner',format('public.client_page(%L,%L)',w,pg_temp.id('acme')))#>>'{tasks,open}','1','the task counts for the client of the post');
  -- More people read the task than may read the post. Only its assignee and who may read the post get the link.
  insert into public.tasks(workspace_id,project_id,signal_id,title,created_by,assignee) values(w,pg_temp.id('acme work'),mine,'Answer a complaint',pg_temp.id('head'),pg_temp.id('teammate'));
  foreach who in array array['owner','md','super','head','analyst'] loop
    perform pg_temp.is(pg_temp.ask(who,format('(select count(*) from jsonb_each(public.task_links(%L,array(select id from public.tasks where workspace_id=%1$L))))',w))#>>'{}',
      case who when 'analyst' then '0' else '2' end,'links of the tasks that '||who||' reads'); end loop;
  owners:=(select id from public.tasks where assignee=pg_temp.id('teammate')); heads:=(select id from public.tasks where assignee=pg_temp.id('head') and signal_id=mine);
  perform pg_temp.same(pg_temp.ask('teammate',format('public.task_links(%L,array[%L,%L]::uuid[])',w,owners,heads)),jsonb_build_object(owners,'https://www.facebook.com/x/posts/1'),'the assignee gets the link without Market Intelligence, for their own task');
  foreach who in array array['viewer','other head','no client','rep','outsider'] loop perform pg_temp.is(pg_temp.ask(who,format('public.task_links(%L,array[%L,%L]::uuid[])',w,owners,heads))::text,'{}','no link for '||who); end loop;
  perform pg_temp.ok(pg_temp.reads('md','select title from public.tasks') ~ 'Answer a complaint','although more people read the task');
  insert into private.workspace_feature_overrides(workspace_id,user_id,settings) values(w,pg_temp.id('teammate'),'{"tasks":false}');
  perform pg_temp.is(pg_temp.ask('teammate',format('public.task_links(%L,array[%L]::uuid[])',w,owners))::text,'{}','nor for an assignee whose tasks are closed');
  delete from private.workspace_feature_overrides where user_id=pg_temp.id('teammate');
  update public.workspace_members set role='viewer' where user_id=pg_temp.id('teammate');
  perform pg_temp.is(pg_temp.ask('teammate',format('public.task_links(%L,array[%L]::uuid[])',w,owners))::text,'{}','nor for an assignee who became a viewer');
  update public.workspace_members set role='member' where user_id=pg_temp.id('teammate');
  -- Saved reports.
  owners:=(pg_temp.ask('owner',format('public.create_report(%L,''All clients'',current_date-3,current_date+1)',w))#>>'{}')::uuid;
  heads:=(pg_temp.ask('head',format('public.create_report(%L,''My clients'',current_date-3,current_date+1)',w))#>>'{}')::uuid;
  perform pg_temp.is((select string_agg(s->>'name',',' order by s->>'name') from public.reports r,jsonb_array_elements(r.snapshot->'sources') s where r.id=heads),'acme page,acme rival,inner page','a report holds only the sources of who makes it');
  foreach who in array array['owner','admin','md','super'] loop perform pg_temp.is(pg_temp.reads(who,'select title from public.reports'),'All clients,My clients','both reports for '||who); end loop;
  foreach who in array array['head','analyst'] loop perform pg_temp.is(pg_temp.reads(who,'select title from public.reports'),'My clients','one report for '||who); end loop;
  foreach who in array array['other head','no client','closed','teammate','viewer','rep','outsider'] loop perform pg_temp.is(pg_temp.reads(who,'select title from public.reports'),'','no report for '||who); end loop;
  perform pg_temp.is(pg_temp.hears('report','My clients'),'admin,analyst,md,owner,super','and only they hear about it');
  -- Who leaves the client reads the title no more, also not in an email that waits.
  one:=(select max(id) from private.portal_notification_events where area='report' and resource_id=heads);
  perform pg_temp.ok(private.notification_delivery_allowed(one,pg_temp.id('analyst')) and not private.notification_delivery_allowed(one,pg_temp.id('other head')),'by email too');
  delete from private.team_members where user_id=pg_temp.id('analyst');
  perform pg_temp.is(pg_temp.hears('report','My clients'),'admin,md,owner,super','not after leaving the client');
  perform pg_temp.ok(not private.notification_delivery_allowed(one,pg_temp.id('analyst')),'nor by email');
  insert into private.team_members(workspace_id,team_id,user_id) select w,id,pg_temp.id('analyst') from private.teams where workspace_id=w and name='Sky';
  -- A report of days without posts names no source. That does not open it to everyone.
  perform pg_temp.ask('head',format('public.create_report(%L,''Quiet week'',current_date-90,current_date-84)',w));
  perform pg_temp.is((select string_agg(name,',' order by name) from people where pg_temp.reads(name,'select title from public.reports') ~ 'Quiet week'),'admin,head,md,owner,super','a report without sources');
  perform pg_temp.is(pg_temp.hears('report','Quiet week'),'admin,md,owner,super','and its notice');
  delete from public.reports where title='Quiet week';
  perform pg_temp.is(pg_temp.ask('other head',format('public.saved_report_review(%L,%L)',w,heads))->>'refused','42501','nor its reviewer');
  perform pg_temp.is(pg_temp.ask('other head',format('public.review_report_draft(%L,%L,%L,''approved'')',w,heads,gen_random_uuid()))->>'refused','42501','nor approves its text');
  insert into private.report_review_assignments(report_id,workspace_id,reviewer,assigned_by) values(heads,w,pg_temp.id('other head'),pg_temp.id('owner'));
  perform pg_temp.is(pg_temp.reads('other head','select title from public.reports'),'My clients','unless they are its reviewer');
  -- Notices with the name of a source.
  perform pg_temp.is(pg_temp.hears('source'),'admin,owner,super','only Owners and Admins hear about sources');
  perform pg_temp.ok((select not private.notification_delivery_allowed(max(id),pg_temp.id('head')) and private.notification_delivery_allowed(max(id),pg_temp.id('admin')) from private.portal_notification_events where area='source' and workspace_id=w),'nor by email');
end $$;
-- A connected AI assistant of a head counts what the head can open, without the posts of competitors, the same as the pages.
do $$ declare w uuid:=pg_temp.id('a'); x jsonb; begin
  insert into private.agent_workspace_grants(workspace_id,user_id,oauth_client_id,resource_uri,expires_at,report_access) select w,pg_temp.id(p),'assistant','https://market.test/api/mcp',now()+interval '1 hour','draft'
    from unnest(array['head','owner']) p;
  insert into private.workspace_feature_overrides(workspace_id,user_id,settings) values(w,pg_temp.id('head'),'{"integrations":true}');
  perform set_config('request.jwt.claims','{"client_id":"assistant","aud":"https://market.test/api/mcp"}',true);
  perform pg_temp.same(pg_temp.ask('head',format('public.read_agent_workspace(''https://market.test/api/mcp'',%L,''overview'')',w))-'open_tasks'-'projects','{"collected_signals":2,"unreviewed_signals":2}','posts for the assistant of the head');
  perform pg_temp.is(pg_temp.ask('owner',format('public.read_agent_workspace(''https://market.test/api/mcp'',%L,''overview'')',w))->>'collected_signals','4','and of the owner');
  perform pg_temp.is((select sum((t->>'signals')::int)::text from jsonb_array_elements(pg_temp.ask('head',format('public.read_agent_signal_topics(''https://market.test/api/mcp'',%L)',w))) t),'2','topics too');
  perform pg_temp.is((select string_agg(t->>'title',',') from jsonb_array_elements(pg_temp.ask('head',format('public.list_agent_reports(''https://market.test/api/mcp'',%L)',w))) t),'My clients','and reports');
  perform pg_temp.is(pg_temp.ask('head',format('public.get_agent_report(''https://market.test/api/mcp'',%L,%L)',w,(select id from public.reports where title='All clients')))->>'refused','P0002','not the report of everything');
  perform pg_temp.is(pg_temp.ask('head',format('public.save_agent_report(''https://market.test/api/mcp'',%L,%L,%L,''Text'',array[''signals''])',w,(select id from public.reports where title='All clients'),gen_random_uuid()))->>'refused','P0002','and writes no text for it');
  update private.agent_workspace_grants set management_enabled=true;
  perform pg_temp.is(pg_temp.ask('owner',format('public.agent_workspace_operation(''https://market.test/api/mcp'',%L,''create_source'',%L)',w,
    jsonb_build_object('project_id',pg_temp.id('acme work'),'name','By assistant','platform','tiktok_search','reference','flats')))->>'refused',null,'the assistant of the owner adds a word');
  perform pg_temp.is((select provider from public.sources where name='By assistant'),'creatorcrawl','with the provider of the website');
  perform pg_temp.is((select time_account_id::text from public.sources where name='By assistant'),pg_temp.id('acme')::text,'for the client of the project');
  delete from public.sources where name='By assistant';
  perform pg_temp.is(pg_temp.ask('owner',format('public.agent_workspace_operation(''https://market.test/api/mcp'',%L,''create_source'',%L)',w,
    jsonb_build_object('project_id',pg_temp.id('free work'),'name','By assistant','platform','instagram','reference','flats')))->>'refused','23514','but not in a project without a client');
  -- A review by the assistant decides about a complaint like a review by a person.
  for x in select * from jsonb_array_elements('[["negative","complaint"],["negative","complaint"],["positive",null],["sarcasm","complaint"],["inquiry",null]]') loop
    perform pg_temp.is(pg_temp.ask('owner',format('public.agent_workspace_operation(''https://market.test/api/mcp'',%L,''review_signal'',%L)',w,
      jsonb_build_object('record_id',(select id from public.signals where content='acme page'),'sentiment',x->>0)))->>'refused',null,'the assistant says '||(x->>0));
    perform pg_temp.is((select alert_type from public.signals where content='acme page'),x->>1,'after '||(x->>0)); end loop;
  update public.signals set sentiment='unclassified',alert_type=null where content='acme page';
  perform set_config('request.jwt.claims','{}',true);
  delete from private.workspace_feature_overrides where user_id=pg_temp.id('head'); delete from private.agent_workspace_grants;
end $$;

-- 4. Search by word, and the AI answer of each client.
do $$ declare a uuid:=pg_temp.id('a'); src uuid; run uuid; begin
  delete from public.tasks where workspace_id=a; delete from public.signals where workspace_id in (a,pg_temp.id('b'));
  insert into known(name) values('acme word'),('beta word'),('acme group');
  insert into public.sources(id,workspace_id,project_id,name,platform,reference,provider,eligibility,listening_purpose,brand_name) values
    (pg_temp.id('acme word'),a,pg_temp.id('acme work'),'acme word','tiktok_search','شقق للبيع','creatorcrawl','approved','owned','Acme'),
    (pg_temp.id('beta word'),a,pg_temp.id('beta work'),'beta word','tiktok_search','شقق للبيع','creatorcrawl','approved','community',''),
    (pg_temp.id('acme group'),a,pg_temp.id('acme work'),'acme group','facebook_group','555000','scrapecreators','approved','community','');
  perform pg_temp.is(pg_temp.collect('acme word',pg_temp.post('7100000001',jsonb_build_object('url','https://www.tiktok.com/@somebody/video/7100000001','sentiment','negative','alert_type','complaint')))::text,'1','a video found by a word');
  perform pg_temp.is((select url from public.signals where external_id='7100000001'),'https://www.tiktok.com/@_/video/7100000001','its link names nobody');
  perform pg_temp.collect('acme word',pg_temp.post('8200000001',jsonb_build_object('url','https://www.tiktok.com/@another')),parent=>(select id from public.signals where external_id='7100000001'));
  perform pg_temp.is((select url from public.signals where external_id='8200000001'),'https://www.tiktok.com/@_/video/7100000001','nor does the link of a comment');
  perform pg_temp.is((select platform from private.signal_classifications where external_id='7100000001'),'tiktok','the answer is kept for TikTok');
  -- The same video for Beta. The answer that was made for Acme is not used.
  insert into public.sync_runs(workspace_id,project_id,source_id,requested_by,state,started_at) select workspace_id,project_id,id,pg_temp.id('owner'),'running',now() from public.sources where id=pg_temp.id('beta word') returning id into run;
  perform pg_temp.is(pg_temp.reads('server',format('select external_id from public.read_collection_classifications(%L,array[''7100000001''])',run)),'','no answer yet for Beta');
  perform pg_temp.ask('server',format('public.finish_collection_page(%L,''complete'',1,%L,null)',run,pg_temp.post('7100000001','{"sentiment":"positive"}')));
  perform pg_temp.is((select string_agg(src.name||'='||s.sentiment||coalesce('/'||s.alert_type,''),', ' order by src.name) from public.signals s join public.sources src on src.id=s.source_id where s.external_id='7100000001'),
    'acme word=negative/complaint, beta word=positive','each client keeps its own answer');
  insert into public.sync_runs(workspace_id,project_id,source_id,requested_by,state,started_at) select workspace_id,project_id,id,pg_temp.id('owner'),'running',now() from public.sources where id=pg_temp.id('acme word') returning id into run;
  perform pg_temp.is(pg_temp.reads('server',format('select external_id||sentiment from public.read_collection_classifications(%L,array[''7100000001''])',run)),'7100000001negative','the next time for Acme it is known');
  perform pg_temp.is(pg_temp.ask('server',format('public.worker_market(%L)',run))#>>'{}','Flats in New Cairo','and AI gets the market description');
  perform pg_temp.is(pg_temp.ask('owner',format('public.worker_market(%L)',run))->>'refused','42501','only the worker asks for it');
  update public.sync_runs set state='complete',finished_at=now(),credits=1 where id=run;
  -- AI gave no answer for Beta. The one that Acme got does not fill the gap, also not the next time.
  perform pg_temp.collect('acme page',pg_temp.post('shared','{"sentiment":"negative"}'));
  for n in 1..2 loop
    perform pg_temp.collect('beta page',jsonb_build_array(jsonb_build_object('external_id','shared','content','shared','search_text','shared')));
    perform pg_temp.is((select sentiment from public.signals where external_id='shared' and source_id=pg_temp.id('beta page')),'unclassified','no answer borrowed, time '||n); end loop;
  delete from public.signals where evidence_kind='comment'; delete from public.sync_runs where workspace_id=a; delete from public.signals where workspace_id=a;
  delete from private.signal_classifications; delete from private.portal_notification_events;
end $$;

-- The words that sort a post of a competitor when AI did not: Arabic as people write it, and no words that only look alike.
do $$ declare r record; begin
  for r in select * from (values('ندوة عن الاستثمار','Events'),('ندوه','Events'),('حضرنا ندوات كثيرة','Events'),('ورشة عمل للمصممين','Events'),('ورش تدريبيه','Events'),
    ('#ورشة_عمل','Events'),('ندعوكم الي فعالية خاصة','Events'),('الفعاليه يوم الخميس','Events'),('فعاليات','Events'),('معرض','Events'),
    ('اختتام ورشة العمل','Events'),('ورشه العمل','Events'),('ندعوكم لورشة عمل','Events'),('ندعوكم لورشه عمل','Events'),('#اكثر_فعالية','Other'),('منظف اكثر فعالية','Other'),('زيادة الفعالية','Other'),('نعمل بكفاءة وفعالية','Other'),('زوروا ورشة السيارات','Other'),('سيارات بورش عملت ضجة','Other')) x(words,category) loop
    insert into public.signals(workspace_id,project_id,source_id,external_id,content,search_text) select workspace_id,project_id,id,'words',r.words,r.words from public.sources where id=pg_temp.id('acme rival');
    perform pg_temp.is((select post_category from public.signals where external_id='words'),r.category,r.words);
    delete from public.signals where external_id='words';
  end loop;
end $$;

-- 5. Alerts: everyone who works for the client, once for each post.
do $$ declare a uuid:=pg_temp.id('a'); x jsonb; who text; rid uuid; post uuid; team text:='analyst,head,manager,teammate'; begin
  -- "closed" cannot open clients, and a viewer opens none.
  perform pg_temp.collect('acme page',pg_temp.bad('c1')||pg_temp.bad('c2')||pg_temp.post('nice')||pg_temp.bad('fire','{"topic":"safety","alert_type":"possible emergency"}'));
  perform pg_temp.is(pg_temp.told('acme'),'complaint:'||team||' emergency:'||team,'one notice for two complaints, one for the emergency');
  perform pg_temp.collect('acme page',pg_temp.bad('c1')||pg_temp.bad('c2'));
  perform pg_temp.is(pg_temp.told('acme'),'','the same posts again');
  perform pg_temp.collect('acme word',pg_temp.bad('c1'));
  perform pg_temp.is(pg_temp.told('acme'),'','the same post through another source of Acme');
  perform pg_temp.collect('beta page',pg_temp.bad('c1'));
  perform pg_temp.is(pg_temp.told('beta'),'complaint:other head,rep,sales head','but Beta hears about it from its own source');
  perform pg_temp.collect('acme rival',pg_temp.bad('r1')); perform pg_temp.is(pg_temp.told('acme'),'','a complaint about a competitor');
  perform pg_temp.collect('acme page',pg_temp.bad('old',jsonb_build_object('published_at',now()-interval '8 days'))); perform pg_temp.is(pg_temp.told('acme'),'','a post from last week');
  perform pg_temp.collect('acme group',pg_temp.bad('g1')||pg_temp.bad('g2','{"topic":"safety","alert_type":"possible emergency"}')); perform pg_temp.is(pg_temp.told('acme'),'','strangers in a group, who can mean any business');
  perform pg_temp.collect('free page',pg_temp.bad('f1'));
  perform pg_temp.is((select count(*)::text from private.portal_notification_events where detail_code='complaint'),'0','a source without a client');
  -- Our own pages: everybody is assigned to an internal client, so only its account manager hears. Without one the Owners and Admins do.
  perform pg_temp.collect('inner page',pg_temp.bad('i1')); perform pg_temp.is(pg_temp.told('inner'),'complaint:admin,owner','our own page');
  update public.time_accounts set manager_id=pg_temp.id('teammate') where id=pg_temp.id('inner');
  perform pg_temp.collect('inner page',pg_temp.bad('i2')); perform pg_temp.is(pg_temp.told('inner'),'complaint:teammate','with an account manager');
  update public.time_accounts set manager_id=null where id=pg_temp.id('inner');
  -- A client without people.
  delete from private.client_teams where client_id=pg_temp.id('beta');
  perform pg_temp.collect('beta page',pg_temp.bad('b1')); perform pg_temp.is(pg_temp.told('beta'),'complaint:admin,owner','nobody works for Beta');
  insert into private.client_teams(workspace_id,client_id,team_id) select a,pg_temp.id('beta'),id from private.teams where workspace_id=a and name='West';
  -- A post that AI missed at first alerts when it is sorted later.
  perform pg_temp.collect('acme page',jsonb_build_array(jsonb_build_object('external_id','late','content','late','search_text','late')));
  perform pg_temp.is(pg_temp.told('acme'),'','not sorted yet');
  x:=jsonb_build_array(jsonb_build_object('id',(select id from public.signals where external_id='late'),'revision',md5('late'),'sentiment','negative','topic','price','segment','unassigned','summary','x','safety',false));
  perform pg_temp.ask('server',format('public.save_signal_classifications(%L,%L,''gemini'',%L)',a,pg_temp.id('head'),x));
  perform pg_temp.is(pg_temp.told('acme'),'complaint:'||team,'sorted later');
  -- A client that ended: AI is not asked for its posts, and nobody is told. Active again within the week, the next collection tells them.
  perform pg_temp.collect('acme page',jsonb_build_array(jsonb_build_object('external_id','gone','content','gone','search_text','gone')));
  perform pg_temp.is(pg_temp.reads('head',format('select content from public.pending_signal_classification(%L)',a)),'gone','an unsorted post');
  update public.time_accounts set archived_at=now() where id=pg_temp.id('acme');
  perform pg_temp.is(pg_temp.reads('head',format('select content from public.pending_signal_classification(%L)',a)),'','not after the client ended');
  x:=jsonb_build_array(jsonb_build_object('id',(select id from public.signals where external_id='gone'),'revision',md5('gone'),'sentiment','negative','topic','price','segment','unassigned','summary','x','safety',false));
  perform pg_temp.is(pg_temp.ask('server',format('public.save_signal_classifications(%L,%L,''gemini'',%L)',a,pg_temp.id('head'),x))#>>'{}','1','sorted all the same'); perform pg_temp.is(pg_temp.told('acme'),'','an ended client');
  update public.time_accounts set archived_at=null where id=pg_temp.id('acme');
  perform pg_temp.collect('acme page',pg_temp.post('back')); perform pg_temp.is(pg_temp.told('acme'),'complaint:'||team,'active again');
  -- What a person reads: the client, not the post. Also without Market Intelligence.
  perform pg_temp.collect('acme page',pg_temp.bad('secret words'));
  foreach who in array array['manager','teammate','head'] loop
    x:=pg_temp.ask(who,'public.portal_notification_feed(''history'',null,''all'',''client'',null,null)');
    perform pg_temp.ok(x#>'{items,0}' @> jsonb_build_object('record','Acme','action','complaint','clientId',pg_temp.id('acme')) and x::text !~ 'secret',who||' reads the notice'); end loop;
  perform pg_temp.is(pg_temp.ask('other head','public.portal_notification_feed(''history'',null,''all'',''client'',null,null)')->>'items','[]','the team of Beta does not');
  delete from private.team_members where user_id=pg_temp.id('teammate');
  perform pg_temp.is(pg_temp.ask('teammate','public.portal_notification_feed(''history'',null,''all'',''client'',null,null)')->>'items','[]','nor someone who left the team');
  insert into private.team_members(workspace_id,team_id,user_id) select a,id,pg_temp.id('teammate') from private.teams where workspace_id=a and name='Sky';
  -- Nor someone who became a viewer and is still assigned to the client by hand.
  insert into public.time_account_assignments values(a,pg_temp.id('acme'),pg_temp.id('teammate'));
  perform pg_temp.is(pg_temp.hears('client','Acme'),team,'everyone who works for Acme');
  update public.workspace_members set role='viewer' where user_id=pg_temp.id('teammate');
  perform pg_temp.is(pg_temp.hears('client','Acme'),replace(team,',teammate',''),'a viewer reads no complaint');
  perform pg_temp.ok((select not private.notification_delivery_allowed(max(id),pg_temp.id('teammate')) and private.notification_delivery_allowed(max(id),pg_temp.id('head')) from private.portal_notification_events where detail_code='complaint'),'nor by email');
  update public.workspace_members set role='member' where user_id=pg_temp.id('teammate'); delete from public.time_account_assignments where user_id=pg_temp.id('teammate') and account_id=pg_temp.id('acme');
  perform pg_temp.told('acme');
  -- An alert that fails loses no post, and the next collection sends it.
  alter table private.portal_notification_events add constraint broken check(detail_code is distinct from 'complaint');
  perform pg_temp.is(pg_temp.collect('acme page',pg_temp.bad('kept'))::text,'1','the post is saved');
  alter table private.portal_notification_events drop constraint broken;
  perform pg_temp.is(pg_temp.told('acme'),'','no alert yet');
  perform pg_temp.collect('acme page',pg_temp.post('something else'));
  perform pg_temp.is(pg_temp.told('acme'),'complaint:'||team,'now it is sent');
  -- Reviews and finished runs are no notices any more. A collection that stopped for good is one.
  delete from private.portal_notification_events;
  perform pg_temp.ask('head',format('public.review_signal(%L,%L,''reviewed'',''negative'')',a,(select id from public.signals where external_id='c1' and source_id=pg_temp.id('acme page'))));
  perform pg_temp.is((select count(*)::text from private.portal_notification_events where area in ('signal','collection')),'0','no notice for a review');
  perform pg_temp.collect('acme page','[]','credits_exhausted',0);
  perform pg_temp.is(pg_temp.hears('collection'),'admin,owner,super','no credits left at the provider');
  -- One post that is gone says nothing about its page. The page that is gone stops its schedule.
  select id into post from public.signals where external_id='c1' and source_id=pg_temp.id('acme page');
  foreach who in array array['post','page'] loop
    delete from private.portal_notification_events;
    update public.sources set scheduled_by=pg_temp.id('owner'),next_collection_at=now() where id=pg_temp.id('acme page');
    insert into public.sync_runs(workspace_id,project_id,source_id,requested_by,state,started_at,scheduled,parent_signal_id)
      values(a,pg_temp.id('acme work'),pg_temp.id('acme page'),pg_temp.id('owner'),'running',now(),true,case who when 'post' then post end) returning id into rid;
    perform pg_temp.ask('server',format('public.finish_collection_page(%L,''unavailable'',0,''[]'',null)',rid));
    perform pg_temp.is((select state from public.sync_runs where id=rid),'unavailable','the '||who||' is gone');
    perform pg_temp.is((select (scheduled_by is null)::text||'/' from public.sources where id=pg_temp.id('acme page'))||pg_temp.hears('collection'),
      case who when 'post' then 'false/' else 'true/admin,owner,super' end,'who is told when the '||who||' is gone'); end loop;
  perform pg_temp.is((select string_agg(label,', ' order by label) from private.portal_notification_topic_catalog() where area in ('client','collection','signal')),'Clients and complaints, Collecting stopped, Market summary','the same words as on the screens');
end $$;

-- 6. One summary a day.
do $$ declare a uuid:=pg_temp.id('a'); day date:=(now() at time zone 'Africa/Cairo')::date-1; x jsonb; begin
  delete from private.portal_notification_events;
  update public.signals set observed_at=now()-interval '3 days' where workspace_id=a;
  update public.signals set observed_at=day::timestamp at time zone 'Africa/Cairo'+interval '1 minute' where workspace_id=a and external_id in ('c1','r1','nice');
  update public.signals set sentiment='inquiry',segment='purchase intent' where external_id='nice';
  perform private.inbox_reminders(); perform private.inbox_reminders();
  perform pg_temp.is((select string_agg(p.name,',' order by p.name) from private.portal_notification_events e join private.portal_notification_recipients r on r.event_id=e.id join people p on p.id=r.user_id where e.detail_code='summary'),
    'admin,analyst,head,manager,md,other head,owner','once for everyone who can read a new post');
  x:=pg_temp.ask('head','public.portal_notification_feed(''history'',null,''all'',''signal'',null,null)')->'items';
  perform pg_temp.ok(jsonb_array_length(x)=1 and x->0 @> jsonb_build_object('action','summary','eventDay',day,'personal',true)
    and x#>'{0,summary}'='[{"client":"Acme","posts":2,"complaints":1,"questions":1,"buyers":1,"competitors":1}]','the head of Acme reads the numbers of Acme');
  perform pg_temp.is((select string_agg(c->>'client',',') from jsonb_array_elements(pg_temp.ask('owner','public.portal_notification_feed(''history'',null,''all'',''signal'',null,null)')#>'{items,0,summary}') c),'Acme,Beta','the owner reads both');
  -- A morning without the job: the next one sends the day before too, and never twice.
  update public.signals set observed_at=(day-1)::timestamp at time zone 'Africa/Cairo'+interval '1 minute' where workspace_id=a and external_id='b1';
  perform private.inbox_reminders(); perform private.inbox_reminders();
  perform pg_temp.is((select string_agg((i->>'eventDay')::date-day||'',',' order by i->>'eventDay') from jsonb_array_elements(pg_temp.ask('other head','public.portal_notification_feed(''history'',null,''all'',''signal'',null,null)')->'items') i),'-1,0','a day that was missed');
  update private.client_teams set client_id=pg_temp.id('inner') where client_id=pg_temp.id('acme');
  perform pg_temp.is(pg_temp.ask('head','public.portal_notification_feed(''history'',null,''all'',''signal'',null,null)')#>>'{items,0,summary}',null,'who left the client reads no numbers any more');
  update private.client_teams set client_id=pg_temp.id('acme') where client_id=pg_temp.id('inner');
end $$;

-- 7. The daily limit counts every credit and stops a search before the provider is called.
create function pg_temp.search(who text,ws text default 'a') returns text language sql as $$
  select coalesce(x->>'refused',x#>>'{}') from pg_temp.ask(who,format('public.begin_business_search(%L)',pg_temp.id(ws))) x $$;
create function pg_temp.ends(run text,result text default 'complete',charged int default 1) returns void language sql as $$ select pg_temp.ask('server',format('public.finish_business_search(%L,%L,%L)',run,result,charged)) $$;
create function pg_temp.used(provider text) returns text language sql as $$
  select concat_ws('/',u->>'charged_credits',u->>'quota_credits',u->>'reserved_credits',u->>'can_reserve') from pg_temp.ask('owner',format('(select jsonb_agg(d) from public.collection_daily_usage(%L) d)',pg_temp.id('a'))) x,jsonb_array_elements(x) u where u->>'provider'=$1 $$;
do $$ declare a uuid:=pg_temp.id('a'); who text; one text; two text; n int; begin
  delete from public.sync_runs where workspace_id=a; delete from private.portal_notification_events; update public.workspaces set credits_used_current_period=0 where id=a;
  insert into private.workspace_feature_overrides(workspace_id,user_id,settings) values(a,pg_temp.id('sales head'),'{"listening":true}');
  perform pg_temp.is(pg_temp.search('owner'),'55000','no provider key');
  insert into private.workspace_provider_credentials(workspace_id,provider,secret_id) select a,p,vault.create_secret('invented',p||a,'',null) from unnest(array['scrapecreators','creatorcrawl']) p;
  perform pg_temp.is(pg_temp.search('owner'),'55000','nor a daily limit');
  perform pg_temp.ask('owner',format('public.set_collection_credit_limit(%L,''scrapecreators'',0)',a)); perform pg_temp.is(pg_temp.search('owner'),'55000','nor a limit of nothing');
  perform pg_temp.is(pg_temp.ask('owner',format('public.set_collection_credit_limit(%L,''scrapecreators'',50)',a))->>'refused',null,'more than twenty a day');
  perform pg_temp.is(pg_temp.ask('owner',format('public.set_collection_credit_limit(%L,''scrapecreators'',1001)',a))->>'refused','23514','not without end');
  perform pg_temp.ask('owner',format('public.set_collection_credit_limit(%L,''scrapecreators'',2)',a));
  foreach who in array array['md','head','analyst','manager','teammate','rep','viewer','no client','outsider','signed out'] loop perform pg_temp.is(pg_temp.search(who),'42501',who||' starts no search'); end loop;
  -- Two people at once: both are still waiting for the provider when a third one asks.
  one:=pg_temp.search('owner'); two:=pg_temp.search('sales head');
  perform pg_temp.ok(length(one)=36 and length(two)=36,'two searches run');
  perform pg_temp.is(pg_temp.search('admin'),'P1001','the third is stopped before the provider is called');
  perform pg_temp.is(pg_temp.used('scrapecreators'),'0/0/2/false','two credits are held');
  perform pg_temp.ends(one,'complete',0); perform pg_temp.ends(two,'failed',null);
  perform pg_temp.is(pg_temp.used('scrapecreators'),'0/1/0/true','a free answer costs nothing, an unknown price counts as one');
  one:=pg_temp.search('admin'); perform pg_temp.ends(one); perform pg_temp.ends(one,'complete',9);
  perform pg_temp.is(pg_temp.used('scrapecreators'),'1/2/0/false','the limit is reached, and a second end changes nothing');
  perform pg_temp.is(pg_temp.search('owner'),'P1001','no search today');
  perform pg_temp.is(pg_temp.ask('owner',format('public.queue_web_collection(%L,%L,null,false)',a,pg_temp.id('acme page')))->>'refused','P1001','and no collection from the same provider');
  perform pg_temp.is((select credits_used_current_period::text from public.workspaces where id=a),'2','the month counts the same two');
  perform pg_temp.is(pg_temp.ask('head',format('public.finish_business_search(%L,''complete'',0)',one))->>'refused','42501','only the server ends a search');
  -- Free answers do not count, however many there are. Before, the day ended after twenty requests.
  delete from public.sync_runs where workspace_id=a;
  insert into public.sync_runs(workspace_id,requested_by,state,started_at,finished_at,credits) select a,pg_temp.id('owner'),'complete',now(),now(),0 from generate_series(1,25);
  perform pg_temp.is(pg_temp.used('scrapecreators'),'0/0/0/true','25 free answers');
  perform pg_temp.is(pg_temp.reads('owner',format('select distinct workspace_limit from public.collection_daily_usage(%L)',a)),'2','the limit of the workspace is the sum of its providers');
  one:=pg_temp.search('owner'); perform pg_temp.is(length(one)::text,'36','the 26th'); perform pg_temp.ends(one,'credits_exhausted',0);
  -- A deep search reads many pages in a minute. Collections keep their limit of twelve, and the sixty changes still end a search.
  delete from private.api_rate_buckets; perform set_config('request.jwt.claim.sub',pg_temp.id('owner')::text,true);
  for n in 1..60 loop perform public.finish_business_search(public.begin_business_search(a),'complete',0); end loop;
  begin perform public.begin_business_search(a); one:='a 61st search'; exception when sqlstate 'PT429' then one:='stopped'; end;
  perform pg_temp.is(one,'stopped','sixty searches in a minute');
  insert into public.sync_runs(workspace_id,project_id,source_id,requested_by,state,credits) select s.workspace_id,s.project_id,s.id,pg_temp.id('owner'),'complete',0 from public.sources s,generate_series(1,12) where s.id=pg_temp.id('acme page');
  begin insert into public.sync_runs(workspace_id,project_id,source_id,requested_by,state,credits) select s.workspace_id,s.project_id,s.id,pg_temp.id('owner'),'complete',0 from public.sources s where s.id=pg_temp.id('acme page');
    one:='a 13th run'; exception when sqlstate 'PT429' then one:='stopped'; end;
  perform pg_temp.is(one,'stopped','twelve collections in a minute'); perform set_config('request.jwt.claim.sub','',true);
  perform pg_temp.ok(not exists(select from private.portal_notification_events where area='collection'),'a search sends no notice');
  delete from public.sync_runs where workspace_id=a;
  insert into public.sync_runs(workspace_id,requested_by,state,started_at,finished_at,credits) select a,pg_temp.id('owner'),'complete',now(),now(),0 from generate_series(1,3);
  -- Who sees that a search was made.
  foreach who in array array['owner','admin','md','super'] loop perform pg_temp.is(pg_temp.reads(who,'select count(*) from public.sync_runs where source_id is null'),'3',who||' sees the searches'); end loop;
  foreach who in array array['head','sales head','manager','outsider'] loop perform pg_temp.is(pg_temp.reads(who,'select count(*) from public.sync_runs where source_id is null'),'0',who||' does not'); end loop;
  -- A page that brings nothing new costs too. Before, it was free in the portal.
  delete from public.sync_runs where workspace_id=a;
  perform pg_temp.is(pg_temp.collect('acme page',pg_temp.post('nice'))::text,'0','nothing new');
  perform pg_temp.is(pg_temp.used('scrapecreators'),'1/1/0/true','but one credit is used');
  -- A search that runs does not hold up a source. After three minutes without an end it counts as one and frees its place.
  one:=pg_temp.search('owner');
  perform pg_temp.ask('owner',format('public.set_collection_credit_limit(%L,''scrapecreators'',9)',a));
  two:=pg_temp.ask('owner',format('public.queue_web_collection(%L,%L,null,false)',a,pg_temp.id('acme page')))#>>'{}';
  perform pg_temp.is(pg_temp.reads('server',format('select run_id from public.claim_web_collection_page(%L,%L)',a,two)),two,'the source is collected while a search runs');
  update public.sync_runs set state='complete',finished_at=now(),credits=1 where id=two::uuid;
  -- The sales head may change neither the workspace nor a client. The month counts all the same.
  update public.sync_runs set started_at=now()-interval '4 minutes' where id=one::uuid;
  select credits_used_current_period into n from public.workspaces where id=a;
  perform pg_temp.ends(pg_temp.search('sales head'));
  perform pg_temp.ok(exists(select from public.sync_runs where source_id is null and requested_by=pg_temp.id('sales head')),'the new search is theirs');
  perform pg_temp.is((select state from public.sync_runs where id=one::uuid),'failed','a search without an answer');
  perform pg_temp.is(pg_temp.used('scrapecreators'),'3/4/0/true','counts as one credit today');
  perform pg_temp.is((select (credits_used_current_period-n)::text from public.workspaces where id=a),'2','and in the month, with the one that ended it');
  -- The same for a page of a client, ended by an Admin who may only read clients.
  insert into private.workspace_member_section_levels(workspace_id,user_id,levels) values(a,pg_temp.id('admin'),'{"accounts":"view"}');
  select credits_used_current_period into n from public.time_accounts where id=pg_temp.id('acme');
  insert into public.sync_runs(workspace_id,project_id,source_id,requested_by,state,started_at) select workspace_id,project_id,id,pg_temp.id('owner'),'running',now()-interval '4 minutes' from public.sources where id=pg_temp.id('acme page');
  two:=pg_temp.ask('admin',format('public.queue_web_collection(%L,%L,null,false)',a,pg_temp.id('acme page')))#>>'{}';
  perform pg_temp.is((select requested_by::text from public.sync_runs where id=two::uuid),pg_temp.id('admin')::text,'the page can be collected again');
  perform pg_temp.is((select (credits_used_current_period-n)::text from public.time_accounts where id=pg_temp.id('acme')),'1','the lost one counts for the client');
  delete from public.sync_runs where id=two::uuid; delete from private.workspace_member_section_levels where user_id=pg_temp.id('admin');
  -- The provider asks for a pause, and the month is used up.
  insert into private.collection_leases(workspace_id,provider,expires_at,retry_after_at) values(a,'scrapecreators',now(),now()+interval '1 minute')
    on conflict(workspace_id,provider) do update set retry_after_at=excluded.retry_after_at;
  perform pg_temp.is(pg_temp.search('owner'),'P1005','a pause'); update private.collection_leases set retry_after_at=null;
  select credits_used_current_period into n from public.workspaces where id=a;
  update public.workspaces set monthly_credit_quota=n where id=a; perform pg_temp.is(pg_temp.search('owner'),'P1004','the month');
  update public.workspaces set monthly_credit_quota=500 where id=a;
  perform pg_temp.is(length(pg_temp.search('super'))::text,'36','a Super Admin searches too');
  -- A client that is paused or ended collects nothing, and goes on afterwards.
  update public.sources set scheduled_by=pg_temp.id('owner'),next_collection_at=now()-interval '1 minute' where id=pg_temp.id('acme page');
  for who in select unnest(array['paused=true','archived_at=now()']) loop
    execute 'update public.time_accounts set '||who||' where id=$1' using pg_temp.id('acme');
    perform pg_temp.is(pg_temp.ask('owner',format('public.queue_web_collection(%L,%L,null,false)',a,pg_temp.id('acme page')))->>'refused','P1004','no collection with '||who);
    perform pg_temp.is(pg_temp.reads('server','select provider from public.hosted_collection_workspaces()'),'','nor by itself');
    update public.time_accounts set paused=false,archived_at=null where id=pg_temp.id('acme'); end loop;
  perform pg_temp.is(pg_temp.reads('server','select provider from public.hosted_collection_workspaces()'),'scrapecreators','active again');
end $$;

-- A schedule belongs to the workspace: it goes on when its person may no longer collect. Every try is undone.
do $$ declare a uuid:=pg_temp.id('a'); leaver uuid:=gen_random_uuid(); r text; page uuid:=pg_temp.id('acme page'); begin
  begin
  delete from public.sync_runs where workspace_id=a; perform pg_temp.ask('server',format('public.renew_collection_provider_lease(%L,''scrapecreators'')',a));
  insert into people(name,id) values('leaver',leaver);
  insert into auth.users(id,email,email_confirmed_at) values(leaver,'leaver@market.test',now()); update private.account_approvals set approved_at=now() where user_id=leaver;
  insert into public.workspace_members(workspace_id,user_id,role) values(a,leaver,'admin');
  update public.workspace_members set joined_at=now()-interval '9 years',role='admin',department_code=null where user_id=pg_temp.id('teammate') and workspace_id=a;
  foreach r in array array['demoted','only reads','not approved','removed','deleted'] loop
    begin
      update public.sources set scheduled_by=leaver,next_collection_at=now()-interval '1 minute',schedule_mode='interval',schedule_minutes=60 where id=page;
      insert into public.sync_runs(workspace_id,project_id,source_id,requested_by,scheduled,state,created_at) select a,project_id,id,leaver,true,'queued',now()-interval '2 hours' from public.sources where id=page;
      if r='demoted' then perform pg_temp.is(pg_temp.ask('owner',format('public.update_staff_access(%L,%L,''member'',null)',a,leaver))->>'refused',null,r);
      elsif r='only reads' then insert into private.workspace_member_section_levels(workspace_id,user_id,levels) values(a,leaver,'{"listening":"view"}');
      elsif r='not approved' then update private.account_approvals set approved_at=null where user_id=leaver;
      elsif r='removed' then perform pg_temp.is(pg_temp.ask('owner',format('public.remove_workspace_staff(%L,%L)',a,leaver))->>'refused',null,r);
      else perform pg_temp.is(pg_temp.ask('owner',format('public.delete_staff_account(%L,%L,''leaver@market.test'')',a,leaver))->>'refused',null,r); end if;
      perform pg_temp.is(pg_temp.reads('server','select provider from public.hosted_collection_workspaces()'),'scrapecreators','the scheduler still looks, '||r);
      perform pg_temp.is(pg_temp.ask('server',format('public.enqueue_due_collections(%L)',a))#>>'{}','1','a run, '||r);
      -- The Owner, although an Admin has been here for longer.
      perform pg_temp.is((select p.name from public.sources s join people p on p.id=s.scheduled_by where s.id=page),'owner','whose it is, '||r);
      perform pg_temp.is((select string_agg(state,',' order by created_at) from public.sync_runs where source_id=page),'failed,queued','the old run makes room, '||r);
      raise sqlstate 'PT499';
    exception when sqlstate 'PT499' then null; end;
  end loop;
  -- A one-time collection that already waits has no next date, so its source is not due. It goes on all the same, also when another run starts first.
  declare waiting uuid; due text:='select coalesce(target_id::text,''again'') from public.hosted_collection_workspaces()'; begin
  foreach r in array array['by itself','after another run'] loop
    begin
      update public.sources set scheduled_by=leaver,next_collection_at=null,schedule_mode='once',schedule_minutes=null where id=page;
      insert into public.sync_runs(workspace_id,project_id,source_id,requested_by,scheduled,state,created_at)
        select a,project_id,id,leaver,true,'queued',now()-interval '1 minute' from public.sources where id=page returning id into waiting;
      perform pg_temp.is(pg_temp.reads('server',due),waiting::text,'it waits, '||r);
      perform pg_temp.is(pg_temp.ask('owner',format('public.update_staff_access(%L,%L,''member'',null)',a,leaver))->>'refused',null,'demoted, '||r);
      if r='after another run' then
        perform pg_temp.is(pg_temp.reads('server',format('select run_id from public.claim_listening_page(%L,''scrapecreators'',%L)',a,gen_random_uuid())),'','another run takes its turn');
      end if;
      perform pg_temp.is(pg_temp.reads('server',due),'again','the scheduler still looks, one time, '||r);
      perform pg_temp.is(pg_temp.ask('server',format('public.enqueue_due_collections(%L)',a))#>>'{}','1','a run, one time, '||r);
      perform pg_temp.is((select p.name from public.sources s join people p on p.id=s.scheduled_by where s.id=page),'owner','whose it is, one time, '||r);
      perform pg_temp.is((select string_agg(state,',' order by created_at) from public.sync_runs where source_id=page),'failed,queued','one new run, '||r);
      perform pg_temp.is((select next_collection_at::text from public.sources where id=page),null,'and no second date, '||r);
      raise sqlstate 'PT499';
    exception when sqlstate 'PT499' then null; end;
  end loop; end;
  -- A waiting run for comments alone does not collect its page again.
  begin
    update public.sources set scheduled_by=leaver,next_collection_at=null,schedule_mode='once',schedule_minutes=null where id=page;
    insert into public.sync_runs(workspace_id,project_id,source_id,parent_signal_id,requested_by,scheduled,state,created_at)
      select a,s.project_id,s.id,(select p.id from public.signals p where p.source_id=s.id limit 1),leaver,true,'queued',now()-interval '1 minute' from public.sources s where s.id=page;
    perform pg_temp.is((select count(*)::text from public.sync_runs where source_id=page and parent_signal_id is not null),'1','a run for comments waits');
    perform pg_temp.is(pg_temp.ask('owner',format('public.update_staff_access(%L,%L,''member'',null)',a,leaver))->>'refused',null,'demoted, comments');
    perform pg_temp.is(pg_temp.reads('server',format('select run_id from public.claim_listening_page(%L,''scrapecreators'',%L)',a,gen_random_uuid())),'','another run takes its turn, comments');
    perform pg_temp.is((select p.name||coalesce(' '||s.next_collection_at::text,' never') from public.sources s join people p on p.id=s.scheduled_by where s.id=page),'owner never','no second collection');
    raise sqlstate 'PT499';
  exception when sqlstate 'PT499' then null; end;
  -- Nobody may collect: it stands still, and goes on as soon as somebody may. Only then a removal switches it off.
  begin
    update public.workspace_members set role='member' where workspace_id=a and user_id in (leaver,pg_temp.id('teammate'));
    update public.sources set scheduled_by=pg_temp.id('admin'),next_collection_at=now()-interval '1 minute' where id=page;
    update private.account_approvals set approved_at=null where user_id in (pg_temp.id('owner'),pg_temp.id('admin'));
    perform pg_temp.is(pg_temp.reads('server','select provider from public.hosted_collection_workspaces()'),'','nobody may');
    perform pg_temp.is(pg_temp.ask('server',format('public.enqueue_due_collections(%L)',a))#>>'{}','0','so nothing runs');
    update private.account_approvals set approved_at=now() where user_id=pg_temp.id('owner');
    perform pg_temp.is(pg_temp.reads('server','select provider from public.hosted_collection_workspaces()'),'scrapecreators','the Owner may again');
    update private.account_approvals set approved_at=null where user_id=pg_temp.id('owner');
    perform pg_temp.is(pg_temp.ask('super',format('public.remove_workspace_staff(%L,%L)',a,pg_temp.id('admin')))->>'refused',null,'the last one leaves');
    perform pg_temp.is((select coalesce(scheduled_by::text,'nobody')||coalesce(next_collection_at::text,' never') from public.sources where id=page),'nobody never','and it is off');
    raise sqlstate 'PT499';
  exception when sqlstate 'PT499' then null; end;
  raise sqlstate 'PT498';
  exception when sqlstate 'PT498' then null; end;
end $$;

-- A collection that has to wait for another one is taken by the scheduler: once, and in the name of the person who asked. Everything here is undone.
do $$ declare a uuid:=pg_temp.id('a'); page uuid:=pg_temp.id('acme page'); beta uuid:=pg_temp.id('beta page'); one text; two text; lost uuid; n int; r text; code text:=repeat('a',64);
  press text:='public.queue_web_collection(%L,%L,null,false)'; web text:='select run_id from public.claim_web_collection_page(%L,%L)';
  hosted text:='select run_id from public.claim_hosted_collection_page(%L,''scrapecreators'',%L)'; due text:='select target_id from public.hosted_collection_workspaces()';
  finish text:='public.finish_collection_page(%L,''complete'',%s,''[]'',null)'; begin
  begin
  delete from public.sync_runs where workspace_id=a; update public.sources set scheduled_by=null,next_collection_at=null where workspace_id=a;
  perform pg_temp.ask('server',format('public.renew_collection_provider_lease(%L,''scrapecreators'')',a));
  one:=pg_temp.ask('owner',format(press,a,page))#>>'{}';
  perform pg_temp.is(pg_temp.reads('server',format(web,a,one)),one,'the first one starts at once');
  two:=pg_temp.ask('admin',format(press,a,beta))#>>'{}';
  perform pg_temp.is(pg_temp.reads('server',format(web,a,two)),'','the second one waits');
  perform pg_temp.is(pg_temp.reads('server',due),two,'the scheduler knows it');
  perform pg_temp.is(pg_temp.reads('server',format(hosted,a,two)),'','but does not start it beside the first one');
  perform pg_temp.is(pg_temp.ask('server',format(finish,one,1))#>>'{}','0','the first one ends');
  select credits_used_current_period into n from public.workspaces where id=a;
  perform pg_temp.is(pg_temp.reads('server',format(hosted,a,two)),two,'now it is its turn');
  perform pg_temp.is(pg_temp.reads('server',format(web,a,two))||pg_temp.reads('server',format(hosted,a,two))||pg_temp.reads('server',due),'','nobody gets it a second time');
  perform pg_temp.is((select requested_by::text from public.sync_runs where id=two::uuid),pg_temp.id('admin')::text,'it keeps its person');
  perform pg_temp.ask('server',format(finish,two,2)); perform pg_temp.ask('server',format(finish,two,9));
  perform pg_temp.is((select (credits_used_current_period-n)::text from public.workspaces where id=a),'2','and costs its credits once');
  -- Whoever may no longer collect: nobody takes the run over, and the next run of the workspace closes it.
  one:=pg_temp.ask('admin',format(press,a,page))#>>'{}';
  insert into private.workspace_member_section_levels(workspace_id,user_id,levels) values(a,pg_temp.id('admin'),'{"listening":"view"}');
  perform pg_temp.is(pg_temp.reads('server',due)||pg_temp.reads('server',format(hosted,a,one)),'','a run of somebody who may only read');
  two:=pg_temp.ask('owner',format(press,a,beta))#>>'{}';
  perform pg_temp.is(pg_temp.reads('server',due),two,'it holds up nobody');
  perform pg_temp.is(pg_temp.reads('server',format(hosted,a,two)),two,'the next one starts');
  perform pg_temp.is((select state||' '||(requested_by=pg_temp.id('admin'))::text||' '||coalesce(credits::text,'free') from public.sync_runs where id=one::uuid),'failed true free','and the old one is closed');
  perform pg_temp.ask('server',format(finish,two,0));
  -- A run that may not start now stands still and does not stand in the way.
  one:=pg_temp.ask('owner',format(press,a,page))#>>'{}'; two:=pg_temp.ask('owner',format(press,a,beta))#>>'{}';
  update public.sync_runs set created_at=now()-interval '10 minutes' where id=one::uuid;
  update public.time_accounts set paused=true where id=pg_temp.id('acme');
  perform pg_temp.is(pg_temp.reads('server',due),two,'a paused client does not hold up another one');
  perform pg_temp.is(pg_temp.reads('server',format(hosted,a,null)),two,'nor without a target'); perform pg_temp.ask('server',format(finish,two,0));
  update public.time_accounts set paused=false where id=pg_temp.id('acme');
  perform pg_temp.is(pg_temp.reads('server',due),one,'its turn as soon as the client is active');
  foreach r in array array['update private.collection_credit_limits set daily_credits=1','delete from private.workspace_provider_credentials','update private.collection_leases set retry_after_at=now()+interval ''1 minute'''] loop
    begin
      execute r||' where workspace_id=$1 and provider=''scrapecreators''' using a;
      perform pg_temp.is(pg_temp.reads('server',due),'','nothing to do after: '||r);
      raise sqlstate 'PT499';
    exception when sqlstate 'PT499' then null; end;
  end loop;
  -- After an hour, or three minutes without an end, the scheduler closes them. A business search that still runs goes on.
  update public.sync_runs set created_at=now()-interval '2 hours' where id=one::uuid;
  insert into public.sync_runs(workspace_id,project_id,source_id,requested_by,state,started_at) select a,project_id,id,pg_temp.id('owner'),'running',now()-interval '4 minutes' from public.sources where id=beta returning id into lost;
  insert into public.sync_runs(workspace_id,requested_by,state,started_at) values(a,pg_temp.id('owner'),'running',now());
  insert into private.collection_dispatch(project_url,secret_id) values('https://invented.supabase.co',vault.create_secret(code,'dispatch','',null));
  update public.sources set scheduled_by=pg_temp.id('owner'),next_collection_at=now()-interval '1 minute',schedule_mode='interval',schedule_minutes=60 where id=page;
  perform pg_temp.is(pg_temp.ask('server',format('public.enqueue_due_collections(%L)',a))#>>'{}','0','the waiting run blocks its schedule');
  perform pg_temp.is(pg_temp.ask('server',format('public.authorize_collection_scheduler(%L)',code))#>>'{}','true','the scheduler checks in');
  perform pg_temp.is((select string_agg(state,',' order by state) from public.sync_runs where id in (one::uuid,lost) or workspace_id=a and source_id is null),'failed,failed,running','what is lost is closed');
  perform pg_temp.is(pg_temp.ask('server',format('public.enqueue_due_collections(%L)',a))#>>'{}','1','and the schedule goes on');
  raise sqlstate 'PT498';
  exception when sqlstate 'PT498' then null; end;
end $$;
-- The website and the scheduler ask through the same function. One connection cannot race itself, so this looks at the order in the text: the turn, the look for a running one, the start.
do $$ declare body text:=pg_get_functiondef('private.claim_budgeted_collection(uuid,text,boolean,boolean,uuid)'::regprocedure); begin
  perform pg_temp.ok(strpos(body,'pg_advisory_xact_lock(hashtextextended(wid::text,17))') between 1 and strpos(body,'state=''running'' and source_id is not null')
    and strpos(body,'state=''running'' and source_id is not null')<strpos(body,'set state=''running'''),'one run at a time');
end $$;
-- One connection cannot wait for itself. So this looks at the order in the text: a search takes its turn first and looks at the limit second.
do $$ declare body text:=pg_get_functiondef('private.begin_business_search(uuid)'::regprocedure); begin
  perform pg_temp.ok(strpos(body,'pg_advisory_xact_lock(hashtextextended(wid::text,17))') between 1 and strpos(body,'has_monthly_collection_budget') and strpos(body,'has_monthly_collection_budget')<strpos(body,'insert into public.sync_runs'),
    'the turn, the limit, the credit');
end $$;

-- 8. A found business becomes a lead once, in the agency's own workspace and without a client.
create function pg_temp.adds(who text,page text,name text default 'Corner Bakery',ws text default 'a') returns jsonb language sql as $$
  select pg_temp.ask(who,format('public.add_found_business(%L,%L,%L,''bakery'')',pg_temp.id(ws),page,name)) $$;
do $$ declare a uuid:=pg_temp.id('a'); x jsonb; lead uuid; who text; begin
  foreach who in array array['md','head','analyst','manager','teammate','rep','viewer','outsider','signed out'] loop perform pg_temp.is(pg_temp.adds(who,'100200300')->>'refused','42501',who||' adds no business'); end loop;
  x:=pg_temp.adds('sales head','100200300'); lead:=(x->>'lead')::uuid;
  perform pg_temp.ok(x->>'already'='false' and lead is not null,'the first time');
  perform pg_temp.ok((select l.client_id is null and l.interest='bakery' and l.source='Ad Library' and p.name='Corner Bakery' and p.phone='' and s.page='https://www.facebook.com/100200300'
    from public.crm_lead_records l join private.crm_people p on p.id=l.person_id join private.crm_lead_sources s on s.lead_id=l.id where l.id=lead),'a lead with its page and without a client');
  x:=pg_temp.adds('owner','100200300','Corner Bakery and Cafe');
  perform pg_temp.is(x::text,jsonb_build_object('already',true,'lead',lead)::text,'the second time, by someone else and with another name');
  perform pg_temp.is((select count(*)::text from public.crm_lead_records where workspace_id=a and source='Ad Library'),'1','one lead');
  perform pg_temp.is(pg_temp.ask('owner',format('public.known_businesses(%L,array[''100200300'',''999999999''])',a))::text,jsonb_build_object('100200300',lead)::text,'the page marks it');
  perform pg_temp.is(pg_temp.ask('head',format('public.known_businesses(%L,array[''100200300''])',a))->>'refused','42501','not for everyone');
  -- Someone who cannot open the lead hears only that there is one. So does everyone after it was deleted.
  insert into private.workspace_feature_overrides(workspace_id,user_id,settings) values(a,pg_temp.id('rep'),'{"listening":true}');
  perform pg_temp.is(pg_temp.adds('rep','100200300')::text,'{"lead": null, "already": true}','an agent who does not own it');
  update public.crm_lead_records set deleted_at=now(),deleted_by=pg_temp.id('owner') where id=lead;
  perform pg_temp.is(pg_temp.adds('owner','100200300')::text,'{"lead": null, "already": true}','a deleted lead');
  delete from public.crm_lead_records where id=lead;
  perform pg_temp.is(pg_temp.adds('owner','100200300')->>'already','false','deleted for good, it can be added again');
  foreach who in array array['12','abc','100200300; drop'] loop perform pg_temp.is(pg_temp.adds('owner',who)->>'refused','23514','no page number: '||who); end loop;
  perform pg_temp.is(pg_temp.adds('owner','100200301',' ')->>'refused','23514','no name');
  perform pg_temp.is(pg_temp.adds('outsider','100200300','Corner Bakery','b')->>'already','false','another workspace has its own leads');
  -- Assignment works as for any lead that a person adds.
  perform pg_temp.is(pg_temp.ask('owner',format('public.crm_intake(%L,%L)',a,jsonb_build_object('kind','routing','routing',private.crm_routing_config(a)||'{"fallback":"West","rules":[]}')))->>'refused',null,'assignment settings');
  x:=pg_temp.adds('owner','100200302','Second Shop');
  perform pg_temp.ok((select l.owner_id in (pg_temp.id('rep'),pg_temp.id('sales head')) and l.client_id is null from public.crm_lead_records l where l.id=(x->>'lead')::uuid),'the default team gets it');
  -- Where a manager selects the pipeline of a new lead, a found business goes into the first one.
  insert into private.crm_workflows(workspace_id,config) values(a,private.crm_rules(a)||'{"selection":"manual"}') on conflict(workspace_id) do update set config=excluded.config;
  x:=pg_temp.adds('owner','100200303','Third Shop');
  perform pg_temp.is((select l.pipeline from public.crm_lead_records l where l.id=(x->>'lead')::uuid),private.crm_rules(a)#>>'{pipelines,0,id}','added without a field for the pipeline');
  update private.crm_workflows set config=config||'{"selection":"automatic"}' where workspace_id=a;
  -- A search leaves only who asked, when, and what it cost.
  perform pg_temp.is((select string_agg(k,',' order by k) from (select distinct k from public.sync_runs r,jsonb_each_text(to_jsonb(r)) e(k,v) where r.workspace_id=a and r.source_id is null and v is not null) q),
    'approval_triggered,created_at,credits,finished_at,id,requested_by,resume_collection,rows_saved,scheduled,started_at,state,workspace_id','nothing of the results is stored');
end $$;

-- 9. Complaints in client health, on the client page and on Crisis watch.
do $$ declare a uuid:=pg_temp.id('a'); c uuid:=pg_temp.id('acme'); post uuid; who text; x jsonb; five text:='{"lateDays":3,"contractDays":30,"leadsDrop":50,"leadsMin":10,"quietDays":14}'; begin
  delete from public.signals where workspace_id=a; delete from private.signal_classifications;
  perform pg_temp.is(pg_temp.rules('acme'),'','all is well');
  perform pg_temp.collect('acme rival',pg_temp.bad('h0')); perform pg_temp.collect('acme page',pg_temp.bad('h1',jsonb_build_object('published_at',now()-interval '30 days')));
  perform pg_temp.collect('acme group',pg_temp.bad('h5'));
  perform pg_temp.is(pg_temp.rules('acme'),'','a competitor, a post from last month, and a stranger in a group');
  perform pg_temp.collect('acme page',pg_temp.bad('h2')); select id into post from public.signals where external_id='h2';
  perform pg_temp.is(pg_temp.rules('acme'),'complaint','a new complaint: watch');
  update public.signals set alerted_at=now()-interval '2 days' where id=post; perform pg_temp.is(pg_temp.rules('acme'),'complaint','two days');
  update public.signals set alerted_at=now()-interval '2 days 1 minute' where id=post; perform pg_temp.is(pg_temp.rules('acme'),'waiting','longer: at risk');
  perform pg_temp.is(pg_temp.ask('owner',format('public.save_client_limits(%L,%L)',a,five::jsonb||'{"complaintDays":5}'))->>'refused',null,'the workspace changes the limit');
  perform pg_temp.is(pg_temp.rules('acme'),'complaint','five days now');
  perform pg_temp.is(pg_temp.ask('owner',format('public.save_client_limits(%L,%L)',a,five::jsonb||'{"complaintDays":91}'))->>'refused','23514','not 91');
  perform pg_temp.is(pg_temp.ask('owner',format('public.save_client_limits(%L,%L)',a,five))->>'refused',null,'the old website sends five limits');
  perform pg_temp.is(pg_temp.ask('owner',format('public.client_list(%L)',a))#>>'{limits,complaintDays}','2','the sixth goes back to its starting value');
  perform pg_temp.collect('acme page',pg_temp.bad('h3','{"topic":"safety","alert_type":"possible emergency"}'));
  perform pg_temp.is(pg_temp.rules('acme'),'emergency,waiting','a possible emergency comes first');
  perform pg_temp.ask('head',format('public.review_signal(%L,%L,''reviewed'',''negative'')',a,(select id from public.signals where external_id='h3')));
  perform pg_temp.is(pg_temp.rules('acme'),'waiting','somebody looked at it');
  -- The numbers on the client page, as each person may see them.
  perform pg_temp.collect('acme page',pg_temp.post('h4','{"sentiment":"inquiry","segment":"purchase intent"}'));
  foreach who in array array['owner','md','super','head','manager'] loop
    perform pg_temp.is((pg_temp.ask(who,format('public.client_page(%L,%L)',a,c))->'feedback')::text,'{"posts": 5, "buyers": 1, "waiting": 1, "questions": 1}','feedback for '||who); end loop;
  x:=pg_temp.ask('teammate',format('public.client_page(%L,%L)',a,c));
  perform pg_temp.ok(x->'feedback'='null' and x#>>'{health,0,rule}'='waiting' and x::text !~ 'h2','someone without Market Intelligence sees that a complaint waits, and nothing else');
  -- A person says it is no complaint.
  perform pg_temp.ask('manager',format('public.review_signal(%L,%L,''pending'',''positive'')',a,post));
  perform pg_temp.is(pg_temp.rules('acme')||(select coalesce(alert_type,'') from public.signals where id=post),'','so it is none');
  perform pg_temp.ask('manager',format('public.review_signal(%L,%L,''pending'',''negative'')',a,post));
  perform pg_temp.is(pg_temp.rules('acme'),'waiting','a wrong click is put right, with the day it was announced');
  -- AI took a complaint for a question. A person says so, and the team hears with the next collection.
  select id into post from public.signals where external_id='h4'; delete from private.portal_notification_events;
  perform pg_temp.ask('manager',format('public.review_signal(%L,%L,''pending'',''negative'')',a,post)); perform pg_temp.is(pg_temp.told('acme'),'','not at the click');
  perform pg_temp.collect('acme page',pg_temp.post('h6','{"sentiment":"inquiry","topic":"safety","alert_type":"possible emergency"}'));
  perform pg_temp.is(pg_temp.told('acme'),'complaint:analyst,head,manager,teammate emergency:analyst,head,manager,teammate','with the next collection');
  -- A new status leaves the kind of alert alone, also when AI read the emergency as a question.
  select id into post from public.signals where external_id='h6'; perform pg_temp.ask('manager',format('public.review_signal(%L,%L,''important'',''inquiry'')',a,post));
  perform pg_temp.is((select review_status||'/'||alert_type from public.signals where id=post),'important/possible emergency','still an emergency');
  -- Crisis watch: closing the alert of one client leaves the other.
  delete from public.signals where workspace_id=a; delete from private.signal_classifications;
  perform pg_temp.collect('acme page',pg_temp.bad('w1')); perform pg_temp.collect('beta page',pg_temp.bad('w2')); perform pg_temp.collect('acme rival',pg_temp.bad('w3'));
  perform pg_temp.collect('far page',pg_temp.bad('w4'),by=>'outsider');
  foreach who in array array['owner','super'] loop perform pg_temp.is(pg_temp.reads(who,format('select coalesce(client_name,''nobody'')||records from public.listening_flags(%L)',a)),'Acme1,Beta1','a line for each client, for '||who); end loop;
  perform pg_temp.is(pg_temp.reads('other head',format('select coalesce(client_name,''nobody'')||records from public.listening_flags(%L)',a)),'Beta1','only their own');
  update public.signals set observed_at=now()-interval '1 hour' where external_id='w2';
  perform pg_temp.ask('owner',format('public.dismiss_crisis_alert(%L,%L)',a,(select id from public.signals where external_id='w1')));
  perform pg_temp.is(pg_temp.reads('owner',format('select coalesce(client_name,''nobody'')||records from public.listening_flags(%L)',a)),'Beta1','the alert of Beta stays');
  perform pg_temp.is(pg_temp.rules('acme')||pg_temp.rules('beta'),'complaint','in health too');
  -- An alert that was closed before the next collection is not announced any more.
  perform pg_temp.told('acme'); perform pg_temp.collect('acme page',pg_temp.post('w5')); select id into post from public.signals where external_id='w5';
  perform pg_temp.ask('manager',format('public.review_signal(%L,%L,''pending'',''negative'')',a,post));
  perform pg_temp.is(pg_temp.ask('owner',format('public.dismiss_crisis_alert(%L,%L)',a,post))->>'refused',null,'closed before it was announced');
  perform pg_temp.collect('acme page',pg_temp.post('w6')); perform pg_temp.is(pg_temp.told('acme'),'','so nobody hears of it');
  -- The market description belongs to the details of a client.
  perform pg_temp.is(pg_temp.ask('manager',format('public.save_client(%L,%L,%L,''{"market":" Flats and villas "}'')',a,c,(select version from public.time_accounts where id=c)))->>'refused',null,'the account manager writes it');
  perform pg_temp.is(pg_temp.ask('head',format('public.client_page(%L,%L)',a,c))->>'market','Flats and villas','the team reads it');
  perform pg_temp.is(pg_temp.ask('teammate',format('public.client_page(%L,%L)',a,c))->>'market',null,'but nobody without Market Intelligence');
  insert into private.workspace_feature_overrides(workspace_id,user_id,settings) values(a,pg_temp.id('manager'),'{"listening":false}');
  foreach who in array array['market','notes'] loop
    perform pg_temp.is(pg_temp.ask('manager',format('public.save_client(%L,%L,%L,%L)',a,c,(select version from public.time_accounts where id=c),jsonb_build_object(who,'New')))->>'refused',
      case who when 'market' then '42501' end,'an account manager without the section saves '||who); end loop;
  delete from private.workspace_feature_overrides where user_id=pg_temp.id('manager');
  perform pg_temp.is(pg_temp.ask('owner',format('public.save_client(%L,%L,%L,%L)',a,c,(select version from public.time_accounts where id=c),jsonb_build_object('market',repeat('x',1001))))->>'refused','23514','at most 1,000 letters');
  perform pg_temp.is(pg_temp.ask('teammate','(select count(market) from public.time_accounts)')->>'refused','42501','not from the table itself');
end $$;

-- 10. No writer name is stored anywhere.
do $$ declare a uuid:=pg_temp.id('a'); lease uuid:=gen_random_uuid(); g text:='https://www.facebook.com/groups/555000/'; begin
  perform pg_temp.collect('acme group',pg_temp.post('900','{"url":"https://www.facebook.com/invented.person/posts/900"}')||pg_temp.post('901','{"url":"https://www.facebook.com/permalink.php?story_fbid=901&id=100001234567890"}')
    ||pg_temp.post('902',jsonb_build_object('url',g||'posts/902/'))||pg_temp.post('903',jsonb_build_object('url',g||'user/100001234567890'))||pg_temp.post('n904','{"url":"https://www.facebook.com/invented.person"}'));
  perform pg_temp.is((select string_agg(coalesce(url,'none'),' ' order by external_id) from public.signals where external_id ~ '^n?90[0-9]$'),concat_ws(' ',g||'posts/900',g||'posts/901',g||'posts/902/',g||'posts/903','none'),'the link of a post in a group');
  perform pg_temp.collect('acme page',pg_temp.post('950')); perform pg_temp.collect('acme page',pg_temp.post('951','{"url":"https://www.facebook.com/invented.person?comment_id=951"}'),parent=>(select id from public.signals where external_id='950'));
  perform pg_temp.is((select url from public.signals where external_id='951'),(select url from public.signals where external_id='950'),'the link of a comment is the link of its post');
  insert into public.meta_portfolios(workspace_id,page_id,page_name,origin,claim,status) values(a,'1','Our page','graph',lease,'refreshing');
  perform pg_temp.is(pg_temp.ask('server',format('public.finish_meta_portfolio_refresh(%L,%L,''current'',1,1,1,%L,''[]'')',a,lease,'[{"id":"1","platform":"Facebook","text":"Nice","author":"Invented Person","at":"2026-12-01T00:00:00Z","url":null}]'))->>'refused',null,'a refresh of our own page');
  perform pg_temp.is((select facebook_comments::text from public.meta_portfolios where workspace_id=a),'[{"at": "2026-12-01T00:00:00Z", "id": "1", "url": null, "text": "Nice", "author": null, "platform": "Facebook"}]','the comment without its writer');
  perform pg_temp.ok(not exists(select from information_schema.columns where table_schema in ('public','private') and table_name in ('signals','sources','sync_runs','signal_classifications') and column_name ~ '(author|writer|handle|username|avatar|profile)'),
    'no column for one');
end $$;

-- 11. The functions that only the database or the server uses, and the end of a workspace.
do $$ declare fn text; begin
  foreach fn in array array['private.sources_for(null,null)','private.reports_for(null,null)','private.complaint_people(null,null)','private.market_summary(null,null,null)','private.alert_complaints(null)',
    'private.found_lead(null,null)','private.finds_businesses(null)','public.finish_business_search(null,null,null)','public.worker_market(null)'] loop
    perform pg_temp.is(pg_temp.ask('owner',fn)->>'refused','42501','the browser cannot call '||fn); end loop;
  foreach fn in array array['public.begin_business_search(null)','public.known_businesses(null,null)','public.add_found_business(null,null,null,null)','public.task_links(null,null)','private.my_sources()','private.my_reports()'] loop
    perform pg_temp.is(pg_temp.ask('signed out',fn)->>'refused','42501','signed out cannot call '||fn); end loop;
  perform set_config('request.jwt.claim.sub',pg_temp.id('owner')::text,true);
  perform public.delete_workspace(pg_temp.id('a'),'One');
  perform pg_temp.ok(not exists(select from public.sources where workspace_id=pg_temp.id('a')) and not exists(select from private.signal_classifications where workspace_id=pg_temp.id('a')),'nothing is left');
  perform pg_temp.is(pg_temp.reads('outsider','select name from public.sources'),'far page','the other workspace is as it was');
end $$;
rollback;
