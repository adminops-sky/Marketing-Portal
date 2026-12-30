begin;
-- A new inquiry: who it belongs to, who hears about it, and what happens when nobody calls.
create temp table people(name text primary key,id uuid,role text,teams text[] default '{}');
create temp table known(name text primary key,id uuid);
insert into people(name,role,teams) values('boss',null,'{}'),('manager','sales_manager','{East}'),('leader','team_leader','{East}'),
  ('ann','sales_agent','{East}'),('bob','sales_agent','{East}'),('wes','sales_agent','{West}'),('west leader','team_leader','{West}'),
  ('marketing','marketing','{}'),('outsider',null,'{}');
-- Turns go by id, so the ids follow the names here.
update people set id=('10000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid from (select name k,row_number() over(order by name) n from people) x where k=name;
insert into known(name,id) values('a',gen_random_uuid()),('b',gen_random_uuid());
grant select on people,known to authenticated,anon,service_role;

create function pg_temp.id(n text) returns uuid language sql as $$ select id from people where name=n union all select id from known where name=n $$;
create function pg_temp.ok(fact boolean,label text) returns void language plpgsql as $$ begin if fact is not true then raise exception 'Not true: %',label; end if; end $$;
create function pg_temp.is(got text,want text,label text) returns void language plpgsql as $$ begin
  if got is distinct from want then raise exception '%: got %, expected %',label,coalesce(got,'nothing'),coalesce(want,'nothing'); end if; end $$;
create function pg_temp.act_as(who text) returns void language sql as $$ select set_config('request.jwt.claim.sub',coalesce(pg_temp.id(who)::text,''),true) $$;
-- One request of the browser: the answer, or the error code.
create function pg_temp.ask(who text,call text) returns jsonb language plpgsql as $$
declare answer jsonb;
begin
  perform pg_temp.act_as(who);
  perform set_config('role',case who when 'signed out' then 'anon' else 'authenticated' end,true);
  begin execute 'select to_jsonb(('||call||'))' into answer;
  exception when others then answer:=jsonb_build_object('refused',sqlstate); end;
  perform set_config('role','none',true);
  return coalesce(answer,'null');
end $$;
create function pg_temp.crm(who text,cmd jsonb) returns jsonb language sql as $$
  select pg_temp.ask(who,format('public.crm_command(%L,%L,%L)',pg_temp.id('a'),gen_random_uuid(),cmd)) $$;
create function pg_temp.did(who text,cmd jsonb) returns void language sql as $$ select pg_temp.is(pg_temp.crm(who,cmd)->>'refused',null,who||' '||(cmd->>'kind')) $$;
create function pg_temp.intake(who text,cmd jsonb,ws text default 'a') returns jsonb language sql as $$
  select pg_temp.ask(who,format('public.crm_intake(%L,%L)',pg_temp.id(ws),cmd)) $$;
-- A form of the website. The answer is the status the website gets.
create function pg_temp.send(ref text,phone text,interest text,extra jsonb default '{}') returns text language plpgsql as $$
declare answer jsonb;
begin
  perform pg_temp.act_as('nobody');
  answer:=private.crm_ingest_row(pg_temp.id('a'),'Website','Main',false,
    jsonb_strip_nulls(jsonb_build_object('ref',ref,'name','Contact '||right(phone,2),'phone',phone,'interest',interest))||extra);
  if answer->>'id' is not null then
    insert into known values(ref,(answer->>'id')::uuid) on conflict(name) do update set id=excluded.id; end if;
  return answer->>'status';
end $$;
create function pg_temp.waiting(who text) returns jsonb language sql as $$ select pg_temp.intake(who,'{"kind":"data","page":"crmNeedsReview"}')->'disputes' $$;
-- The lead notices in a person's inbox, newest first.
create function pg_temp.inbox(who text) returns text language sql as $$
  select coalesce(string_agg(x->>'action',',' order by n),'') from jsonb_array_elements(
    pg_temp.ask(who,'public.portal_notification_feed(''history'',null,''all'',''crm'',null,null)')->'items') with ordinality i(x,n) $$;
create function pg_temp.give(lead text,who text) returns void language sql as $$
  update public.crm_lead_records set owner_id=pg_temp.id(who),team_id=private.team_id(workspace_id,(select teams[1] from people where name=who)),pending=false,assigned_at=now()
    where id=pg_temp.id(lead) $$;
create function pg_temp.owner(lead text) returns text language sql as $$ select p.name from public.crm_lead_records l join people p on p.id=l.owner_id where l.id=pg_temp.id(lead) $$;
create function pg_temp.sources(lead text) returns bigint language sql as $$ select count(*) from private.crm_lead_sources where lead_id=pg_temp.id(lead) $$;
create function pg_temp.save_rules(change jsonb) returns text language sql as $$
  select coalesce(pg_temp.intake('boss',jsonb_build_object('kind','routing','routing',private.crm_routing_config(pg_temp.id('a'))||change))->>'refused','saved') $$;
-- The person got the lead this long ago, and nobody tried to call since.
create function pg_temp.since(lead text,wait interval) returns void language sql as $$
  update public.crm_lead_records set assigned_at=clock_timestamp()-wait where id=pg_temp.id(lead);
  update private.crm_lead_owners set started_at=clock_timestamp()-wait where lead_id=pg_temp.id(lead) and ended_at is null $$;
create function pg_temp.job() returns void language sql as $$ select set_config('request.jwt.claim.sub','',true); select public.process_crm_deadlines() $$;

do $$
declare a uuid:=pg_temp.id('a'); b uuid:=pg_temp.id('b');
begin
  insert into auth.users(id,email,email_confirmed_at) select id,id||'@new-leads.test',now() from people;
  update private.account_approvals set approved_at=now() where approved_at is null;
  insert into public.organizations(id,name) values(a,'New leads');
  insert into public.workspaces(id,organization_id,name) values(a,a,'One'),(b,a,'Two');
  insert into public.workspace_members(workspace_id,user_id,role,display_name)
    select case name when 'outsider' then b else a end,id,case when name in ('boss','outsider') then 'admin' else 'member' end,name from people;
  insert into tests.crm_access(workspace_id,user_id,role_code,teams) select a,id,role,teams from people where role is not null;
  perform pg_temp.is(pg_temp.save_rules('{"zone":"UTC","days":[1,2,3,4,5,6,7],"opens":"00:00","closes":"23:59","fallback":"East","missedAttempt":"automatic"}'),'saved','routing');
end $$;

-- 1. The same form twice.
do $$ begin
  perform pg_temp.is(pg_temp.send('first','+201000000001','Test drive'),'inserted','a new inquiry');
  perform pg_temp.is(pg_temp.send('first','+201000000001','Test drive'),'skipped','the same form sent again');
  perform pg_temp.is(pg_temp.sources('first')::text,'1','one inquiry, one source row');
  perform pg_temp.give('first','ann');
  perform pg_temp.is(pg_temp.send('again','+201000000001','test drive','{"campaign":"Spring","name":"Another name"}'),'updated','same phone and interest');
  perform pg_temp.ok(pg_temp.id('again')=pg_temp.id('first'),'it joined the open lead');
  perform pg_temp.is(pg_temp.sources('first')::text,'2','each inquiry is a source row');
  perform pg_temp.is((select campaign from private.crm_lead_sources where lead_id=pg_temp.id('first') and campaign is not null),'Spring','with its own campaign');
  perform pg_temp.is(split_part(pg_temp.inbox('ann'),',',1),'repeat','the owner hears about it');
  perform pg_temp.is(pg_temp.inbox('bob'),'','a colleague does not');
  perform pg_temp.is((select event->>'name' from private.crm_activity where lead_id=pg_temp.id('first') and kind='linked inquiry'),'Another name','the history keeps the other name');
  perform pg_temp.is((select p.name from private.crm_people p join public.crm_lead_records l on l.person_id=p.id where l.id=pg_temp.id('first')),'Contact 01','the contact keeps its name');
  perform pg_temp.send('third time','+201000000001','Test drive');
  perform pg_temp.is(pg_temp.inbox('ann'),'repeat,assigned','an unread alert is not repeated');
  perform pg_temp.is(pg_temp.waiting('boss')::text,'[]','nothing waits for a manager');
end $$;

-- 2. The same phone with another interest, and after the first lead closed.
do $$ declare one uuid; two uuid; begin
  perform pg_temp.is(pg_temp.send('other interest','+201000000001','Service'),'inserted','another interest');
  select person_id into one from public.crm_lead_records where id=pg_temp.id('first');
  select person_id into two from public.crm_lead_records where id=pg_temp.id('other interest');
  perform pg_temp.ok(one=two and pg_temp.id('first')<>pg_temp.id('other interest'),'a new lead for the same contact');
  update public.crm_lead_records set closed='lost' where id=pg_temp.id('first');
  perform pg_temp.is(pg_temp.send('after lost','+201000000001','Test drive'),'inserted','the old lead is closed');
  update public.crm_lead_records set historical=true where id=pg_temp.id('after lost');
  perform pg_temp.is(pg_temp.send('after import','+201000000001','Test drive'),'inserted','an imported lead that nobody follows does not swallow it');
  insert into private.crm_phones(workspace_id,person_id,phone,main) values(pg_temp.id('a'),one,'+201000000099',false);
  perform pg_temp.is(pg_temp.send('second number','+201000000099','Test drive'),'updated','any number of the contact counts');
  perform pg_temp.ok(pg_temp.id('second number')=pg_temp.id('after import'),'and joins the open lead');
end $$;

-- 3. What a manager has to decide.
do $$ declare why text; item jsonb; begin
  perform pg_temp.send('open','+201000000002','Test drive'); perform pg_temp.give('open','ann');
  perform pg_temp.is(pg_temp.send('no interest','+201000000002',null),'disputed','no interest given');
  perform pg_temp.is(pg_temp.waiting('boss')#>>'{0,reason}','The interest is missing, so it may be the same request','says why');
  perform pg_temp.is(pg_temp.waiting('manager')#>>'{0,id}',pg_temp.waiting('boss')#>>'{0,id}','the manager of the team sees it');
  perform pg_temp.is(split_part(pg_temp.inbox('manager'),',',1),'duplicate','and is told');
  perform pg_temp.ok(strpos(pg_temp.waiting('manager')::text,'201000000002')=0,'the number stays hidden');
  perform pg_temp.ok(pg_temp.waiting('manager')#>>'{0,input,hidden}' ~ '02$','but its last digits show');
  perform pg_temp.is(pg_temp.waiting('west leader')::text,'[]','another team does not see it');
  perform pg_temp.is(pg_temp.inbox('west leader'),'','and is not told');
  foreach why in array array['ann','marketing','outsider','signed out'] loop
    perform pg_temp.is(pg_temp.intake(why,'{"kind":"data","page":"crmNeedsReview"}')->>'refused','42501','refused for '||why); end loop;
  item:=pg_temp.waiting('manager')->0;
  foreach why in array array['ann','west leader','marketing','outsider','signed out'] loop
    perform pg_temp.is(pg_temp.intake(why,jsonb_build_object('kind','match','id',item->>'id','decision','link','lead',pg_temp.id('open')))->>'refused','42501',why||' cannot decide');
    perform pg_temp.is(pg_temp.ask(why,format('public.crm_phone(%L,''review'',%L)',pg_temp.id('a'),item->>'id'))->>'refused','42501',why||' cannot open the number'); end loop;
  perform pg_temp.is(pg_temp.ask('manager',format('public.crm_phone(%L,''review'',%L)',pg_temp.id('a'),item->>'id'))#>>'{}','+201000000002','the manager can open the number');
  perform pg_temp.is(pg_temp.intake('outsider',jsonb_build_object('kind','match','id',item->>'id','decision','separate'),'b')->>'refused','PT409','not from another workspace');
  perform pg_temp.is(pg_temp.intake('manager',jsonb_build_object('kind','match','id',item->>'id','decision','link','lead',pg_temp.id('open')))->>'status','updated','the manager links it');
  perform pg_temp.is(pg_temp.sources('open')::text,'2','a linked inquiry is a source row too');
  perform pg_temp.is(split_part(pg_temp.inbox('ann'),',',1),'repeat','the owner hears about a manager''s decision');
  perform pg_temp.is(pg_temp.inbox('manager'),'','a decided match leaves the inbox');
end $$;
do $$ declare item jsonb; begin
  -- An old open lead: a manager decides, and may still link it.
  update public.crm_lead_records set received_at=now()-interval '100 days' where id=pg_temp.id('open');
  perform pg_temp.is(pg_temp.send('late','+201000000002','Test drive'),'disputed','the open lead is old');
  item:=pg_temp.waiting('manager')->0;
  perform pg_temp.is(item->>'reason','The open lead is older than 90 days','says why');
  perform pg_temp.is(pg_temp.intake('manager',jsonb_build_object('kind','match','id',item->>'id','decision','link','lead',pg_temp.id('open')))->>'status','updated','a manager can link an old one');
  -- Two open leads fit.
  perform pg_temp.send('fit one','+201000000003','Test drive'); perform pg_temp.give('fit one','ann');
  perform pg_temp.send('fit two','+201000000003','Service'); perform pg_temp.give('fit two','wes');
  update public.crm_lead_records set interest='Test drive' where id=pg_temp.id('fit two');
  perform pg_temp.is(pg_temp.send('either','+201000000003','Test drive'),'disputed','two leads fit');
  perform pg_temp.is(pg_temp.waiting('boss')#>>'{0,reason}','More than one open lead fits','says why');
  perform pg_temp.is(pg_temp.waiting('manager')::text,'[]','a manager who cannot see both leads does not decide');
  -- One number, two contacts.
  perform pg_temp.is(pg_temp.intake('boss',jsonb_build_object('kind','match','id',pg_temp.waiting('boss')#>>'{0,id}','decision','separate'))->>'status','inserted','kept apart');
  perform pg_temp.is(pg_temp.send('whose','+201000000003','Insurance'),'disputed','the number belongs to two contacts');
  perform pg_temp.is(pg_temp.waiting('boss')#>>'{0,reason}','More than one contact has this number','says why');
  perform pg_temp.intake('boss',jsonb_build_object('kind','match','id',pg_temp.waiting('boss')#>>'{0,id}','decision','new','lead',pg_temp.id('fit one')));
  -- Asked not to be contacted, then wrote again.
  perform pg_temp.send('quiet','+201000000004','Test drive'); perform pg_temp.give('quiet','ann');
  update private.crm_people set opt_out=true where phone='+201000000004';
  perform pg_temp.is(pg_temp.send('quiet again','+201000000004','Test drive'),'disputed','opted out');
  perform pg_temp.is(pg_temp.waiting('manager')#>>'{0,reason}','This contact asked not to be contacted','says why');
  perform pg_temp.intake('manager',jsonb_build_object('kind','match','id',pg_temp.waiting('manager')#>>'{0,id}','decision','link','lead',pg_temp.id('quiet')));
  -- Without a reference of the sender nobody can tell a repeat from a retry.
  perform pg_temp.is(pg_temp.send(null,'+201000000005','Test drive'),'disputed','no reference');
  perform pg_temp.is(pg_temp.waiting('boss')#>>'{0,reason}','Missing source reference','says why');
  perform pg_temp.is(pg_temp.waiting('manager')::text,'[]','it belongs to no team, so an administrator decides');
end $$;

-- 4. The workspace can choose another rule.
do $$ begin
  perform pg_temp.intake('boss','{"kind":"policy","mode":"active","days":90,"names":false}');
  perform pg_temp.send('any','+201000000006','Test drive');
  perform pg_temp.is(pg_temp.send('any two','+201000000006','Service'),'updated','any open lead');
  perform pg_temp.is((select event->>'interest' from private.crm_activity where lead_id=pg_temp.id('any') and kind='linked inquiry'),'Service','the history keeps the other interest');
  perform pg_temp.intake('boss','{"kind":"policy","mode":"separate","days":90,"names":true}');
  perform pg_temp.is(pg_temp.send('apart','+201000000006','Test drive'),'inserted','always a new lead');
  perform pg_temp.is(pg_temp.send('same name','+201000000007','Test drive','{"name":"Contact 06"}'),'disputed','same name, another number');
  perform pg_temp.intake('boss','{"kind":"policy","mode":"interest","days":90,"names":false}');
end $$;

-- 5. A person types the same contact in.
do $$ declare r jsonb; n bigint; begin
  perform pg_temp.send('typed','+201000000008','Test drive'); perform pg_temp.give('typed','ann');
  select count(*) into n from public.crm_lead_records;
  r:=pg_temp.crm('wes','{"kind":"create","name":"X","phone":"+20 1000 000 008","interest":"Test drive"}');
  perform pg_temp.is(r::text,'{"joined": true}','it joins, without saying whose lead it is');
  perform pg_temp.is(split_part(pg_temp.inbox('ann'),',',1),'repeat','the owner hears about it');
  r:=pg_temp.crm('ann','{"kind":"create","name":"X","phone":"+201000000008","interest":"Test drive"}');
  perform pg_temp.is(r->>'id',pg_temp.id('typed')::text,'the owner is taken to the lead');
  perform pg_temp.ok((select count(*) from public.crm_lead_records)=n,'no new leads');
  perform pg_temp.is(pg_temp.crm('wes','{"kind":"create","name":"X","phone":"+201000000008","interest":"Service"}')::text,'{"submitted": true}','a contact of someone else waits for a manager');
  perform pg_temp.is(pg_temp.waiting('manager')#>>'{-1,reason}','The contact belongs to someone else','says why');
  perform pg_temp.crm('ann','{"kind":"create","name":"X","phone":"+201000000008","interest":"Service"}');
  perform pg_temp.is((select string_agg(l.interest,',' order by l.interest) from public.crm_lead_records l join private.crm_people p on p.id=l.person_id where p.phone='+201000000008'),
    'Service,Test drive','your own contact gets a second lead');
end $$;

-- 5b. What comes with a repeat inquiry is kept: in the history of the lead it joins, and for whoever decides.
create function pg_temp.types(who text,phone text,interest text,answers jsonb) returns jsonb language sql as $$
  select pg_temp.crm(who,jsonb_build_object('kind','create','name','Typed '||right(phone,2),'phone',phone,'interest',interest,'values',answers)) $$;
create function pg_temp.asks(who text) returns jsonb language sql as $$
  select x from jsonb_array_elements(pg_temp.waiting(who)) x where x#>>'{input,name}'='Typed 51' $$;
create function pg_temp.decides(who text,how text) returns uuid language plpgsql as $$
declare r jsonb:=pg_temp.intake(who,jsonb_build_object('kind','match','id',pg_temp.asks(who)->>'id','decision',how,'lead',pg_temp.id('answered')));
begin
  perform pg_temp.is(r->>'status','inserted',who||' decides '||how);
  return (r->>'id')::uuid;
end $$;
create function pg_temp.answers(lead uuid) returns jsonb language sql as $$
  select l.fields||p.answers from public.crm_lead_records l join private.crm_people p on p.id=l.person_id where l.id=lead $$;
create function pg_temp.kept(lead uuid,what text,answers jsonb) returns boolean language sql as $$
  select exists(select from private.crm_activity where lead_id=lead and kind=what and field_values=answers) $$;
do $$ declare a uuid:=pg_temp.id('a'); first uuid; made uuid; n text;
  typed jsonb:='{"rating":"Hot","city":"Giza","region":"Delta","description":"Wants a blue one"}'; begin
  perform pg_temp.send('answered','+201000000051','Test drive','{"fields":{"rating":"Cold","city":"Cairo"}}'); perform pg_temp.give('answered','ann');
  first:=pg_temp.id('answered');
  perform pg_temp.ok(pg_temp.kept(first,'intake','{}'),'a first inquiry adds nothing to the history');
  -- It joins.
  perform pg_temp.is(pg_temp.types('wes','+201000000051','Test drive',typed)::text,'{"joined": true}','it joins, and the sender learns nothing else');
  perform pg_temp.ok(pg_temp.answers(first)='{"rating":"Cold","city":"Cairo"}','the lead and the contact keep what they have');
  perform pg_temp.is((select rating from public.crm_lead_records where id=first),'cold','and the rating');
  perform pg_temp.ok((select x->'fields' from jsonb_array_elements(pg_temp.ask('ann',format('public.crm_record(%L,%L,''read'')',a,first))->'timeline') x
    where x->>'kind'='linked inquiry')=typed,'the owner reads what was typed');
  perform pg_temp.is(pg_temp.send('answered again','+201000000051','Test drive','{"fields":{"city":"Luxor"}}'),'updated','a form joins too');
  perform pg_temp.ok(pg_temp.kept(first,'linked inquiry','{"city":"Luxor"}'),'and its answers are kept');
  -- A wrong answer is refused in the same way for a known and an unknown number.
  foreach n in array array['+201000000051','+201000000052'] loop
    perform pg_temp.is(pg_temp.types('wes',n,'Test drive','{"rating":"Boiling"}')->>'refused','23514','no such choice, '||n);
    perform pg_temp.is(pg_temp.types('wes',n,'Test drive','{"nothing":"x"}')->>'refused','42501','no such field, '||n); end loop;
  -- An answer that depends on another one is refused alike, so nobody finds out what a lead they cannot see holds. The known lead is Cold.
  begin
    insert into private.crm_workflows(workspace_id,config) select a,jsonb_set(cfg,'{fields}',(select jsonb_agg(f||case f->>'id'
      when 'description' then '{"when":{"field":"rating","equals":"Cold"}}' else '{}' end::jsonb) from jsonb_array_elements(cfg->'fields') f)) from private.crm_rules(a) cfg;
    foreach n in array array['+201000000051','+201000000052'] loop
      perform pg_temp.is(pg_temp.types('wes',n,'Test drive','{"description":"Why?"}')->>'refused','42501','without the answer it depends on, '||n); end loop;
    raise sqlstate 'PT499';
  exception when sqlstate 'PT499' then null; end;
  -- It waits for a manager.
  perform pg_temp.is(pg_temp.types('wes','+201000000051','Service',typed)::text,'{"submitted": true}','a manager decides');
  perform pg_temp.is(pg_temp.types('wes','+201000000051','Service',jsonb_build_object('description',repeat('x',32610)))->>'refused','23514','too long for anybody to decide about');
  perform pg_temp.ok(pg_temp.asks('manager')#>'{input,fields}'=typed,'the manager sees what was typed');
  -- Meanwhile Region is archived, only Sales may read the city, and only Sales may write the description.
  insert into private.crm_workflows(workspace_id,config) select a,jsonb_set(cfg,'{fields}',(select jsonb_agg(f||(case f->>'id'
      when 'region' then '{"archived":true}' when 'city' then '{"read":["sales_agent"]}' when 'description' then '{"write":["sales_agent"]}' else '{}' end)::jsonb)
    from jsonb_array_elements(cfg->'fields') f)) from private.crm_rules(a) cfg;
  perform pg_temp.ok(pg_temp.asks('manager')#>'{input,fields}'=typed-'city','a field the manager may not read stays hidden');
  made:=pg_temp.decides('manager','new');
  perform pg_temp.ok(pg_temp.answers(made)='{"rating":"Hot","city":"Cairo","description":"Wants a blue one"}','the new lead gets what still fits, and the contact keeps its city');
  perform pg_temp.is((select rating from public.crm_lead_records where id=made),'hot','the rating follows its field');
  perform pg_temp.ok(pg_temp.kept(made,'intake',typed),'the history has the rest');
  -- The description now depends on a field that comes after it.
  update private.crm_workflows set config=jsonb_set(config,'{fields}',(select jsonb_agg(f||case f->>'id' when 'description' then '{"when":{"field":"has-whatsapp","equals":"true"}}' else '{}' end::jsonb)
    from jsonb_array_elements(config->'fields') f)) where workspace_id=a;
  perform pg_temp.is(pg_temp.types('wes','+201000000051','Insurance','{"city":"Giza","has-whatsapp":true,"description":"Call first"}')::text,'{"submitted": true}','another interest');
  made:=pg_temp.decides('boss','separate');
  perform pg_temp.ok(pg_temp.answers(made)='{"city":"Giza","has-whatsapp":true,"description":"Call first"}','a different person gets all of it');
  delete from private.crm_workflows where workspace_id=a;
end $$;

-- 6. Assignment rules point at team records.
do $$ declare a uuid:=pg_temp.id('a'); stored jsonb; begin
  perform pg_temp.is(pg_temp.save_rules('{"rules":[{"name":"Service","active":true,"field":"interest","value":"Service","team":"West"}]}'),'saved','a rule');
  select config into stored from private.crm_routing_settings where workspace_id=a;
  perform pg_temp.is(stored#>>'{rules,0,team}',private.team_id(a,'West')::text,'the rule holds the team, not its name');
  perform pg_temp.is(stored->>'fallback',private.team_id(a,'East')::text,'so does the default team');
  perform pg_temp.is(private.crm_routing_config(a)#>>'{rules,0,team}','West','people still see the name');
  update private.teams set name='Giza' where workspace_id=a and name='West';
  perform pg_temp.is(private.crm_routing_config(a)#>>'{rules,0,team}','Giza','a new name follows by itself');
  update private.teams set name='West' where workspace_id=a and name='Giza';
  perform pg_temp.is(pg_temp.save_rules('{"fallback":"Nowhere"}'),'23514','an unknown team');
  perform pg_temp.is(pg_temp.ask('boss',format('public.crm_update(%L,%L,%L)',a,(select revision from private.crm_config where workspace_id=a),
    jsonb_build_object('kind','team','id',private.team_id(a,'West'),'remove',true)))->>'refused','23503','a team that a rule uses stays');
  insert into private.teams(workspace_id,name) values(a,'Only a rule'),(a,'Only the default');
  perform pg_temp.is(pg_temp.save_rules('{"fallback":"Only the default","rules":[{"name":"x","active":true,"field":"interest","value":"x","team":"Only a rule"}]}'),'saved','two empty teams');
  perform pg_temp.is((select string_agg(pg_temp.ask('boss',format('public.crm_update(%L,%L,%L)',a,(select revision from private.crm_config where workspace_id=a),
    jsonb_build_object('kind','team','id',t.id,'remove',true)))->>'refused',',') from private.teams t where t.workspace_id=a and t.name like 'Only%'),'23503,23503','a team stays while only the settings use it');
  perform pg_temp.is(pg_temp.save_rules('{"fallback":"East","rules":[{"name":"Service","active":true,"field":"interest","value":"Service","team":"West"}]}'),'saved','the rule again');
  perform pg_temp.send('ruled','+201000000009','Service');
  perform pg_temp.is(pg_temp.owner('ruled'),'wes','the rule sends it to that team');
  perform pg_temp.is(pg_temp.save_rules('{"rules":[]}'),'saved','no rules');
end $$;

-- 7. Two working hours, over a weekend and a holiday.
do $$ declare cfg jsonb:='{"zone":"Africa/Cairo","days":[1,2,3,4,7],"opens":"09:00","closes":"17:00","holidays":["2026-12-27"],"minutes":120}'; begin
  -- Thursday 16:30. Friday and Saturday are off, Sunday is a holiday.
  perform pg_temp.is((private.crm_review_due('2026-12-24 16:30+02',cfg) at time zone 'Africa/Cairo')::text,'2026-12-28 10:30:00','the limit');
  perform pg_temp.ok(abs(extract(epoch from private.crm_due_cutoff('2026-12-28 10:30+02',cfg)-'2026-12-24 16:30+02'::timestamptz))<=1,'the job counts the same hours');
  perform pg_temp.ok(private.crm_due_cutoff('2026-12-28 10:29+02',cfg)<'2026-12-24 16:29:30+02','not a minute earlier');
end $$;

-- 8. Nobody calls: the lead moves once, then the Team Leader decides.
do $$ declare a uuid:=pg_temp.id('a'); cfg jsonb; begin
  perform pg_temp.act_as('boss');
  cfg:=private.crm_rules(a)||'{"attemptMinutes":120,"contactMinutes":600}';
  perform public.crm_command(a,gen_random_uuid(),jsonb_build_object('kind','configure','config',cfg));
  update public.crm_lead_records set closed='lost' where workspace_id=a;
  perform pg_temp.send('slow','+201000000010','Test drive'); perform pg_temp.give('slow','ann');
end $$;
do $$ begin
  perform pg_temp.since('slow','1 hour 59 minutes'); perform pg_temp.job();
  perform pg_temp.is(pg_temp.owner('slow'),'ann','one minute before the limit it stays');
  perform pg_temp.since('slow','2 hours 5 minutes');
  insert into private.crm_phone_views(workspace_id,kind,record_id,phone,viewed_by,viewed_at) values(pg_temp.id('a'),'lead',pg_temp.id('slow'),'x',pg_temp.id('ann'),clock_timestamp()-interval '5 minutes');
  perform pg_temp.job();
  perform pg_temp.is(pg_temp.owner('slow'),'ann','not while the owner may be calling');
  update private.crm_phone_views set viewed_at=clock_timestamp()-interval '16 minutes' where record_id=pg_temp.id('slow');
end $$;
do $$ begin
  perform pg_temp.job();
  perform pg_temp.is(pg_temp.owner('slow'),'bob','it moves to the next person');
  perform pg_temp.is(split_part(pg_temp.inbox('bob'),',',1),'assigned','who hears about it');
  perform pg_temp.is((select p.name from private.crm_rotations r join people p on p.id=r.previous_agent where r.team='East'),'bob','it counts as a turn');
  perform pg_temp.is(split_part(pg_temp.inbox('ann'),',',1),'transferred','and so does the first owner');
  perform pg_temp.is((select reason from private.crm_lead_owners where lead_id=pg_temp.id('slow') and ended_at is null),'First attempt overdue','the owner history says why');
  perform pg_temp.job();
  perform pg_temp.is(pg_temp.owner('slow'),'bob','the next person gets the full time');
  perform pg_temp.ok((pg_temp.ask('bob',format('public.crm_record(%L,%L,''read'')',pg_temp.id('a'),pg_temp.id('slow')))->>'attempt_due')::timestamptz>now()+interval '110 minutes','and sees it');
end $$;
do $$ begin
  perform pg_temp.since('slow','2 hours 5 minutes'); perform pg_temp.job(); perform pg_temp.job();
  perform pg_temp.is(pg_temp.owner('slow'),'bob','it does not move twice');
  perform pg_temp.is((select count(*)::text from private.crm_assignment_reviews where lead_id=pg_temp.id('slow')),'1','the Team Leader decides');
  perform pg_temp.is(split_part(pg_temp.inbox('leader'),',',1),'approval','and hears about it');
  perform pg_temp.is(pg_temp.inbox('west leader'),'','another team does not');
  perform pg_temp.ok(jsonb_array_length(pg_temp.intake('leader','{"kind":"data","page":"crmNeedsReview"}')->'reviews')=1,'it is on the page');
  perform pg_temp.is(pg_temp.intake('leader','{"kind":"data","page":"crmNeedsReview"}')#>>'{reviews,0,name}','Contact 10','with the name of the contact');
  perform pg_temp.is(pg_temp.intake('leader','{"kind":"data","page":"crmRouting"}')->>'teams','[]','a leader does not get the list of teams');
  perform pg_temp.is(pg_temp.intake('boss','{"kind":"data","page":"crmRouting"}')->>'teams','["East", "General", "Only a rule", "Only the default", "West"]','the settings offer every team');
end $$;
do $$ begin
  -- Contact made, moved by hand, or not to be called.
  perform pg_temp.did('bob',jsonb_build_object('kind','call','id',pg_temp.id('slow'),'outcome','No answer','due',now()+interval '1 day'));
  perform pg_temp.is((select count(*)::text from private.crm_assignment_reviews where lead_id=pg_temp.id('slow')),'0','a call settles it');
  perform pg_temp.send('called','+201000000011','Test drive'); perform pg_temp.give('called','ann');
  perform pg_temp.since('called','1 hour 59 minutes');
  perform pg_temp.did('ann',jsonb_build_object('kind','call','id',pg_temp.id('called'),'outcome','No answer','due',now()+interval '1 day'));
  perform pg_temp.since('called','3 hours');
  perform pg_temp.send('handed','+201000000012','Test drive'); perform pg_temp.give('handed','ann'); perform pg_temp.since('handed','3 hours');
  perform pg_temp.did('leader',jsonb_build_object('kind','transfer','id',pg_temp.id('handed'),'owner',pg_temp.id('bob'),'team','East','reason','Bob knows them'));
  perform pg_temp.send('silent','+201000000013','Test drive'); perform pg_temp.give('silent','ann'); perform pg_temp.since('silent','3 hours');
  update private.crm_people set opt_out=true where phone='+201000000013';
  perform pg_temp.send('alone','+201000000021','Test drive'); perform pg_temp.give('alone','wes'); perform pg_temp.since('alone','3 hours');
end $$;
do $$ begin
  perform pg_temp.job();
  perform pg_temp.is(pg_temp.owner('called'),'ann','a call one minute before the limit keeps the lead');
  perform pg_temp.is(pg_temp.owner('handed'),'bob','a lead handed over by hand gets the full time');
  perform pg_temp.is(pg_temp.owner('silent'),'ann','a contact who may not be called does not move');
  perform pg_temp.is((select destination from private.crm_assignment_reviews where lead_id=pg_temp.id('alone')),'West','a team of one asks its leader at once');
end $$;

-- 9. Reminders arrive once, in the same inbox as everything else.
create function pg_temp.plan(lead text,what text,due interval,ends interval default null) returns void language sql as $$
  select pg_temp.act_as((select pg_temp.owner(lead)));
  insert into private.crm_tasks(workspace_id,lead_id,kind,due,ends) values(pg_temp.id('a'),pg_temp.id(lead),what,clock_timestamp()+due,clock_timestamp()+ends) $$;
-- Time passes for the open appointments of a lead.
create function pg_temp.wait(lead text,passed interval) returns void language sql as $$
  update private.crm_tasks set due=due-passed,ends=ends-passed,reminded_at=reminded_at-passed where lead_id=pg_temp.id(lead) and state='scheduled' $$;
create function pg_temp.told(lead text,what text) returns bigint language sql as $$
  select count(*) from private.portal_notification_events where resource_id=pg_temp.id(lead) and detail_code=what $$;
do $$ begin
  update public.crm_lead_records set closed='lost' where workspace_id=pg_temp.id('a');
  perform pg_temp.send('busy','+201000000014','Test drive'); perform pg_temp.give('busy','ann');
  perform pg_temp.did('ann',jsonb_build_object('kind','call','id',pg_temp.id('busy'),'outcome','Connected'));
  perform pg_temp.plan('busy','followup','1 hour'); perform pg_temp.job();
  perform pg_temp.is(pg_temp.told('busy','followup_due')::text,'0','not before its time');
  update private.crm_tasks set due=clock_timestamp()-interval '1 minute' where lead_id=pg_temp.id('busy');
  perform pg_temp.job(); perform pg_temp.job();
  perform pg_temp.is(pg_temp.told('busy','followup_due')::text,'1','one reminder, however often the job runs');
  perform pg_temp.is(split_part(pg_temp.inbox('ann'),',',1),'followup_due','in the inbox');
  perform pg_temp.ok(strpos(pg_temp.inbox('bob'),'followup')=0,'of the owner only');
end $$;
do $$ begin
  update private.crm_tasks set due=clock_timestamp()+interval '1 hour' where lead_id=pg_temp.id('busy'); perform pg_temp.job();
  perform pg_temp.is(split_part(pg_temp.inbox('ann'),',',1),'followup_moved','a moved follow-up replaces its reminder');
  perform pg_temp.wait('busy','61 minutes'); perform pg_temp.job();
  perform pg_temp.is(pg_temp.told('busy','followup_due')::text,'2','and reminds again at the new time');
  update private.crm_tasks set state='done' where lead_id=pg_temp.id('busy');
  perform pg_temp.ok(strpos(pg_temp.inbox('ann'),'followup')=0,'a finished follow-up leaves the inbox');
  perform pg_temp.plan('busy','followup','-7 hours'); perform pg_temp.job();
  perform pg_temp.is(pg_temp.told('busy','followup_due')::text,'2','an old one does not remind');
  update private.crm_tasks set state='done' where lead_id=pg_temp.id('busy');
end $$;
do $$ begin
  perform pg_temp.plan('busy','meeting','10 minutes','1 hour'); perform pg_temp.job();
  perform pg_temp.is(split_part(pg_temp.inbox('ann'),',',1),'meeting_soon','before the meeting');
  perform pg_temp.wait('busy','2 hours'); perform pg_temp.job();
  perform pg_temp.is(split_part(pg_temp.inbox('ann'),',',1),'attendance','after the meeting');
  update private.crm_tasks set state='held' where lead_id=pg_temp.id('busy') and kind='meeting'; perform pg_temp.job();
  perform pg_temp.is(pg_temp.told('busy','feedback')::text,'0','no hurry right after it');
  update private.crm_tasks set schedule_changed_at=clock_timestamp()-interval '61 minutes',reminded_at=reminded_at-interval '61 minutes' where lead_id=pg_temp.id('busy') and kind='meeting'; perform pg_temp.job(); perform pg_temp.job();
  perform pg_temp.is(split_part(pg_temp.inbox('ann'),',',1),'feedback','an hour later');
  perform pg_temp.is(pg_temp.told('busy','feedback')::text,'1','once');
  update private.crm_tasks set state='done' where lead_id=pg_temp.id('busy') and kind='meeting';
  perform pg_temp.ok(pg_temp.inbox('ann') !~ '(meeting|attendance|feedback)','a finished meeting leaves the inbox');
  perform pg_temp.plan('busy','followup','-1 minute'); update public.crm_lead_records set closed='lost' where id=pg_temp.id('busy');
  update private.crm_tasks set state='scheduled' where lead_id=pg_temp.id('busy') and kind='followup' and due>clock_timestamp()-interval '1 hour'; perform pg_temp.job();
  perform pg_temp.is(pg_temp.told('busy','followup_due')::text,'2','a closed lead does not remind');
end $$;
do $$ begin
  -- A workspace that does not move leads still reminds the owner.
  perform pg_temp.is(pg_temp.save_rules(jsonb_build_object('missedAttempt','remind')),'saved','remind only');
  perform pg_temp.send('remind','+201000000015','Test drive'); perform pg_temp.give('remind','ann');
  perform pg_temp.since('remind','2 hours 5 minutes'); perform pg_temp.job(); perform pg_temp.job();
  perform pg_temp.is(pg_temp.owner('remind'),'ann','the lead stays');
  perform pg_temp.is(pg_temp.told('remind','attempt_due')::text,'1','one reminder');
  perform pg_temp.is(split_part(pg_temp.inbox('ann'),',',1),'attempt_due','for the owner');
  perform pg_temp.did('ann',jsonb_build_object('kind','call','id',pg_temp.id('remind'),'outcome','No answer','due',now()+interval '1 day'));
  perform pg_temp.ok(strpos(pg_temp.inbox('ann'),'attempt_due')=0,'gone after the call');
  perform pg_temp.since('remind','10 hours 5 minutes'); perform pg_temp.job();
  perform pg_temp.is(split_part(pg_temp.inbox('ann'),',',1),'contact_due','not reached in time');
end $$;
do $$ declare q uuid; begin
  -- The backup manager hears about a request that waited too long.
  perform pg_temp.is(pg_temp.save_rules(jsonb_build_object('missedAttempt','review','primary',pg_temp.id('leader'),'backup',pg_temp.id('manager'))),'saved','managers');
  perform pg_temp.send('stuck','+201000000016','Test drive'); perform pg_temp.give('stuck','ann'); perform pg_temp.since('stuck','3 hours'); perform pg_temp.job();
  perform pg_temp.is(split_part(pg_temp.inbox('leader'),',',1),'approval','the first manager');
  perform pg_temp.ok(pg_temp.inbox('manager') !~ '(approval|backup)','the backup does not hear yet');
  update private.crm_assignment_reviews set due=clock_timestamp()-interval '1 minute' where lead_id=pg_temp.id('stuck'); perform pg_temp.job(); perform pg_temp.job();
  perform pg_temp.is(split_part(pg_temp.inbox('manager'),',',1),'backup','then the backup');
  perform pg_temp.is(pg_temp.told('stuck','backup')::text,'1','once');
  perform pg_temp.is(pg_temp.save_rules(jsonb_build_object('missedAttempt','automatic','primary','','backup','')),'saved','back to normal');
end $$;

-- The named approver counts only for the leads they can decide about. For every other lead all managers who see it are told and decide.
create function pg_temp.asked(lead text) returns text language sql as $$
  select coalesce(string_agg(distinct p.name,',' order by p.name),'nobody') from private.portal_notification_events e join private.portal_notification_recipients x on x.event_id=e.id
    join people p on p.id=x.user_id where e.resource_id=pg_temp.id(lead) and e.action='approval' and e.detail_code is null $$;
create function pg_temp.decide(who text,lead text,person text) returns text language sql as $$
  select coalesce(pg_temp.intake(who,jsonb_build_object('kind','resolve','id',(select id from private.crm_assignment_reviews where lead_id=pg_temp.id(lead)),'decision','approve','reason','Fits',
    'owner',pg_temp.id(person),'team',(select teams[1] from people where name=person)))->>'refused','saved') $$;
do $$ declare a uuid:=pg_temp.id('a'); begin
  delete from private.api_rate_buckets;
  -- A waiting lead is announced in the team it waits in, not in the one it passed through.
  perform pg_temp.is(pg_temp.save_rules('{"method":"manual","rules":[{"name":"Service","active":true,"field":"interest","value":"Service","team":"West"}]}'),'saved','two teams');
  perform pg_temp.send('east one','+201000000031','Test drive'); perform pg_temp.send('west one','+201000000032','Service');
  perform pg_temp.is(pg_temp.asked('east one')||' / '||pg_temp.asked('west one'),'boss,leader,manager / boss,west leader','told without a named approver');
  perform pg_temp.is(pg_temp.save_rules(jsonb_build_object('primary',pg_temp.id('leader'))),'saved','the leader of East decides');
  perform pg_temp.send('east two','+201000000033','Test drive'); perform pg_temp.send('west two','+201000000034','Service');
  perform pg_temp.is(pg_temp.asked('east two')||' / '||pg_temp.asked('west two'),'leader / boss,west leader','told with one');
  perform pg_temp.is((select string_agg(p.name,',' order by p.name) from people p where p.role is distinct from 'none' and exists(select from private.crm_live_alerts(a,p.id) x
    where x::text like '%'||(select id from private.crm_assignment_reviews where lead_id=pg_temp.id('west two'))||'%')),'boss,west leader','the alerts of the lead in West');
  perform pg_temp.is(pg_temp.decide('manager','east two','ann')||' '||pg_temp.decide('leader','west two','wes'),'42501 42501','who may not');
  perform pg_temp.is(pg_temp.decide('west leader','west two','wes')||' '||pg_temp.decide('leader','east two','ann'),'saved saved','who may');
  -- Another interest sends the waiting lead to the other team, whose people are told and decide.
  perform pg_temp.send('mover','+201000000037','Test drive');
  perform pg_temp.is(pg_temp.crm('boss',jsonb_build_object('kind','profile','id',pg_temp.id('mover'),'name','Mover','interest','Service','phone','+201000000037'))->>'refused',null,'another interest');
  perform pg_temp.is((select private.team_name(a,team_id) from public.crm_lead_records where id=pg_temp.id('mover')),'West','the lead waits in the other team');
  perform pg_temp.ok(pg_temp.asked('mover') like '%west leader%','the leader of West is told');
  perform pg_temp.is(pg_temp.decide('west leader','mover','wes'),'saved','and decides');
  -- A waiting lead that was deleted while a rule got another name can be decided as soon as it is back.
  perform pg_temp.send('back','+201000000040','Service');
  perform pg_temp.is(pg_temp.ask('boss',format('public.crm_recycle(%L,%L)',a,jsonb_build_object('kind','delete','id',pg_temp.id('back'))))->>'refused',null,'the lead is deleted');
  perform pg_temp.is(pg_temp.save_rules('{"rules":[{"name":"Services","active":true,"field":"interest","value":"Service","team":"West"}]}'),'saved','another name for the rule meanwhile');
  perform pg_temp.is(pg_temp.ask('boss',format('public.crm_recycle(%L,%L)',a,jsonb_build_object('kind','restore','id',pg_temp.id('back'),
    'deletedAt',(select deleted_at from public.crm_lead_records where id=pg_temp.id('back')))))->>'refused',null,'and restored');
  perform pg_temp.is((select destination from private.crm_assignment_reviews where lead_id=pg_temp.id('back')),'West','the request names the right team');
  perform pg_temp.is(pg_temp.decide('west leader','back','wes'),'saved','and can be decided');
  -- The request of a deleted lead keeps no team from being removed, and names another one when the lead comes back.
  declare service jsonb:='{"name":"Services","active":true,"field":"interest","value":"Service","team":"West"}'; begin
    insert into private.teams(workspace_id,name) values(a,'Shut');
    perform pg_temp.is(pg_temp.save_rules(jsonb_build_object('rules',jsonb_build_array(service,'{"name":"Closing","active":true,"field":"interest","value":"Closing","team":"Shut"}'::jsonb))),'saved','a team that closes soon');
    perform pg_temp.send('closer','+201000000043','Test drive'); perform pg_temp.give('closer','ann'); delete from private.crm_assignment_reviews where lead_id=pg_temp.id('closer');
    perform pg_temp.crm('boss',jsonb_build_object('kind','profile','id',pg_temp.id('closer'),'name','Closer','interest','Closing','phone','+201000000043'));
    perform pg_temp.is((select destination from private.crm_assignment_reviews where lead_id=pg_temp.id('closer')),'Shut','the lead should move');
    perform pg_temp.is(pg_temp.ask('boss',format('public.crm_recycle(%L,%L)',a,jsonb_build_object('kind','delete','id',pg_temp.id('closer'))))->>'refused',null,'it is deleted');
    perform pg_temp.is(pg_temp.save_rules(jsonb_build_object('rules',jsonb_build_array(service))),'saved','the rule goes');
    perform pg_temp.is((select destination from private.crm_assignment_reviews where lead_id=pg_temp.id('closer')),'Shut','the request still names the team');
    perform pg_temp.is(pg_temp.ask('boss',format('public.crm_update(%L,%L,%L)',a,(select revision from private.crm_config where workspace_id=a),
      jsonb_build_object('kind','team','id',private.team_id(a,'Shut'),'remove',true)))->>'refused',null,'the team goes');
    perform pg_temp.is(pg_temp.ask('boss',format('public.crm_recycle(%L,%L)',a,jsonb_build_object('kind','restore','id',pg_temp.id('closer'),
      'deletedAt',(select deleted_at from public.crm_lead_records where id=pg_temp.id('closer')))))->>'refused',null,'the lead comes back');
    perform pg_temp.is((select destination from private.crm_assignment_reviews where lead_id=pg_temp.id('closer')),'East','and its request names a team that exists');
    raise sqlstate 'PT499';
  exception when sqlstate 'PT499' then null; end;
  -- A renamed rule moves nothing: this one was given to West by hand, and its owner left.
  perform pg_temp.is(pg_temp.save_rules(jsonb_build_object('rules','[{"name":"Drive","active":true,"field":"interest","value":"Test drive","team":"East"}]'::jsonb)),'saved','a rule for East');
  perform pg_temp.send('stays','+201000000039','Test drive'); perform pg_temp.give('stays','wes'); delete from private.crm_assignment_reviews where lead_id=pg_temp.id('stays');
  perform pg_temp.act_as('nobody'); perform private.crm_open_review(a,pg_temp.id('stays'),'Owner left',null,'West',null,false);
  perform pg_temp.is(pg_temp.ask('boss',format('public.crm_recycle(%L,%L)',a,jsonb_build_object('kind','delete','id',pg_temp.id('stays'))))->>'refused',null,'deleted by mistake');
  perform pg_temp.is(pg_temp.save_rules('{}'),'saved','the same rules');
  perform pg_temp.is(pg_temp.ask('boss',format('public.crm_recycle(%L,%L)',a,jsonb_build_object('kind','restore','id',pg_temp.id('stays'),
    'deletedAt',(select deleted_at from public.crm_lead_records where id=pg_temp.id('stays')))))->>'refused',null,'and back');
  perform pg_temp.is((select destination from private.crm_assignment_reviews where lead_id=pg_temp.id('stays')),'West','the request still names the team chosen by hand');
  perform pg_temp.is(pg_temp.save_rules(jsonb_build_object('rules','[{"name":"Drives","active":true,"field":"interest","value":"Test drive","team":"East"}]'::jsonb)),'saved','another name for the rule');
  perform pg_temp.is((select private.team_name(a,team_id) from public.crm_lead_records where id=pg_temp.id('stays')),'West','the lead stays');
  perform pg_temp.is(pg_temp.ask('boss',format('public.crm_recycle(%L,%L)',a,jsonb_build_object('kind','delete','id',pg_temp.id('stays'))))->>'refused',null,'it is deleted');
  perform pg_temp.is(pg_temp.save_rules(jsonb_build_object('rules','[{"name":"Drive","active":true,"field":"interest","value":"Test drive","team":"East"}]'::jsonb)),'saved','the first name again');
  perform pg_temp.is(pg_temp.ask('boss',format('public.crm_recycle(%L,%L)',a,jsonb_build_object('kind','restore','id',pg_temp.id('stays'),
    'deletedAt',(select deleted_at from public.crm_lead_records where id=pg_temp.id('stays')))))->>'refused',null,'and comes back');
  perform pg_temp.is((select private.team_name(a,team_id) from public.crm_lead_records where id=pg_temp.id('stays')),'West','it still stays');
  -- A Super Admin who is no member gets no notices, so everybody else is told.
  insert into people(name,id) values('platform',gen_random_uuid()); insert into auth.users(id,email,email_confirmed_at) values(pg_temp.id('platform'),'platform@leads.test',now());
  insert into private.platform_administrators(user_id) values(pg_temp.id('platform'));
  update private.crm_routing_settings set config=config||jsonb_build_object('primary',pg_temp.id('platform')) where workspace_id=a;
  perform pg_temp.send('east zero','+201000000038','Test drive');
  perform pg_temp.is(pg_temp.asked('east zero'),'boss,leader,manager','told when the approver is no member');
  delete from private.platform_administrators where user_id=pg_temp.id('platform');
  update private.crm_routing_settings set config=config||jsonb_build_object('primary',pg_temp.id('leader')) where workspace_id=a;
  perform pg_temp.send('east five','+201000000041','Test drive');
  perform pg_temp.is(pg_temp.asked('east five'),'leader','only the leader is told');
  -- The boss sent this one back, so at first they need no notice about it.
  perform pg_temp.send('east six','+201000000042','Test drive'); perform pg_temp.give('east six','ann'); delete from private.crm_assignment_reviews where lead_id=pg_temp.id('east six');
  perform pg_temp.act_as('boss'); perform private.crm_open_review(a,pg_temp.id('east six'),'Owner left',null,'East',null,false);
  -- The setting still names somebody who lost the role.
  update public.crm_workspace_access set role_code='marketing' where user_id=pg_temp.id('leader');
  perform pg_temp.is(private.crm_routing_config(a)->>'primary',pg_temp.id('leader')::text,'the setting stays');
  -- Also when every other lead was already reached.
  begin
    update public.crm_lead_records set connected=clock_timestamp() where workspace_id=a; perform pg_temp.job();
    perform pg_temp.is(pg_temp.asked('east five'),'boss,leader,manager','told although everybody was reached');
    raise sqlstate 'PT499';
  exception when sqlstate 'PT499' then null; end;
  -- Whoever decides now hears about the lead that already waited, once.
  perform pg_temp.job(); perform pg_temp.job();
  perform pg_temp.is(pg_temp.asked('east five'),'boss,leader,manager','the others are told now');
  perform pg_temp.is((select count(*) from private.portal_notification_events where resource_id=pg_temp.id('east five') and action='approval')::text,'3','once each');
  perform pg_temp.is(pg_temp.asked('east six'),'boss,leader,manager','also whoever caused the request');
  perform pg_temp.send('east three','+201000000035','Test drive');
  perform pg_temp.is(pg_temp.asked('east three'),'boss,manager','told without the leader');
  perform pg_temp.is(pg_temp.decide('manager','east three','bob'),'saved','the manager decides');
  -- Seeing the lead is not enough to decide about it.
  insert into private.crm_roles(workspace_id,name,scope,permissions) values(a,'Watcher','team','{contacts}');
  update public.crm_workspace_access set role_code='custom',custom_role_id=(select r.id from private.crm_roles r where r.name='Watcher' and r.workspace_id=a) where user_id=pg_temp.id('leader');
  perform pg_temp.send('east four','+201000000036','Test drive');
  perform pg_temp.is(pg_temp.asked('east four'),'boss,manager','told when the leader only reads');
  update public.crm_workspace_access set role_code='team_leader',custom_role_id=null where user_id=pg_temp.id('leader');
  perform pg_temp.is(pg_temp.save_rules('{"method":"round_robin","rules":[],"primary":"","backup":""}'),'saved','back to normal again');
end $$;

-- 10. One set of choices for email and push.
create function pg_temp.queued(who text) returns bigint language sql as $$
  select count(*) from private.portal_notification_deliveries d join private.portal_notification_events e on e.id=d.event_id where d.viewer=pg_temp.id(who) and e.area='crm' and e.action='repeat' and d.status='queued' $$;
create function pg_temp.emails() returns text language plpgsql as $$ declare list text; begin
  perform set_config('request.jwt.claim.sub','',true); perform set_config('role','service_role',true);
  select string_agg(distinct split_part(address,'@',1),',') into list from public.claim_notification_deliveries(true,false);
  perform set_config('role','none',true); return list; end $$;
do $$ begin
  perform pg_temp.is(pg_temp.queued('ann')::text,'0','nothing is sent unless the person asks for it');
  perform pg_temp.ask('ann','(select x from public.notification_channel_preferences(''{}'',true,false) x)');
  perform pg_temp.send('mail','+201000000017','Test drive'); perform pg_temp.give('mail','ann');
  perform pg_temp.send('mail again','+201000000017','Test drive');
  perform pg_temp.is(pg_temp.queued('ann')::text,'1','a repeat inquiry goes out by email');
  perform pg_temp.is(pg_temp.emails(),pg_temp.id('ann')::text,'to the owner');
  perform pg_temp.send('gone','+201000000018','Test drive'); perform pg_temp.give('gone','ann'); perform pg_temp.send('gone again','+201000000018','Test drive');
  perform pg_temp.give('gone','bob');
  perform pg_temp.emails();
  perform pg_temp.is((select d.status from private.portal_notification_deliveries d join private.portal_notification_events e on e.id=d.event_id
    where e.resource_id=pg_temp.id('gone') and e.action='repeat'),'cancelled','not to someone who lost the lead');
  perform pg_temp.ask('ann','(select x from public.notification_channel_preferences(''{crm}'',true,false) x)');
  perform pg_temp.send('mute','+201000000019','Test drive'); perform pg_temp.give('mute','ann'); perform pg_temp.send('mute again','+201000000019','Test drive');
  perform pg_temp.is(pg_temp.queued('ann')::text,'0','not when lead notices are muted');
  perform pg_temp.is(pg_temp.inbox('ann'),'','and then not in the inbox either');
  perform pg_temp.ask('ann','(select x from public.notification_channel_preferences(''{}'',false,false) x)');
end $$;

-- 11. A workspace that sorts its notices into topics still gets the new ones.
do $$ declare topic uuid; begin
  insert into private.portal_notification_topic_settings values(pg_temp.id('a'),true);
  insert into private.portal_notification_topics(workspace_id,name,mappings,default_key)
    select pg_temp.id('a'),c.label,array(select c.area||':'||x from unnest(c.actions) x),c.area from private.portal_notification_topic_catalog() c;
  perform pg_temp.send('topic','+201000000020','Test drive'); perform pg_temp.give('topic','ann'); perform pg_temp.send('topic again','+201000000020','Test drive');
  perform pg_temp.is((select topic_labels::text from private.portal_notification_events where resource_id=pg_temp.id('topic') and action='repeat'),'{"CRM leads"}','a repeat inquiry');
  insert into private.portal_notification_reads(user_id,event_id) select pg_temp.id('manager'),e.id from private.portal_notification_events e where e.subject_id=pg_temp.id('manager') on conflict do nothing;
  perform pg_temp.send('topic no interest','+201000000020',null);
  perform pg_temp.is(split_part(pg_temp.inbox('manager'),',',1),'duplicate','an unclear match');
end $$;
rollback;
