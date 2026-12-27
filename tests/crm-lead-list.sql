begin;
-- Tags, rating and the new filters of the leads list. Every filter is also combined with every other one and compared with a direct count.
create temp table people(name text primary key,id uuid not null default gen_random_uuid());
create temp table spaces(name text primary key,id uuid not null default gen_random_uuid());
grant select on people,spaces to authenticated;
insert into spaces(name) values('a'),('b');
insert into people(name) values('admin'),('leader'),('sales'),('peer'),('crm admin'),('cleaner'),('other admin');
create function pg_temp.person(n text) returns uuid language sql as $$ select id from people where name=n $$;
create function pg_temp.space(n text) returns uuid language sql as $$ select id from spaces where name=n $$;
create function pg_temp.lead(n int) returns uuid language sql immutable as $$ select ('c4000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid $$;
-- One request of the browser: the answer, or the error code.
create function pg_temp.ask(who text,call text) returns jsonb language plpgsql as $$
declare answer jsonb;
begin
  perform set_config('request.jwt.claim.sub',pg_temp.person(who)::text,true); perform set_config('role','authenticated',true);
  begin execute 'select to_jsonb(('||call||'))' into answer;
  exception when others then answer:=jsonb_build_object('refused',sqlstate,'message',sqlerrm); end;
  perform set_config('role','none',true);
  return coalesce(answer,'null');
end $$;
create function pg_temp.find(who text,filter jsonb,section text default 'crmLeads') returns jsonb language sql as $$
  select pg_temp.ask(who,format('public.crm_find(%L,%L,%L,0)',pg_temp.space('a'),section,filter)) $$;
create function pg_temp.change(who text,cmd jsonb) returns jsonb language sql as $$
  select pg_temp.ask(who,format('public.crm_command(%L,gen_random_uuid(),%L)',pg_temp.space('a'),cmd)) $$;

do $$
declare a uuid:=pg_temp.space('a'); b uuid:=pg_temp.space('b'); role_id uuid;
begin
  insert into auth.users(id,email,email_confirmed_at) select id,id||'@list.test',now() from people;
  update private.account_approvals set approved_at=now() where approved_at is null;
  insert into public.organizations(id,name) select id,name from spaces;
  insert into public.workspaces(id,organization_id,name) select id,id,name from spaces;
  insert into public.workspace_members(workspace_id,user_id,role)
    select case when name='other admin' then b else a end,id,case when name in ('admin','other admin') then 'admin' else 'member' end from people;
  insert into private.teams(workspace_id,name) values(a,'East'),(a,'West');
  insert into private.crm_roles(workspace_id,name,scope,permissions) values(a,'Cleaner','team','{contacts,history,edit,delete}') returning id into role_id;
  insert into tests.crm_access(workspace_id,user_id,role_code,teams) values
    (a,pg_temp.person('leader'),'team_leader','{East}'),(a,pg_temp.person('sales'),'sales_agent','{East}'),(a,pg_temp.person('peer'),'sales_agent','{East}'),
    (a,pg_temp.person('crm admin'),'crm_admin','{}');
  insert into tests.crm_access(workspace_id,user_id,role_code,custom_role_id,teams) values(a,pg_temp.person('cleaner'),'custom',role_id,'{East}');
  -- 60 leads whose values repeat with different lengths, so every combination of two filters has both hits and misses.
  insert into private.crm_people(workspace_id,id,name,phone) select a,pg_temp.lead(n),'Person '||n,'+2010'||lpad(n::text,8,'0') from generate_series(1,60) n;
  insert into public.crm_leads(workspace_id,id,team,owner_id,source,interest,received_at)
    select a,pg_temp.lead(n),case when n%2=0 then 'East' else 'West' end,case n%3 when 0 then pg_temp.person('sales') when 1 then pg_temp.person('peer') end,
      case when n%4<2 then 'Website' else 'Referral' end,case when n%5<3 then 'Camera' else 'Laptop' end,'2026-03-01 10:00Z'::timestamptz+n*interval '1 day' from generate_series(1,60) n;
  insert into private.crm_details(workspace_id,lead_id,customer_id) select a,pg_temp.lead(n),pg_temp.lead(n) from generate_series(1,60) n;
  insert into private.crm_journeys(workspace_id,lead_id,person_id,pipeline,stage,assigned_at,closed)
    select a,pg_temp.lead(n),pg_temp.lead(n),'sales',case when n%7<4 then 'new' else 'working' end,case when n%3<2 then now() end,case when n%11=0 then 'lost' end from generate_series(1,60) n;
  insert into private.tags(workspace_id,name) values(a,'VIP'),(a,'Cairo'),(a,'Never used'),(b,'Elsewhere');
  insert into private.crm_lead_tags(workspace_id,lead_id,tag_id) select a,pg_temp.lead(n),t.id from generate_series(1,60) n join private.tags t on t.workspace_id=a
    and (t.name='VIP' and n%4=1 or t.name='Cairo' and n%6=1);
  update public.crm_lead_records l set rating=(array['hot','warm','cold','qualified','not_qualified'])[1+n%6] from generate_series(1,60) n where l.workspace_id=a and l.id=pg_temp.lead(n);
  -- The other workspace uses a tag too. It must not show up here.
  insert into private.teams(workspace_id,name) values(b,'East');
  insert into private.crm_people(workspace_id,id,name,phone) values(b,pg_temp.lead(99),'Elsewhere','+201099999999');
  insert into public.crm_leads(workspace_id,id,team,source,interest,received_at) values(b,pg_temp.lead(99),'East','Website','Camera',now());
  insert into private.crm_details(workspace_id,lead_id,customer_id) values(b,pg_temp.lead(99),pg_temp.lead(99));
  insert into private.crm_journeys(workspace_id,lead_id,person_id,pipeline,stage) values(b,pg_temp.lead(99),pg_temp.lead(99),'sales','new');
  insert into private.crm_lead_tags(workspace_id,lead_id,tag_id) select b,pg_temp.lead(99),id from private.tags where workspace_id=b;
  -- Every lead came in once by itself, and some came again: added by the leader in April, or by the admin in May.
  delete from private.crm_lead_sources where workspace_id=a;
  insert into private.crm_lead_sources(workspace_id,lead_id,source,received_at) select a,pg_temp.lead(n),'Website','2026-03-01 10:00Z'::timestamptz+n*interval '1 day' from generate_series(1,60) n;
  insert into private.crm_lead_sources(workspace_id,lead_id,source,received_at,added_by) select a,pg_temp.lead(n),'Referral','2026-06-10 10:00Z',pg_temp.person('leader') from generate_series(1,60) n where n%5=0;
  insert into private.crm_lead_sources(workspace_id,lead_id,source,received_at,added_by) select a,pg_temp.lead(n),'Referral','2026-07-10 10:00Z',pg_temp.person('admin') from generate_series(1,60) n where n%5 in (0,1);
  update public.crm_lead_records set deleted_at='2026-08-01 10:00Z'::timestamptz+number*interval '1 minute',deleted_by=pg_temp.person('admin') where workspace_id=a and right(id::text,2)::int%8=3;
end $$;

-- Each filter with the same question asked directly. Everything counts whole workspace 'a', as the Admin sees it.
do $$
declare f record; g record; expected bigint; answer jsonb; base text:='from public.crm_lead_records l join private.teams t on t.workspace_id=l.workspace_id and t.id=l.team_id where l.workspace_id='''||pg_temp.space('a')||''' and ';
begin
  create temp table wanted(filter jsonb,question text) on commit drop;
  insert into wanted values
    ('{"tag":"vip"}','exists(select from private.crm_lead_tags x join private.tags g on g.workspace_id=x.workspace_id and g.id=x.tag_id where x.workspace_id=l.workspace_id and x.lead_id=l.id and g.name=''VIP'')'),
    ('{"tag":"Cairo,VIP"}','exists(select from private.crm_lead_tags x where x.workspace_id=l.workspace_id and x.lead_id=l.id)'),
    ('{"tag":"Never used"}','false'),('{"tag":"Elsewhere"}','false'),
    ('{"rating":"hot"}','l.rating=''hot'''),('{"rating":"warm,cold"}','l.rating in (''warm'',''cold'')'),('{"rating":"none"}','l.rating is null'),('{"rating":"none,hot"}','(l.rating is null or l.rating=''hot'')'),
    ('{"sourced":"2026-06-01..2026-06-30"}','exists(select from private.crm_lead_sources x where x.workspace_id=l.workspace_id and x.lead_id=l.id and x.received_at between ''2026-06-01'' and ''2026-07-01'')'),
    ('{"sourced":"..2026-03-20"}','exists(select from private.crm_lead_sources x where x.workspace_id=l.workspace_id and x.lead_id=l.id and x.received_at<''2026-03-20 22:00Z'')'),
    ('{"team":"East"}','t.name=''East'''),('{"source":"Website"}','l.source=''Website'''),('{"interest":"camera"}','l.interest=''Camera'''),
    ('{"owner":"none"}','l.owner_id is null'),('{"stage":"working"}','l.stage=''working'''),('{"state":"lost"}','l.closed=''lost'''),('{"view":"unassigned"}','l.owner_id is null and l.closed is null'),
    ('{"received":"2026-03-10..2026-04-10"}','l.received_at>=''2026-03-09 22:00Z'' and l.received_at<''2026-04-10 22:00Z'''),
    ('{"q":"Person 1"}','exists(select from private.crm_people p where p.workspace_id=l.workspace_id and p.id=l.person_id and p.name ilike ''%person 1%'')');
  insert into wanted select jsonb_build_object('sourced_by',pg_temp.person(n)),format('exists(select from private.crm_lead_sources x where x.workspace_id=l.workspace_id and x.lead_id=l.id and x.added_by=%L)',pg_temp.person(n)) from unnest(array['admin','leader','sales']) n;
  for f in select * from wanted loop
    for g in select w.* from wanted w where w.filter>=f.filter and (w.filter=f.filter or not exists(select from jsonb_object_keys(w.filter) k where f.filter ? k)) loop
      -- A date and a person mean the same inquiry, so that pair has its own check below.
      continue when f.filter||g.filter ?& array['sourced','sourced_by'];
      -- "Deleted" takes the place of the other outcomes.
      foreach answer in array array[f.filter||g.filter]||case when f.filter||g.filter ? 'state' then '{}' else array[f.filter||g.filter||'{"state":"deleted"}'] end loop
        execute format('select count(*) %s (l.deleted_at is not null)=%L and (%s) and (%s)',base,answer->>'state' is not distinct from 'deleted',f.question,g.question) into expected;
        if (pg_temp.find('admin',answer)#>>'{listing,total}')::bigint is distinct from expected then
          raise exception '% found % instead of %',answer,pg_temp.find('admin',answer)#>'{listing,total}',expected; end if;
      end loop;
    end loop;
  end loop;
  if (select count(*) from wanted)<22 then raise exception 'Filters missing'; end if;
end $$;

do $$
declare a uuid:=pg_temp.space('a'); answer jsonb; n int; mine uuid:=pg_temp.lead(6); peers uuid:=pg_temp.lead(4); closed_lead uuid:=pg_temp.lead(33); gone uuid; one jsonb;
  leader uuid:=pg_temp.person('leader'); admin_id uuid:=pg_temp.person('admin'); bad jsonb;
begin
  -- The leader added an inquiry in June and the admin another in July: together they are not "the leader in July".
  if (pg_temp.find('admin',jsonb_build_object('sourced','2026-07-01..2026-07-31','sourced_by',leader))#>>'{listing,total}')::int<>0
    or (pg_temp.find('admin',jsonb_build_object('sourced','2026-07-01..2026-07-31','sourced_by',admin_id))#>>'{listing,total}')::int
      is distinct from (select count(*)::int from public.crm_lead_records l,generate_series(1,60) x where l.workspace_id=a and l.id=pg_temp.lead(x) and x%5 in (0,1) and l.deleted_at is null)
    then raise exception 'Source date and person belong to one inquiry'; end if;

  -- The list says which tags are in use, and each lead brings its number, rating and tags.
  answer:=pg_temp.find('admin','{"q":"Person 13"}'); one:=answer#>'{leads,0}';
  if answer#>'{listing,tags}' is distinct from '["Cairo","VIP"]' or one->'tags' is distinct from '["Cairo","VIP"]' or one->>'rating' is distinct from 'warm'
    or (one->>'number')::bigint is distinct from (select number from public.crm_lead_records where id=pg_temp.lead(13)) then raise exception 'Lead %',one; end if;

  -- Rating: your own lead, or any lead of the team for a leader.
  answer:=pg_temp.change('sales',jsonb_build_object('kind','rating','id',mine,'rating','cold'));
  if answer ? 'refused' or (select rating from public.crm_lead_records where id=mine) is distinct from 'cold' then raise exception 'Own rating'; end if;
  if pg_temp.change('sales',jsonb_build_object('kind','rating','id',peers,'rating','hot'))->>'refused' is distinct from '42501' then raise exception 'Rated the lead of a colleague'; end if;
  answer:=pg_temp.change('leader',jsonb_build_object('kind','rating','id',peers,'rating',''));
  if answer ? 'refused' or (select rating from public.crm_lead_records where id=peers) is not null then raise exception 'Leader clears a rating'; end if;
  if pg_temp.change('leader',jsonb_build_object('kind','rating','id',peers,'rating','excellent'))->>'refused' is distinct from '23514'
    or pg_temp.change('leader',jsonb_build_object('kind','rating','id',peers))->>'refused' is distinct from '23514' then raise exception 'Unknown rating'; end if;
  if pg_temp.change('admin',jsonb_build_object('kind','rating','id',closed_lead,'rating','hot')) ? 'refused' then raise exception 'A closed lead keeps its rating'; end if;
  if not exists(select from private.crm_activity where workspace_id=a and lead_id=mine and kind='rating' and author_id=pg_temp.person('sales') and event='{"rating":"cold"}'::jsonb||jsonb_build_object('previous',(array['hot','warm','cold','qualified','not_qualified'])[1+6%6])) then
    raise exception 'Rating not in the history: %',(select jsonb_agg(event) from private.crm_activity where lead_id=mine); end if;

  -- The Rating field of the forms and imports is this same rating, whichever of the two a person changes.
  if (select fields->>'rating' from public.crm_lead_records where id=mine) is distinct from 'Cold'
    or exists(select from public.crm_lead_records where id=peers and fields ? 'rating') then raise exception 'The field keeps an older rating'; end if;
  answer:=pg_temp.change('sales',jsonb_build_object('kind','profile','id',mine,'values','{"rating":"Not Qualified"}'::jsonb));
  if answer ? 'refused' or (select array[rating,fields->>'rating'] from public.crm_lead_records where id=mine) is distinct from '{not_qualified,Not Qualified}' then raise exception 'Rated in the form %',answer; end if;
  answer:=pg_temp.change('sales',jsonb_build_object('kind','note','id',mine,'note','Called'));
  if answer ? 'refused' or (select rating from public.crm_lead_records where id=mine) is distinct from 'not_qualified' then raise exception 'Another change lost the rating'; end if;
  answer:=pg_temp.change('sales',jsonb_build_object('kind','profile','id',mine,'values','{"rating":""}'::jsonb));
  if answer ? 'refused' or exists(select from public.crm_lead_records where id=mine and (rating is not null or fields ? 'rating')) then raise exception 'Cleared in the form'; end if;
  -- Its choices are the five ratings, so nobody can add a sixth that the list does not know. Its name is free.
  select jsonb_set(cfg,'{fields}',(select jsonb_agg(case when f->>'id'='rating' then f||'{"choices":["Hot","Cold","Icy"]}' else f end) from jsonb_array_elements(cfg->'fields') f)) into bad from private.crm_rules(a) cfg;
  if pg_temp.change('admin',jsonb_build_object('kind','configure','config',bad))->>'message' is distinct from 'The choices of the Rating field cannot change' then raise exception 'A sixth rating'; end if;
  select jsonb_set(cfg,'{fields}',(select jsonb_agg(case when f->>'id'='rating' then f||'{"label":"Heat"}' else f end) from jsonb_array_elements(cfg->'fields') f)) into bad from private.crm_rules(a) cfg;
  if pg_temp.change('admin',jsonb_build_object('kind','configure','config',bad)) ? 'refused' then raise exception 'Renamed field'; end if;

  -- Tags: everyone who may edit the lead uses the names there are. A new name needs someone who leads a team.
  answer:=pg_temp.change('sales',jsonb_build_object('kind','tags','id',mine,'add',array['vip',' cairo ']));
  if answer ? 'refused' or (select array_agg(t.name order by t.name) from private.crm_lead_tags x join private.tags t on t.workspace_id=a and t.id=x.tag_id where x.lead_id=mine) is distinct from '{Cairo,VIP}' then raise exception 'Own tags %',answer; end if;
  if (pg_temp.change('sales',jsonb_build_object('kind','tags','id',mine,'add',array['Brand new']))->>'message' like 'Only % new tag%') is not true then raise exception 'Sales made a tag'; end if;
  if pg_temp.change('sales',jsonb_build_object('kind','tags','id',peers,'add',array['VIP']))->>'refused' is distinct from '42501' then raise exception 'Tagged the lead of a colleague'; end if;
  answer:=pg_temp.change('leader',jsonb_build_object('kind','tags','id',peers,'add',array['Brand new','brand NEW'],'remove',array['VIP','Unknown']));
  if answer ? 'refused'
    or (select count(*) from private.tags where workspace_id=a and lower(name)='brand new')<>1 then raise exception 'Leader makes a tag'; end if;
  n:=(pg_temp.find('admin','{"tag":"VIP"}')#>>'{listing,total}')::int;
  answer:=pg_temp.change('leader',jsonb_build_object('kind','tags','id',mine,'remove',array['VIP']));
  if answer ? 'refused' or pg_temp.find('sales','{"tag":"VIP"}')#>'{listing,order}' ? mine::text then raise exception 'Tag not removed'; end if;
  if (pg_temp.find('admin','{"tag":"VIP"}')#>>'{listing,total}')::int is distinct from n-1 then raise exception 'Other leads lost the tag'; end if;
  if pg_temp.change('admin',jsonb_build_object('kind','tags','id',closed_lead,'add',array['VIP'])) ? 'refused' then raise exception 'A closed lead keeps its tags'; end if;
  foreach bad in array array['{}','{"add":[]}','{"add":["  "]}','{"add":["a,b"]}',jsonb_build_object('add',array[repeat('x',51)]),jsonb_build_object('add',(select array_agg('t'||x) from generate_series(1,21) x))] loop
    if pg_temp.change('leader',jsonb_build_object('kind','tags','id',mine)||bad)->>'refused' is distinct from '23514' then raise exception 'Accepted tags %',bad; end if;
  end loop;
  perform pg_temp.change('leader',jsonb_build_object('kind','tags','id',mine,'add',(select array_agg('t'||x) from generate_series(1,19) x)));
  if (pg_temp.change('leader',jsonb_build_object('kind','tags','id',mine,'add',array['one','two']))->>'message' like '%20 tags%') is not true then raise exception 'More than 20 tags'; end if;
  if pg_temp.ask('other admin',format('public.crm_command(%L,gen_random_uuid(),%L)',a,jsonb_build_object('kind','tags','id',mine,'add',array['VIP'])))->>'refused' is distinct from '42501' then raise exception 'Another workspace'; end if;

  -- Each person filters their own leads only. The names of colleagues do not help.
  if exists(select from jsonb_array_elements(pg_temp.find('sales','{"rating":"hot,warm,cold,qualified,not_qualified,none","size":"100"}')->'leads') l where l->>'owner_id' is distinct from pg_temp.person('sales')::text) then raise exception 'Another agent''s lead'; end if;
  if pg_temp.find('crm admin','{"tag":"VIP"}')->>'refused' is distinct from '42501' then raise exception 'Without leads'; end if;

  -- Deleted leads: who may restore them, newest deletion first, and only on the list.
  answer:=pg_temp.find('admin','{"state":"deleted","size":"100"}');
  if jsonb_array_length(answer#>'{listing,order}')<>8 or jsonb_array_length(answer->'leads')<>0
    or answer#>'{listing,order}' is distinct from (select jsonb_agg(id order by deleted_at desc) from public.crm_lead_records where workspace_id=a and deleted_at is not null) then raise exception 'Deleted %',answer->'listing'; end if;
  gone:=(answer#>>'{listing,order,0}')::uuid;
  answer:=pg_temp.ask('admin',format('public.crm_recycle(%L,%L)',a,jsonb_build_object('kind','deleted','size',10,'ids',array[gone,mine])));
  if jsonb_array_length(answer->'rows')<>1 or answer#>>'{rows,0,id}'<>gone::text or answer#>>'{rows,0,hidden}' is null or answer#>>'{rows,0,phone}' is not null then raise exception 'Deleted rows %',answer; end if;
  answer:=pg_temp.ask('admin',format('public.crm_recycle(%L,%L)',a,jsonb_build_object('kind','deleted','size',100,'ids',(select array_agg(pg_temp.lead(x)) from generate_series(1,100) x))));
  if jsonb_array_length(answer->'rows') is distinct from 8 then raise exception 'A page of 100 deleted leads %',answer; end if;
  foreach answer in array array[pg_temp.find('sales','{"state":"deleted"}'),pg_temp.find('leader','{"state":"deleted"}')] loop
    if answer->>'refused' is distinct from '42501' then raise exception 'Deleted leads without the right'; end if;
  end loop;
  if pg_temp.find('admin','{"state":"deleted"}','crmPipeline')->>'refused' is distinct from '23514' then raise exception 'Deleted leads on the board'; end if;
  -- A team role with the right to delete finds only its own deleted leads, because it may not edit the others, such as this one of the same team.
  update public.crm_lead_records set deleted_at=now(),deleted_by=admin_id where workspace_id=a and id=pg_temp.lead(10);
  update public.crm_lead_records set owner_id=pg_temp.person('cleaner'),team_id=(select id from private.teams where workspace_id=a and name='East') where id=gone;
  if pg_temp.find('cleaner','{"state":"deleted"}')#>'{listing,order}' is distinct from jsonb_build_array(gone) then raise exception 'Own deleted leads %',pg_temp.find('cleaner','{"state":"deleted"}')->'listing'; end if;

  -- Who added a source is part of the history, so a role without that right finds nothing by it.
  if (pg_temp.find('cleaner',jsonb_build_object('sourced_by',leader))#>>'{listing,total}')::int=0 then raise exception 'Source added by, with the history'; end if;
  update private.crm_roles set permissions=array_remove(permissions,'history') where workspace_id=a;
  if (pg_temp.find('cleaner',jsonb_build_object('sourced_by',leader))#>>'{listing,total}')::int is distinct from 0 then raise exception 'Source added by, without the history'; end if;

  foreach bad in array array['{"rating":"excellent"}','{"sourced":"soon"}','{"sourced_by":"me"}','{"state":"removed"}']::jsonb[] loop
    if pg_temp.find('admin',bad)->>'refused' is distinct from '23514' then raise exception 'Accepted %',bad; end if;
  end loop;

  -- A saved filter of the list also opens on the board, and one can keep the board itself.
  perform pg_temp.ask('admin',format('public.crm_saved(%L,%L)',a,'{"kind":"save","page":"crmLeads","name":"Hot board","filter":{"rating":"hot","as":"board"}}'));
  answer:=pg_temp.find('admin','{"rating":"hot","as":"board"}','crmPipeline');
  if answer#>>'{listing,saved,0,name}' is distinct from 'Hot board' or (answer#>>'{listing,total}')::int is distinct from
    (select count(*)::int from public.crm_lead_records where workspace_id=a and rating='hot' and closed is null and deleted_at is null) then raise exception 'Board %',answer->'listing'; end if;
end $$;

-- Two small findings of phase 3.
do $$
declare a uuid:=pg_temp.space('a'); answer jsonb; person text;
begin
  insert into private.crm_history(workspace_id,actor,kind,subject,changed_at) select a,pg_temp.person('admin'),'export',n::text,'2026-01-01'::timestamptz+n*interval '1 minute' from generate_series(1,125) n;
  insert into private.crm_history(workspace_id,actor,kind,subject,changed_at) values(pg_temp.space('b'),pg_temp.person('other admin'),'export','elsewhere',now()+interval '1 day');
  answer:=pg_temp.ask('admin',format('public.crm_change_log(%L,0,50)',a));
  if answer->'rows' @> '[{"subject":"elsewhere"}]' then raise exception 'Changes of another workspace'; end if;
  if (answer->>'total')::int<125 or jsonb_array_length(answer->'rows')<>50 then raise exception 'First page of changes %',answer->'total'; end if;
  answer:=pg_temp.ask('admin',format('public.crm_change_log(%L,999,50)',a));
  if answer->>'page'<>'2' or not answer->'rows' @> '[{"subject":"1"}]' then raise exception 'The first change of all is out of reach'; end if;
  if pg_temp.ask('admin',format('public.crm_settings(%L)',a)) ? 'history' then raise exception 'Four pages still carry the log'; end if;
  if pg_temp.ask('admin',format('public.crm_change_log(%L,0,1000)',a))->>'refused' is distinct from '23514' then raise exception 'Any page size'; end if;
  foreach person in array array['leader','sales','other admin'] loop
    if pg_temp.ask(person,format('public.crm_change_log(%L,0,10)',a))->>'refused' is distinct from '42501' then raise exception '% reads the changes',person; end if;
  end loop;
  if pg_temp.ask('admin',format('public.save_workspace_builtin_permissions(%L,''member'',''{}'',false)',a))->>'refused' is distinct from '42501'
    or pg_temp.ask('admin',format('private.save_workspace_builtin_permissions(%L,''member'',''{}'',false)',a))->>'refused' is distinct from '42501' then raise exception 'A role changes without a record'; end if;
  -- A rating that another system or an import sends with a lead is the lead's rating.
  answer:=private.crm_ingest_row(a,'Sheet','',false,'{"ref":"R1","name":"Sent in","phone":"+12025550199","interest":"Camera","fields":{"rating":"Cold"}}');
  if (select rating from public.crm_lead_records where id=(answer->>'id')::uuid) is distinct from 'cold' then raise exception 'Rating sent with a lead %',answer; end if;
end $$;
rollback;
