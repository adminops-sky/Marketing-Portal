begin;
-- Who may see, change and export which lead, in two workspaces. Every answer is also searched for phone numbers.
create temp table people(name text primary key,id uuid not null default gen_random_uuid(),code text,teams text[] default '{}');
create temp table leads(name text primary key,ws text,id uuid not null default gen_random_uuid(),owner text,team text,phone text);
create temp table spaces(name text primary key,id uuid not null default gen_random_uuid());
create temp table sees(person text,ws text,leads text[] not null,contacts boolean not null default true,exports boolean not null default false);
grant select on people,leads,spaces,sees to authenticated,anon;
insert into spaces(name) values('a'),('b');
insert into people(name,code,teams) values
  ('owner',null,'{}'),('admin',null,'{}'),('root',null,'{}'),('manager','sales_manager','{East}'),('leader','team_leader','{East A}'),
  ('sales','sales_agent','{East A}'),('peer','sales_agent','{East A}'),('telesales','telesales','{West}'),('marketing','marketing','{}'),
  ('md','management','{}'),('crm admin','crm_admin','{}'),('custom','custom','{}'),('nameless','custom','{}'),('no role',null,'{}'),
  ('other admin',null,'{}'),('other sales','sales_agent','{East}');
insert into leads(name,ws,owner,team,phone) values
  ('one','a','sales','East A','+201011111111'),('two','a','peer','East A','+201022222222'),('three','a','telesales','West','+201033333333'),
  ('four','a',null,'East','+201044444444'),('five','a','admin','General','+201055555555'),('other','b','other sales','East','+201066666666'),
  -- The manager leads East and still owns this one in West.
  ('six','a','manager','West','+201077777777');
insert into sees(person,ws,leads,contacts,exports) values
  ('owner','a','{one,two,three,four,five,six}',true,true),('admin','a','{one,two,three,four,five,six}',true,true),('root','a','{one,two,three,four,five,six}',true,true),
  ('root','b','{other}',true,true),('custom','a','{one,two,three,four,five,six}',true,false),('nameless','a','{one,two,three,four,five,six}',false,false),
  ('manager','a','{one,two,four,six}',true,false),('leader','a','{one,two}',true,false),('sales','a','{one}',true,false),('peer','a','{two}',true,false),
  ('telesales','a','{three}',true,false),('other admin','b','{other}',true,true),('other sales','b','{other}',true,false);
insert into sees(person,ws,leads,contacts) select p.name,s.name,'{}',false from people p,spaces s where not exists(select from sees where person=p.name and ws=s.name);

create function pg_temp.person(n text) returns uuid language sql as $$ select id from people where name=n $$;
create function pg_temp.space(n text) returns uuid language sql as $$ select id from spaces where name=n $$;
create function pg_temp.lead(n text) returns uuid language sql as $$ select id from leads where name=n $$;
-- One request of the browser: the answer, or the error code.
create function pg_temp.ask(who text,call text) returns jsonb language plpgsql as $$
declare answer jsonb;
begin
  perform set_config('request.jwt.claim.sub',case when who<>'signed out' then pg_temp.person(who)::text else '' end,true);
  perform set_config('role',case who when 'signed out' then 'anon' else 'authenticated' end,true);
  begin execute 'select to_jsonb(('||call||'))' into answer;
  exception when others then answer:=jsonb_build_object('refused',sqlstate); end;
  perform set_config('role','none',true);
  return coalesce(answer,'null');
end $$;

do $$
declare p record; l record; role_id uuid; pid uuid; answer jsonb;
begin
  insert into auth.users(id,email,email_confirmed_at) select id,id||'@isolation.test',now() from people;
  update private.account_approvals set approved_at=now() where approved_at is null;
  insert into private.platform_administrators(user_id) values(pg_temp.person('root'));
  insert into public.organizations(id,name) select id,name from spaces;
  insert into public.workspaces(id,organization_id,name) select id,id,name from spaces;
  insert into public.workspace_members(workspace_id,user_id,role)
    select pg_temp.space(case when name like 'other%' then 'b' else 'a' end),id,case name when 'owner' then 'owner' when 'admin' then 'admin' when 'other admin' then 'admin' else 'member' end
    from people where name<>'root';
  insert into private.teams(workspace_id,name) values(pg_temp.space('a'),'East'),(pg_temp.space('a'),'West'),(pg_temp.space('b'),'East');
  insert into private.teams(workspace_id,name,parent_id) select workspace_id,'East A',id from private.teams where workspace_id=pg_temp.space('a') and name='East';
  for p in select * from people where code is not null loop
    role_id:=null;
    if p.code='custom' then
      insert into private.crm_roles(workspace_id,name,scope,permissions) values(pg_temp.space('a'),p.name,'workspace',
        case p.name when 'custom' then '{create,contacts,history,edit,edit_team,assign,approve,delete,ai,reports,revenue,fields_view,fields_edit}'::text[]
          else '{history,edit,edit_team,delete,ai}' end) returning id into role_id;
    end if;
    insert into tests.crm_access(workspace_id,user_id,role_code,teams,custom_role_id)
      values(pg_temp.space(case when p.name like 'other%' then 'b' else 'a' end),p.id,p.code,p.teams,role_id);
  end loop;
  -- Two leads arrive as they do in real life, so their history, receipts and alerts are searched for numbers too.
  answer:=pg_temp.ask('peer',format('public.crm_command(%L,gen_random_uuid(),%L)',pg_temp.space('a'),'{"kind":"create","name":"Person two","phone":"+201022222222","interest":"Villa","source":"Website","team":"East A"}'));
  if answer->>'id' is null then raise exception 'Create: %',answer; end if;
  update leads set id=(answer->>'id')::uuid where name='two';
  answer:=pg_temp.ask('admin',format('public.crm_intake(%L,%L)',pg_temp.space('a'),jsonb_build_object('kind','import','source','Sheet','account','S','historical',false,
    'batch',gen_random_uuid(),'rows',jsonb_build_array(jsonb_build_object('ref','r4','name','Person four','phone','+201044444444','interest','Villa','team','East')))));
  select r.id into pid from public.crm_lead_records r join private.crm_people c on c.id=r.person_id where c.phone='+201044444444';
  if pid is null then raise exception 'Import: %',answer; end if;
  update leads set id=pid where name='four';
  update public.crm_lead_records set team_id=private.team_id(workspace_id,'East'),owner_id=null where id=pid;
  update private.crm_people set customer_since=now() where workspace_id=pg_temp.space('a');
  for l in select * from leads loop
    if l.name in ('two','four') then
      insert into private.crm_tasks(workspace_id,lead_id,kind,due) values(pg_temp.space(l.ws),l.id,'followup',now()+interval '1 day');
      insert into private.tags(workspace_id,name) values(pg_temp.space(l.ws),'Tag '||l.name);
      insert into private.crm_lead_tags(workspace_id,lead_id,tag_id) select workspace_id,l.id,id from private.tags where name='Tag '||l.name;
      continue;
    end if;
    insert into private.crm_people(workspace_id,name,phone,customer_since) values(pg_temp.space(l.ws),'Person '||l.name,l.phone,now()) returning id into pid;
    insert into public.crm_leads(workspace_id,id,owner_id,team,source,interest) values(pg_temp.space(l.ws),l.id,pg_temp.person(l.owner),l.team,'Website','Villa');
    insert into private.crm_details(workspace_id,lead_id,customer_id) values(pg_temp.space(l.ws),l.id,pid);
    insert into private.crm_journeys(workspace_id,lead_id,person_id,pipeline,stage) values(pg_temp.space(l.ws),l.id,pid,'sales','new');
    insert into private.crm_activity(workspace_id,lead_id,author_id,kind,event) values(pg_temp.space(l.ws),l.id,coalesce(pg_temp.person(l.owner),pg_temp.person('admin')),'create','{"source":"Website"}');
    insert into private.crm_tasks(workspace_id,lead_id,kind,due) values(pg_temp.space(l.ws),l.id,'followup',now()+interval '1 day'),(pg_temp.space(l.ws),l.id,'meeting',now()+interval '1 day');
    insert into private.tags(workspace_id,name) values(pg_temp.space(l.ws),'Tag '||l.name);
    insert into private.crm_lead_tags(workspace_id,lead_id,tag_id) select workspace_id,l.id,id from private.tags where name='Tag '||l.name;
  end loop;
  -- An inquiry that waits for a decision, and a social form without an interest. Both hold a number and are no lead yet.
  perform pg_temp.ask('admin',format('public.crm_intake(%L,%L)',pg_temp.space('a'),jsonb_build_object('kind','import','source','Sheet','account','S','historical',false,
    'batch',gen_random_uuid(),'rows',jsonb_build_array(jsonb_build_object('ref','r1','name','Again','phone','+20 101 111 1111')))));
  if not exists(select from private.crm_disputes where workspace_id=pg_temp.space('a') and decision is null) then raise exception 'No duplicate to review'; end if;
  insert into private.crm_channels(workspace_id,channel,account,mode,changed_by) values(pg_temp.space('a'),'fb_form','1','review',pg_temp.person('admin'));
  insert into private.crm_submissions(workspace_id,channel,account,ref,input,reason,state)
    values(pg_temp.space('a'),'fb_form','1','s1','{"ref":"s1","name":"Form","phone":"+201088888888"}','Check the form','review');
end $$;

-- 1. Reading. The list, the record and the lead table itself give everyone the same leads.
do $$
declare s record; l record; got text[]; list jsonb;
begin
  for s in select x.*,pg_temp.space(ws) wid from sees x order by 1,2 loop
    got:=array(select name from leads where id::text in (select jsonb_array_elements_text(coalesce(nullif(pg_temp.ask(s.person,
      format('select jsonb_agg(id) from public.crm_leads where workspace_id=%L',s.wid)),'null'),'[]'))) order by name);
    if got<>array(select unnest(s.leads) order by 1) then raise exception '% reads % in workspace %',s.person,got,s.ws; end if;
    list:=pg_temp.ask(s.person,format('public.crm_find(%L,''crmLeads'',''{}'',0)',s.wid));
    got:=array(select name from leads where id::text in (select x->>'id' from jsonb_array_elements(coalesce(list->'leads','[]')) x) order by name);
    if got<>array(select unnest(s.leads) order by 1) or (s.leads='{}' and list->>'refused' is distinct from '42501') then raise exception '% lists % in %: %',s.person,got,s.ws,left(list::text,200); end if;
    for l in select * from leads loop
      if (pg_temp.ask(s.person,format('public.crm_record(%L,%L,''read'')',s.wid,l.id))<>'null') is distinct from (l.ws=s.ws and l.name=any(s.leads))
        then raise exception '% and record % in %',s.person,l.name,s.ws; end if;
    end loop;
  end loop;
end $$;

-- 2. The tables behind a lead follow the lead. Nobody can read them yet, so the rights are lent for this check only.
do $$
declare t text; s record; got text[]; expected text[];
begin
  foreach t in array array['crm_people','crm_phones','crm_lead_sources','crm_lead_owners','crm_lead_tags','crm_tasks','crm_activity_log','tags','teams','team_members'] loop
    if has_any_column_privilege('authenticated',('private.'||t)::regclass,'select') then raise exception '% is open to browsers',t; end if;
    execute format('grant select on private.%I to authenticated',t);
  end loop;
  grant select(person_id) on public.crm_lead_records to authenticated;
  for s in select x.*,pg_temp.space(ws) wid from sees x order by 1,2 loop
    foreach t in array array['crm_people','crm_phones','crm_lead_sources','crm_lead_owners','crm_lead_tags','crm_tasks','crm_activity_log'] loop
      expected:=array(select l.name from leads l where l.ws=s.ws and l.name=any(s.leads) and case t when 'crm_phones' then s.contacts and l.owner=s.person
        when 'crm_people' then s.contacts when 'crm_lead_owners' then l.owner is not null else true end order by 1);
      got:=array(select name from leads where id::text in (select jsonb_array_elements_text(coalesce(nullif(pg_temp.ask(s.person,format(case when t in ('crm_people','crm_phones')
        then 'select jsonb_agg(distinct l.id) from private.%I x join public.crm_leads l on l.workspace_id=x.workspace_id and l.workspace_id=%L join public.crm_lead_records r on r.id=l.id and r.person_id=x.'
          ||case t when 'crm_people' then 'id' else 'person_id' end
        else 'select jsonb_agg(distinct x.lead_id) from private.%I x where x.workspace_id=%L' end,t,s.wid)),'null'),'[]'))) order by name);
      if got<>expected then raise exception '% reads % of %, expected %',s.person,t,got,expected; end if;
    end loop;
    foreach t in array array['tags','teams','team_members'] loop
      if (pg_temp.ask(s.person,format('select count(*)>0 from private.%I where workspace_id=%L',t,s.wid))='true')
        is distinct from (s.person='root' or (s.person like 'other%')=(s.ws='b')) then raise exception '% and % of workspace %',s.person,t,s.ws; end if;
    end loop;
  end loop;
  foreach t in array array['crm_people','crm_phones','crm_lead_sources','crm_lead_owners','crm_lead_tags','crm_tasks','crm_activity_log','tags','teams','team_members'] loop
    execute format('revoke select on private.%I from authenticated',t);
  end loop;
  revoke select(person_id) on public.crm_lead_records from authenticated;
end $$;

-- 3. Numbers. Only the owner of a lead gets its number. Everyone else gets the hidden form, whichever function they ask.
do $$
declare s record; l record; c text; answer text; asked int; answered int; record jsonb; views int; wid uuid:=pg_temp.space('a'); review uuid; form uuid;
begin
  for s in select x.*,pg_temp.space(ws) wid from sees x order by 1,2 loop
    asked:=0; answered:=0;
    for c in select format('public.crm_find(%L,%L,''{}'',0)',s.wid,x) from unnest(array['crmLeads','crmToday','crmCustomers','crmPipeline','crmCalendar','crmDeals']) x
      union all select format('public.crm_record(%L,%L,%L)',s.wid,l2.id,x) from leads l2,unnest(array['read','search','export','edit','ai','whatsapp','assign','approve','delete','fields_edit','notification','background']) x
      union all select format('public.crm_recycle(%L,%L)',s.wid,x) from unnest(array['{"kind":"active","size":100}','{"kind":"deleted"}']) x
      union all select format('public.crm_intake(%L,%L)',s.wid,jsonb_build_object('kind','data','page',x)) from unnest(array['summary','crmRouting','crmApprovals','crmDuplicates','crmNeedsReview','crmImports','crmBatches','crmSources','crmMatching']) x
      union all select format('public.crm_social(%L,%L)',s.wid,x) from unnest(array['{"kind":"data"}','{"kind":"review"}']) x
      union all select format(x,s.wid) from unnest(array['public.crm_desk(%L)','public.crm_list_desk(%L,''crmLeads'','''','''',0)','public.crm_wa(%L,''{"kind":"data"}'')','public.crm_settings(%L)','public.crm_ai(%L,''{"kind":"data"}'')',
        'public.crm_automation(%L,''{"kind":"read"}'')','public.crm_staff_alerts(%L,''{"kind":"read"}'')','public.crm_report(%L,''{}'',false)','public.crm_reports(%L)','public.crm_targets(%L,''{"kind":"data"}'')','public.crm_workflow_options(%L)']) x loop
      answer:=pg_temp.ask(s.person,c)::text; asked:=asked+1;
      if answer not like '{"refused"%' and answer<>'null' then answered:=answered+1; end if;
      for l in select * from leads where owner is distinct from s.person union all select 'form','a',null,null,null,'+201088888888' loop
        if position(ltrim(l.phone,'+') in regexp_replace(answer,'[ ()-]','','g'))>0 then raise exception '% got the number of lead % from %',s.person,l.name,c; end if;
      end loop;
    end loop;
    if s.exports and answered<38 then raise exception '% got only % of % answers',s.person,answered,asked; end if;
  end loop;
  if pg_temp.ask('sales',format('public.crm_record(%L,%L,''read'')',wid,pg_temp.lead('one')))#>>'{contact,phone}' is distinct from '+201011111111' then raise exception 'The owner lost the number'; end if;
  record:=pg_temp.ask('manager',format('public.crm_record(%L,%L,''read'')',wid,pg_temp.lead('one')))->'contact';
  if record->>'hidden' is null or record->>'hidden' !~ '^[+]201[^0-9]+11$' or record ? 'phone' then raise exception 'Hidden number: %',record; end if;

  -- A click shows the number and is written down. It works for the leads a person can see, and for no others.
  for s in select x.*,pg_temp.space(ws) wid from sees x order by 1,2 loop
    for l in select * from leads loop
      views:=(select count(*) from private.crm_phone_views);
      answer:=pg_temp.ask(s.person,format('public.crm_phone(%L,''lead'',%L)',s.wid,l.id))::text;
      if l.ws=s.ws and l.name=any(s.leads) and s.contacts then
        if answer<>to_jsonb(l.phone)::text or (select count(*) from private.crm_phone_views)<>views+1 or not exists(select from private.crm_phone_views
          where workspace_id=s.wid and kind='lead' and record_id=l.id and viewed_by=pg_temp.person(s.person) and phone not like '%'||right(l.phone,8)||'%')
          then raise exception '% opened % and got % with % views',s.person,l.name,answer,(select count(*) from private.crm_phone_views)-views; end if;
      elsif answer<>'{"refused": "42501"}' or (select count(*) from private.crm_phone_views)<>views then raise exception '% opened % in %: %',s.person,l.name,s.ws,answer; end if;
    end loop;
  end loop;
  -- A deleted lead can still show its number to the people who may restore it.
  perform pg_temp.ask('admin',format('public.crm_recycle(%L,%L)',wid,jsonb_build_object('kind','delete','id',pg_temp.lead('four'))));
  if pg_temp.ask('admin',format('public.crm_phone(%L,''lead'',%L)',wid,pg_temp.lead('four')))<>'"+201044444444"'
    or pg_temp.ask('manager',format('public.crm_phone(%L,''lead'',%L)',wid,pg_temp.lead('four')))->>'refused' is distinct from '42501' then raise exception 'Number of a deleted lead'; end if;
  perform pg_temp.ask('admin',format('public.crm_recycle(%L,%L)',wid,jsonb_build_object('kind','restore','id',pg_temp.lead('four'),
    'deletedAt',(select to_jsonb(deleted_at) from public.crm_lead_records where id=pg_temp.lead('four')))));
  -- An inquiry that waits for a decision belongs to whoever decides: administrators, and managers who see the lead. A social form is for administrators.
  select id into review from private.crm_disputes where workspace_id=wid and decision is null; select id into form from private.crm_submissions where workspace_id=wid;
  if pg_temp.ask('admin',format('public.crm_phone(%L,''review'',%L)',wid,review))<>'"+20 101 111 1111"' or pg_temp.ask('owner',format('public.crm_phone(%L,''form'',%L)',wid,form))<>'"+201088888888"'
    or pg_temp.ask('manager',format('public.crm_phone(%L,''review'',%L)',wid,review))<>'"+20 101 111 1111"'
    or pg_temp.ask('sales',format('public.crm_phone(%L,''review'',%L)',wid,review))->>'refused' is distinct from '42501'
    or pg_temp.ask('telesales',format('public.crm_phone(%L,''review'',%L)',wid,review))->>'refused' is distinct from '42501'
    or pg_temp.ask('custom',format('public.crm_phone(%L,''form'',%L)',wid,form))->>'refused' is distinct from '42501'
    or pg_temp.ask('other admin',format('public.crm_phone(%L,''review'',%L)',pg_temp.space('b'),review))->>'refused' is distinct from '42501' then raise exception 'Numbers in review'; end if;
  -- The reviewer sees whether both numbers are the same without opening them.
  if pg_temp.ask('admin',format('public.crm_intake(%L,''{"kind":"data","page":"crmDuplicates"}'')',wid))#>>'{disputes,0,candidates,0,same}' is distinct from 'true' then raise exception 'Same number not shown'; end if;
  -- The log is for the people who manage roles.
  if (pg_temp.ask('crm admin',format('public.crm_phone_log(%L,0,10)',wid))->>'total')::int<20 then raise exception 'Log of opened numbers'; end if;
end $$;

-- 4. A search cannot be used to guess a hidden number. The whole number still finds its lead.
-- The list of deleted leads also searches the random id, so a part of a number is written with a space: no id holds one.
do $$
declare wid uuid:=pg_temp.space('a'); q record;
begin
  for q in select * from (values('admin','22 22',0),('admin','+20102222',0),('admin','+201022222222',1),('admin','01022222222',1),('admin','55 55',1),('sales','1111',1),('manager','111 111',0),('leader','+20 10 2222 2222',1),('nameless','+201022222222',0)) x(who,term,n) loop
    if (pg_temp.ask(q.who,format('public.crm_find(%L,''crmLeads'',%L,0)',wid,jsonb_build_object('q',q.term)))#>>'{listing,total}')::int is distinct from q.n
      then raise exception '% searched % and did not get %',q.who,q.term,q.n; end if;
    if q.who='admin' and (pg_temp.ask(q.who,format('public.crm_recycle(%L,%L)',wid,jsonb_build_object('kind','active','term',q.term)))->>'total')::int is distinct from q.n
      then raise exception 'Deleted leads search % did not get %',q.term,q.n; end if;
  end loop;
end $$;

-- 5. Changing. Every kind of change to a lead that a person cannot see is refused and leaves no trace.
do $$
declare s record; l record; k text; answer jsonb; before_state text; after_state text; wid uuid:=pg_temp.space('a'); ada uuid:=pg_temp.lead('one');
  state constant text:=$q$select md5(string_agg(t,'' order by t)) from (select (to_jsonb(r)-'whatsapp_pending_at')::text t from public.crm_lead_records r union all select to_jsonb(p)::text from private.crm_people p
    union all select to_jsonb(a)::text from private.crm_activity_log a union all select to_jsonb(t)::text from private.crm_tasks t
    union all select to_jsonb(d)::text from private.crm_deals d) x$q$;
begin
  execute state into before_state;
  for s in select x.*,pg_temp.space(ws) wid from sees x order by 1,2 loop
    for l in select * from leads where not (ws=s.ws and name=any(s.leads)) loop
      foreach k in array array['note','call','followup','meeting','move','transfer','pipeline','profile','deal','qualify','approve','return','accept','convert','whatsapp','delete','task'] loop
        -- A CRM Admin may delete and restore leads of the workspace without seeing who they are about.
        continue when k='delete' and s.person='crm admin' and l.ws='a' and s.ws='a';
        answer:=pg_temp.ask(s.person,case k when 'delete' then format('public.crm_recycle(%L,%L)',s.wid,jsonb_build_object('kind',k,'id',l.id))
          else format('public.crm_command(%L,gen_random_uuid(),%L)',s.wid,jsonb_build_object('kind',k,'id',l.id,'note','x','reason','x','next','x','outcome',case k when 'whatsapp' then 'Sent' else 'Connected' end,'due',now()+interval '2 days',
            'stage','working','owner',pg_temp.person(s.person),'team','East','name','Taken','phone','+201099999999','value','5','currency','EGP','task',(select id from private.crm_tasks where lead_id=l.id limit 1),'state','done')) end);
        if answer->>'refused' is distinct from '42501' then raise exception '% tried to % lead % in %: %',s.person,k,l.name,s.ws,answer; end if;
      end loop;
    end loop;
  end loop;
  -- Seeing is not changing: these people may look at the lead but not do this to it.
  if pg_temp.ask('sales',format('public.crm_command(%L,gen_random_uuid(),%L)',wid,jsonb_build_object('kind','transfer','id',ada,'owner',pg_temp.person('peer'),'team','East A','reason','x')))->>'refused' is distinct from '42501'
    or pg_temp.ask('leader',format('public.crm_recycle(%L,%L)',wid,jsonb_build_object('kind','delete','id',ada)))->>'refused' is distinct from '42501'
    or pg_temp.ask('manager',format('public.crm_command(%L,gen_random_uuid(),%L)',wid,jsonb_build_object('kind','call','id',ada,'outcome','Connected')))->>'refused' is distinct from '42501'
    -- Nobody can hand a lead to another workspace or to a team outside their own.
    or pg_temp.ask('admin',format('public.crm_command(%L,gen_random_uuid(),%L)',wid,jsonb_build_object('kind','transfer','id',ada,'owner',pg_temp.person('other sales'),'team','East','reason','x')))->>'refused' is distinct from '42501'
    or pg_temp.ask('manager',format('public.crm_command(%L,gen_random_uuid(),%L)',wid,jsonb_build_object('kind','transfer','id',ada,'owner',pg_temp.person('telesales'),'team','West','reason','x')))->>'refused' is distinct from '42501'
    then raise exception 'A change passed that should not'; end if;
  execute state into after_state;
  if after_state<>before_state then raise exception 'A refused change left something behind'; end if;
end $$;
do $$
declare wid uuid:=pg_temp.space('a'); ada uuid:=pg_temp.lead('one'); answer jsonb;
begin
  -- Someone who does not know the number can still correct the name. The number stays.
  answer:=pg_temp.ask('manager',format('public.crm_command(%L,gen_random_uuid(),%L)',wid,jsonb_build_object('kind','profile','id',ada,'name','Ada','interest','Villa')));
  if answer->>'id' is distinct from ada::text or (select name||phone from private.crm_people p join public.crm_lead_records r on r.person_id=p.id where r.id=ada) is distinct from 'Ada+201011111111' then raise exception 'Rename: %',answer; end if;
  answer:=pg_temp.ask('manager',format('public.crm_command(%L,gen_random_uuid(),%L)',wid,jsonb_build_object('kind','profile','id',ada,'name','Ada','phone','+20•••11','interest','Villa')));
  if answer->>'refused' is distinct from '23514' then raise exception 'A hidden number was saved: %',answer; end if;
  answer:=pg_temp.ask('manager',format('public.crm_command(%L,gen_random_uuid(),%L)',wid,jsonb_build_object('kind','note','id',pg_temp.lead('six'),'note','Called')));
  if answer->>'refused' is not null then raise exception 'The own lead in another team: %',answer; end if;
end $$;

-- 6. Export: only Super Admins, Owners and Admins, and each one is written down.
do $$
declare s record; answer jsonb; logged int; ids text:=(select array_agg(id)::text from leads);
begin
  for s in select x.*,pg_temp.space(ws) wid from sees x order by 1,2 loop
    logged:=(select count(*) from private.crm_history where kind='Report export');
    answer:=pg_temp.ask(s.person,format('public.crm_export_leads(%L,%L)',s.wid,ids));
    if s.exports then
      if array(select x->>'phone' from jsonb_array_elements(answer) x order by 1)<>array(select phone from leads where ws=s.ws order by 1)
        or (select count(*) from private.crm_history where kind='Report export' and actor=pg_temp.person(s.person))=0 or (select count(*) from private.crm_history where kind='Report export')<>logged+1
        then raise exception '% exported %',s.person,answer; end if;
    elsif answer->>'refused' is distinct from '42501' then raise exception '% exported %',s.person,answer; end if;
    answer:=pg_temp.ask(s.person,format('public.crm_report(%L,''{}'',true)',s.wid));
    if (answer ? 'refused')=s.exports then raise exception '% downloaded the report: %',s.person,left(answer::text,80); end if;
  end loop;
  -- The right cannot be given to a custom role, by the page or in the table.
  if pg_temp.ask('admin',format('public.crm_update(%L,(public.crm_settings(%1$L)->>''revision'')::uuid,%L)',pg_temp.space('a'),
    '{"kind":"role","name":"Exporter","scope":"workspace","permissions":["contacts","export"]}'))->>'refused' is distinct from '23514' then raise exception 'A custom role got the export right'; end if;
  begin update private.crm_roles set permissions=permissions||'{export}'; raise exception 'Export right stored'; exception when check_violation then null; end;
end $$;

-- 7. Opened numbers: 100 a day for one person, in all workspaces together. The log has pages and a count per person.
do $$
declare wid uuid:=pg_temp.space('a'); ada uuid:=pg_temp.lead('one'); open_ada text; log jsonb; n int; who text;
  midnight timestamptz:=date_trunc('day',now() at time zone 'Africa/Cairo') at time zone 'Africa/Cairo';
begin
  open_ada:=format('public.crm_phone(%L,''lead'',%L)',wid,ada);
  delete from private.crm_phone_views;
  insert into private.crm_phone_views(workspace_id,kind,record_id,phone,viewed_by,viewed_at)
    select wid,'lead',ada,'+201••••••11',pg_temp.person('manager'),midnight-interval '1 second' from generate_series(1,150)
    union all select wid,'lead',ada,'+201••••••11',pg_temp.person('manager'),midnight from generate_series(1,99)
    union all select wid,'lead',ada,'+201••••••11',pg_temp.person('telesales'),now() from generate_series(1,100)
    union all select pg_temp.space('b'),'lead',pg_temp.lead('other'),'+201••••••66',pg_temp.person('root'),now() from generate_series(1,100);
  if pg_temp.ask('manager',open_ada)<>'"+201011111111"' then raise exception 'The 100th number was refused'; end if;
  foreach who in array array['manager','root'] loop
    if pg_temp.ask(who,open_ada)->>'refused' is distinct from 'PT429' then raise exception '% opened number 101',who; end if;
  end loop;
  if (select count(*) from private.crm_phone_views)<>450 then raise exception 'A refused number was logged'; end if;
  if pg_temp.ask('telesales',open_ada)->>'refused' is distinct from '42501' then raise exception 'The limit answered before the access check'; end if;
  if pg_temp.ask('leader',open_ada)<>'"+201011111111"' then raise exception 'One person used up the numbers of another'; end if;

  log:=pg_temp.ask('crm admin',format('public.crm_phone_log(%L,0,10)',wid));
  if (log->>'total')::int<>351 or jsonb_array_length(log->'rows')<>10 or log#>>'{rows,0,actor}'<>pg_temp.person('leader')::text or log#>>'{rows,0,lead}' is null
    or log->'people' is distinct from jsonb_build_array(jsonb_build_object('actor',pg_temp.person('manager'),'today',100,'total',250),
      jsonb_build_object('actor',pg_temp.person('telesales'),'today',100,'total',100),jsonb_build_object('actor',pg_temp.person('leader'),'today',1,'total',1))
    then raise exception 'Log: %',log; end if;
  -- Every entry is on exactly one page, and a page past the end shows the last one.
  select count(distinct x->>'at')+count(*) into n from generate_series(0,3) p,
    jsonb_array_elements(pg_temp.ask('owner',format('public.crm_phone_log(%L,%s,100)',wid,p))->'rows') x where x->>'actor'=pg_temp.person('manager')::text;
  if n<>250+3 then raise exception 'Pages of the log: %',n; end if;
  log:=pg_temp.ask('admin',format('public.crm_phone_log(%L,99,100)',wid));
  if (log->>'page')::int<>3 or jsonb_array_length(log->'rows')<>51 then raise exception 'Last page: %',log->'page'; end if;
  if pg_temp.ask('admin',format('public.crm_phone_log(%L,0,7)',wid))->>'refused' is distinct from '23514' then raise exception 'Page size'; end if;
  foreach who in array array['sales','leader','manager','md','custom','other admin','signed out'] loop
    if pg_temp.ask(who,format('public.crm_phone_log(%L,0,10)',wid))->>'refused' is distinct from '42501' then raise exception '% read the log',who; end if;
  end loop;
  if pg_temp.ask('other admin',format('public.crm_phone_log(%L,0,10)',pg_temp.space('b')))#>>'{people,0,today}' is distinct from '100' then raise exception 'Log of the other workspace'; end if;
  if pg_temp.ask('admin',format('public.crm_settings(%L)',wid)) ? 'phones' then raise exception 'The settings still carry the log'; end if;
end $$;

-- 8. The limits of the rest of the portal: 60 changes and 10 exports a minute for one person in one workspace.
do $$
declare wid uuid:=pg_temp.space('a'); ada uuid:=pg_temp.lead('one'); c text; answer jsonb; token uuid:=gen_random_uuid(); review uuid;
  used constant text:='select coalesce(sum(requests),0) from private.api_rate_buckets where actor=$1 and workspace_id=$2 and operation=$3'; n int; before_n int;
begin
  delete from private.api_rate_buckets;
  -- A change counts once. The same request sent twice is one change, and so is a match that also hands the lead on.
  for i in 1..2 loop perform pg_temp.ask('admin',format('public.crm_command(%L,%L,%L)',wid,token,jsonb_build_object('kind','note','id',ada,'note','Once'))); end loop;
  execute used into n using pg_temp.person('admin'),wid,'mutation';
  if n<>1 then raise exception 'One change counted % times',n; end if;
  select id into review from private.crm_disputes where workspace_id=wid and decision is null;
  insert into private.crm_capture values(wid,'active',30,false) on conflict(workspace_id) do update set mode=excluded.mode,days=excluded.days;
  answer:=pg_temp.ask('admin',format('public.crm_intake(%L,%L)',wid,jsonb_build_object('kind','match','id',review,'decision','link','lead',ada,'owner',pg_temp.person('peer'),'team','East A')));
  execute used into n using pg_temp.person('admin'),wid,'mutation';
  if answer ? 'refused' or n<>2 then raise exception 'A match counted as % changes: %',n-1,answer; end if;

  insert into private.api_rate_buckets(actor,workspace_id,operation,window_start,requests)
    select pg_temp.person('admin'),wid,op,date_trunc('minute',now())+m*interval '1 minute',top from (values('mutation',60),('export',10)) x(op,top),generate_series(0,2) m
    on conflict(actor,workspace_id,operation,window_start) do update set requests=excluded.requests;
  foreach c in array array['public.crm_command(%1$L,gen_random_uuid(),''{"kind":"note","id":"%2$s","note":"x"}'')','public.crm_command(%1$L,gen_random_uuid(),''{"kind":"qualify","id":"%2$s"}'')',
    'public.crm_command(%1$L,gen_random_uuid(),''{"kind":"whatsapp","id":"%2$s","outcome":"Sent"}'')','public.crm_command(%1$L,gen_random_uuid(),''{"kind":"task","id":"%2$s"}'')',
    'public.crm_update(%1$L,gen_random_uuid(),''{"kind":"team","name":"New","parent":null}'')','public.crm_recycle(%1$L,''{"kind":"delete","id":"%2$s"}'')','public.crm_recycle(%1$L,''{"kind":"restore","id":"%2$s"}'')',
    'public.crm_intake(%1$L,''{"kind":"policy","mode":"off"}'')','public.crm_intake(%1$L,''{"kind":"routing"}'')','public.crm_intake(%1$L,''{"kind":"activate","id":"%2$s"}'')',
    'public.crm_automation(%1$L,''{"kind":"save"}'')','public.crm_social(%1$L,''{"kind":"configure"}'')','public.crm_social(%1$L,''{"kind":"dismiss"}'')','public.crm_targets(%1$L,''{"kind":"save"}'')','public.crm_targets(%1$L,''{"kind":"delete"}'')',
    'public.crm_wa(%1$L,''{"kind":"settings"}'')','public.crm_wa(%1$L,''{"kind":"open","id":"%2$s"}'')','public.crm_saved(%1$L,''{"kind":"save"}'')','public.crm_saved(%1$L,''{"kind":"delete"}'')',
    'public.crm_staff_alerts(%1$L,''{"kind":"preferences"}'')','public.crm_staff_alerts(%1$L,''{"kind":"retry"}'')','public.crm_ai(%1$L,''{"kind":"save"}'')',
    'public.crm_export_leads(%1$L,''{%2$s}'')','public.crm_report(%1$L,''{}'',true)','public.crm_reports(%1$L,'''',true)'] loop
    answer:=pg_temp.ask('admin',format(c,wid,ada));
    if answer->>'refused' is distinct from 'PT429' then raise exception 'No limit on %: %',c,left(answer::text,100); end if;
  end loop;
  -- Reading goes on, one import is many requests of one person, and the limit never replaces a refusal.
  foreach c in array array['public.crm_recycle(%L,''{"kind":"active"}'')','public.crm_intake(%L,''{"kind":"data","page":"crmRouting"}'')','public.crm_automation(%L,''{"kind":"read"}'')','public.crm_social(%L,''{"kind":"review"}'')',
    'public.crm_targets(%L,''{"kind":"data"}'')','public.crm_wa(%L,''{"kind":"data"}'')','public.crm_staff_alerts(%L,''{"kind":"read"}'')','public.crm_ai(%L,''{"kind":"read"}'')','public.crm_report(%L,''{}'',false)','public.crm_reports(%L,'''',false)',
    'public.crm_settings(%L)','public.crm_find(%L,''crmLeads'',''{}'',0)','public.crm_intake(%L,''{"kind":"import","source":"Sheet","account":"S","historical":false,"batch":"b0000000-0000-4000-8000-000000000001","rows":[{"ref":"r9","name":"Nine","phone":"+201099999999","interest":"Villa","team":"East"}]}'')'] loop
    answer:=pg_temp.ask('admin',format(c,wid));
    if answer ? 'refused' then raise exception 'The limit stopped %: %',c,answer; end if;
  end loop;
  insert into private.api_rate_buckets(actor,workspace_id,operation,window_start,requests)
    select pg_temp.person(p),wid,op,date_trunc('minute',now())+m*interval '1 minute',top from unnest(array['other admin','sales']) p,(values('mutation',60),('export',10)) x(op,top),generate_series(0,2) m;
  if pg_temp.ask('other admin',format('public.crm_command(%L,gen_random_uuid(),%L)',wid,jsonb_build_object('kind','note','id',ada,'note','x')))->>'refused' is distinct from '42501'
    or pg_temp.ask('other admin',format('public.crm_update(%L,gen_random_uuid(),''{"kind":"team","name":"New"}'')',wid))->>'refused' is distinct from '42501'
    or pg_temp.ask('sales',format('public.crm_export_leads(%L,%L)',wid,'{}'))->>'refused' is distinct from '42501' then raise exception 'The limit answered before the access check'; end if;
  if pg_temp.ask('peer',format('public.crm_saved(%L,''{"kind":"delete"}'')',wid)) ? 'refused' then raise exception 'One person used up the changes of another'; end if;
end $$;

-- 9. Signed out, and an assistant that signed in through MCP: nothing.
do $$
declare f record; n int:=0; who text;
begin
  for f in select oid::regprocedure::text name from pg_proc where pronamespace='public'::regnamespace and proname like '%crm%' loop
    if has_function_privilege('anon',f.name::regprocedure,'execute') then raise exception 'Signed-out visitors can run %',f.name; end if; n:=n+1;
  end loop;
  if n<30 then raise exception 'Only % functions checked',n; end if;
  if pg_temp.ask('signed out',format('public.crm_phone(%L,''lead'',%L)',pg_temp.space('a'),pg_temp.lead('one')))->>'refused' is distinct from '42501'
    or pg_temp.ask('signed out','select count(*) from public.crm_leads')->>'refused' is distinct from '42501' then raise exception 'Signed out'; end if;
  grant select on private.teams,private.team_members,private.tags to authenticated;
  if pg_temp.ask('admin','select count(*)>0 from private.teams')<>'true' then raise exception 'Teams'; end if;
  perform set_config('request.jwt.claims','{"client_id":"assistant"}',true);
  foreach who in array array['admin','root'] loop
    if pg_temp.ask(who,'select (select count(*) from private.teams)+(select count(*) from private.team_members)+(select count(*) from private.tags)+(select count(*) from public.crm_leads)')<>'0'
      then raise exception 'The assistant of % read CRM tables',who; end if;
  end loop;
  if pg_temp.ask('admin',format('public.crm_phone(%L,''lead'',%L)',pg_temp.space('a'),pg_temp.lead('one')))->>'refused' is distinct from '42501'
    or pg_temp.ask('admin','select count(*) from public.crm_leads')<>'0' or pg_temp.ask('admin',format('public.crm_export_leads(%L,%L)',pg_temp.space('a'),'{}'))->>'refused' is distinct from '42501'
    then raise exception 'An assistant reached the CRM'; end if;
end $$;
rollback;
