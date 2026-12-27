begin;
create function pg_temp.as_user(id uuid) returns void language sql as $$ select set_config('request.jwt.claim.sub',id::text,true) $$;
create function pg_temp.act(wid uuid,cmd jsonb) returns uuid language sql as $$ select (public.crm_command(wid,gen_random_uuid(),cmd)->>'id')::uuid $$;
create function pg_temp.change(wid uuid,change jsonb) returns void language sql as
  $$ select public.crm_update(wid,(public.crm_settings(wid)->>'revision')::uuid,change) $$;
create function pg_temp.refused(query text,code text) returns void language plpgsql as $$ begin
  begin execute query;
  exception when others then
    if sqlstate=code then return; end if;
    raise exception '% gave % %, expected %',query,sqlstate,sqlerrm,code; end;
  raise exception 'Accepted: %',query;
end $$;

do $$
declare
  a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); boss uuid:=gen_random_uuid(); mgr uuid:=gen_random_uuid();
  rep uuid:=gen_random_uuid(); peer uuid:=gen_random_uuid(); lid uuid; second uuid; client uuid; foreign_client uuid; company uuid; tag uuid;
  east uuid; r public.crm_lead_records; v jsonb; cfg jsonb; item jsonb; task uuid; col text; t text; n int;
begin
  insert into auth.users(id,email,email_confirmed_at) select id,id||'@lead.test',now() from unnest(array[boss,mgr,rep,peer]) id;
  update private.account_approvals set approved_at=now() where approved_at is null;
  insert into public.organizations(id,name) values(a,'Leads');
  insert into public.workspaces(id,organization_id,name) values(a,a,'One'),(b,a,'Two');
  insert into public.workspace_members(workspace_id,user_id,role) values(a,boss,'admin'),(b,boss,'admin'),(a,mgr,'member'),(a,rep,'member'),(a,peer,'member');
  insert into tests.crm_access(workspace_id,user_id,role_code,teams) values
    (a,mgr,'sales_manager','{East}'),(a,rep,'sales_agent','{East}'),(a,peer,'sales_agent','{East}');
  insert into private.teams(workspace_id,name) values(b,'Elsewhere');
  select id into strict east from private.teams where workspace_id=a and name='East';

  -- 1. A new lead holds its team, its person, a number, who added it, where it came from and its owner.
  perform pg_temp.as_user(boss);
  lid:=pg_temp.act(a,jsonb_build_object('kind','create','name','Test','phone','+201000000001','interest','Villa','owner',rep,'team','East',
    'source','Meta','campaign','Spring','form','Homes','ad','Blue'));
  second:=pg_temp.act(a,jsonb_build_object('kind','create','name','Other','phone','+201000000002','interest','Villa','owner',rep,'team','East'));
  select * into strict r from public.crm_lead_records where id=lid;
  if r.team_id is distinct from east or r.person_id is null or r.stage is distinct from 'new' or r.pipeline is null or r.created_by is distinct from boss
    or r.number>=(select number from public.crm_lead_records where id=second) then raise exception 'New lead %',to_jsonb(r); end if;
  if not exists(select from private.crm_lead_sources s where s.lead_id=lid and (s.source,s.campaign,s.form,s.ad,s.added_by)=('Meta','Spring','Homes','Blue',boss)
    and s.received_at is not null) or (select count(*) from private.crm_lead_sources where lead_id=lid)<>1
    then raise exception 'Source %',(select jsonb_agg(to_jsonb(s)) from private.crm_lead_sources s where s.lead_id=lid); end if;
  if not exists(select from private.crm_phones where workspace_id=a and person_id=r.person_id and phone='+201000000001' and main) then raise exception 'No phone'; end if;

  -- 2. The list of owners: one open row at a time, with who changed it and why.
  if (select count(*) from private.crm_lead_owners where lead_id=lid)<>1 then raise exception 'First owner'; end if;
  perform pg_temp.act(a,jsonb_build_object('kind','transfer','id',lid,'owner',peer,'team','East','reason','On holiday'));
  if not exists(select from private.crm_lead_owners where lead_id=lid and owner_id=rep and ended_at is not null)
    or not exists(select from private.crm_lead_owners where lead_id=lid and owner_id=peer and ended_at is null and assigned_by=boss and reason='On holiday')
    or (select count(*) from private.crm_lead_owners where lead_id=lid)<>2
    then raise exception 'Owners %',(select jsonb_agg(to_jsonb(o)) from private.crm_lead_owners o where o.lead_id=lid); end if;

  -- 3. Last contact and next due date follow what people save.
  perform pg_temp.as_user(peer);
  if r.last_contact_at is not null or r.next_due_at is not null then raise exception 'Contact before any call'; end if;
  perform pg_temp.act(a,jsonb_build_object('kind','call','id',lid,'outcome','No answer','due',now()+interval '1 day'));
  select * into strict r from public.crm_lead_records where id=lid;
  if r.last_contact_at is null or r.attempt is null or r.next_due_at is distinct from now()+interval '1 day' then raise exception 'After a call %',to_jsonb(r); end if;
  perform pg_temp.act(a,jsonb_build_object('kind','followup','id',lid,'due',now()+interval '3 hours'));
  if (select next_due_at from public.crm_lead_records where id=lid) is distinct from now()+interval '3 hours' then raise exception 'Earlier follow-up'; end if;
  for task in select id from private.crm_tasks where lead_id=lid loop
    perform pg_temp.act(a,jsonb_build_object('kind','task','id',lid,'task',task,'state','done')); end loop;
  if (select next_due_at from public.crm_lead_records where id=lid) is not null then raise exception 'Nothing left to do'; end if;

  -- 4. A changed number replaces the main one. A business needs no number, and its page must be a web address.
  perform pg_temp.act(a,jsonb_build_object('kind','profile','id',lid,'name','Test','phone','+201000000009'));
  if (select array_agg(phone) from private.crm_phones where workspace_id=a and person_id=r.person_id) is distinct from array['+201000000009'] then raise exception 'Old number kept'; end if;
  insert into private.crm_people(workspace_id,name,business,page) values(a,'Nile Homes',true,'https://facebook.com/nile') returning id into company;
  if exists(select from private.crm_phones where person_id=company) then raise exception 'Empty number stored'; end if;
  perform pg_temp.refused(format('update private.crm_people set page=%L where id=%L','javascript:alert(1)',company),'23514');

  -- 5. Tags and rating.
  insert into private.tags(workspace_id,name) values(a,'VIP') returning id into tag;
  insert into private.crm_lead_tags(workspace_id,lead_id,tag_id) values(a,lid,tag);
  perform pg_temp.refused(format('insert into private.tags(workspace_id,name) values(%L,%L)',a,'vip'),'23505');
  update public.crm_lead_records set rating='hot' where id=lid;
  perform pg_temp.refused(format('update public.crm_lead_records set rating=%L where id=%L','great',lid),'23514');

  -- 6. Nothing from another workspace can be linked.
  insert into public.time_accounts(workspace_id,name,account_group) values(a,'Client','ext') returning id into client;
  insert into public.time_accounts(workspace_id,name,account_group) values(b,'Foreign','ext') returning id into foreign_client;
  update public.crm_lead_records set client_id=client where id=lid;
  perform pg_temp.refused(format('update public.crm_lead_records set client_id=%L where id=%L',foreign_client,lid),'23503');
  perform pg_temp.refused(format('update public.crm_lead_records set team_id=(select id from private.teams where name=''Elsewhere'') where id=%L',lid),'23503');
  perform pg_temp.refused(format('update public.crm_lead_records set team_id=null where id=%L',lid),'23502');
  delete from public.time_accounts where id=client;
  if (select client_id from public.crm_lead_records where id=lid) is not null then raise exception 'Deleted client kept'; end if;

  -- 7. A team can be renamed. Leads, targets, rules, waiting reviews and saved filters follow it.
  perform pg_temp.as_user(boss);
  cfg:=private.crm_routing_config(a)||jsonb_build_object('fallback','East','rules',
    '[{"field":"campaign","value":"Autumn","team":"East","name":"Autumn","active":true}]'::jsonb);
  perform private.crm_routing_action(a,jsonb_build_object('kind','routing','routing',cfg));
  cfg:=private.crm_routing_config(a);
  perform public.crm_targets(a,jsonb_build_object('kind','save','measure','won','team','East','amount',3));
  perform public.crm_saved(a,'{"kind":"save","page":"crmLeads","name":"Ours","filter":{"team":"East"}}');
  perform private.crm_open_review(a,second,'Owner left',null,'East',null,false);
  perform pg_temp.change(a,jsonb_build_object('kind','team','id',east,'name','New Cairo'));
  if (select team from public.crm_leads where id=lid) is distinct from 'New Cairo' then raise exception 'Lead kept the old name'; end if;
  if (public.crm_record(a,lid,'read')->>'team') is distinct from 'New Cairo' then raise exception 'Record kept the old name'; end if;
  if (public.crm_find(a,'crmLeads','{"team":"New Cairo"}',0)#>>'{listing,total}')::int is distinct from 2 then raise exception 'List by new name'; end if;
  if public.crm_targets(a,'{"kind":"data"}')#>>'{rows,0,team}' is distinct from 'New Cairo' then raise exception 'Target'; end if;
  if private.crm_routing_config(a)->>'fallback' is distinct from 'New Cairo' or private.crm_routing_config(a)#>>'{rules,0,team}' is distinct from 'New Cairo'
    then raise exception 'Rules %',private.crm_routing_config(a); end if;
  if (select destination from private.crm_assignment_reviews where lead_id=second) is distinct from 'New Cairo' then raise exception 'Review'; end if;
  if (select filter->>'team' from private.crm_saved_filters where workspace_id=a) is distinct from 'New Cairo' then raise exception 'Saved filter'; end if;
  -- A page that was opened before the rename would bring the old name back.
  perform pg_temp.refused(format('select private.crm_routing_action(%L,%L)',a,jsonb_build_object('kind','routing','routing',cfg)),'PT409');
  if (select parent_id from private.teams where id=east) is not null then raise exception 'Rename moved the team'; end if;
  if not exists(select from jsonb_array_elements(public.crm_change_log(a,0,100)->'rows') h
    where h#>>'{before_value,name}'='East' and h#>>'{after_value,name}'='New Cairo') then raise exception 'Rename not in the history'; end if;
  perform pg_temp.refused(format('select pg_temp.change(%L,%L)',a,jsonb_build_object('kind','team','id',east,'name','general')),'23505');
  perform pg_temp.refused(format('select pg_temp.change(%L,jsonb_build_object(''kind'',''team'',''name'',''Main'',''id'',(select id from private.teams where workspace_id=%L and name=''General'')))',a,a),'23514');
  perform pg_temp.refused(format('select pg_temp.change(%L,%L)',a,jsonb_build_object('kind','team','id',east,'remove',true)),'23503');
  perform pg_temp.as_user(mgr);
  if public.crm_record(a,lid,'read') is null then raise exception 'The manager lost the renamed team'; end if;
  perform pg_temp.refused(format('select public.crm_update(%L,%L,%L)',a,gen_random_uuid(),'{"kind":"team","name":"Mine"}'),'42501');

  -- 8. A team that does not exist is refused, never created by a typing mistake.
  perform pg_temp.as_user(boss);
  item:=jsonb_build_object('ref','A','name','Row','phone','+201000000003','interest','Villa','team','Nwe Cairo');
  v:=public.crm_intake(a,jsonb_build_object('kind','import','source','Sheet','account','One','historical',true,'batch',gen_random_uuid(),
    'rows',jsonb_build_array(item,item||'{"ref":"B","phone":"+201000000004","team":"new cairo"}'::jsonb)));
  if v#>>'{rows,0,status}' is distinct from 'invalid' or v#>>'{rows,1,status}' is distinct from 'inserted' then raise exception 'Typed team %',v; end if;
  perform pg_temp.refused(format('select private.crm_routing_action(%L,%L)',a,jsonb_build_object('kind','routing','routing',
    private.crm_routing_config(a)||'{"fallback":"Nowhere"}')),'23514');
  perform pg_temp.refused(format('select private.crm_routing_action(%L,%L)',a,jsonb_build_object('kind','routing','routing',jsonb_set(
    private.crm_routing_config(a),'{rules,0,team}','"Nowhere"'))),'23514');
  if (select count(*) from private.teams where workspace_id=a)<>2 then raise exception 'A typing mistake made a team'; end if;

  -- 9. A repeat inquiry adds a source to the same lead.
  perform public.crm_intake(a,jsonb_build_object('kind','import','source','Website','account','Main','historical',false,'batch',gen_random_uuid(),
    'rows',jsonb_build_array(jsonb_build_object('ref','web1','name','Test','phone','+201000000009','interest','Villa','campaign','Winter','landingPage','https://x.test/villa'))));
  perform public.crm_intake(a,jsonb_build_object('kind','match','decision','link','lead',lid,
    'id',public.crm_intake(a,'{"kind":"data","page":"crmDuplicates"}')#>>'{disputes,0,id}'));
  if (select array_agg(source||'/'||campaign||'/'||coalesce(page,'') order by campaign) from private.crm_lead_sources where lead_id=lid)
    is distinct from array['Meta/Spring/','Website/Winter/https://x.test/villa'] then raise exception 'Repeat inquiry %',
    (select jsonb_agg(to_jsonb(s)) from private.crm_lead_sources s where s.lead_id=lid); end if;

  -- 10. Signed-in people read no more of a lead directly than before. Everything else goes through the checked functions.
  perform pg_temp.as_user(rep);
  update public.crm_lead_records set owner_id=rep where id=lid;
  set local role authenticated;
  if (select team from public.crm_leads where id=lid) is distinct from 'New Cairo' then raise exception 'Own lead'; end if;
  foreach col in array array['person_id','stage','deal','lost_reason','contact','fields','rating','review','client_id','created_by','last_contact_at'] loop
    perform pg_temp.refused(format('select %I from public.crm_lead_records',col),'42501'); end loop;
  perform pg_temp.refused('select * from public.crm_lead_records','42501');
  foreach t in array array['private.crm_phones','private.crm_lead_sources','private.crm_lead_owners','private.tags','private.crm_lead_tags','private.crm_deals',
    'private.crm_journeys','private.crm_details','private.teams'] loop
    perform pg_temp.refused('select 1 from '||t,'42501'); end loop;
  perform pg_temp.refused(format('update public.crm_lead_records set source=%L',''),'42501');
  perform pg_temp.refused(format('insert into public.crm_leads(workspace_id,team,source) values(%L,%L,%L)',a,'General','x'),'42501');
  reset role; set local role anon;
  perform pg_temp.refused('select id from public.crm_leads','42501');
  perform pg_temp.refused('select id from public.crm_lead_records','42501');
  reset role;
  if exists(select from pg_class c join pg_namespace s on s.oid=c.relnamespace where s.nspname='private' and c.relkind='r' and not c.relrowsecurity
    and c.relname in ('crm_phones','crm_lead_sources','crm_lead_owners','tags','crm_lead_tags')) then raise exception 'Table without row security'; end if;

  -- 11. Someone who leaves no longer owns the lead. Deleting the workspace removes everything.
  perform set_config('request.jwt.claim.sub','',true);
  delete from public.workspace_members where workspace_id=a and user_id=rep;
  if exists(select from private.crm_lead_owners where lead_id=lid and ended_at is null) then raise exception 'Owner who left is still open'; end if;
  delete from public.workspaces where id=a;
  select count(*) into n from (select workspace_id from private.crm_phones union all select workspace_id from private.crm_lead_sources
    union all select workspace_id from private.crm_lead_owners union all select workspace_id from private.tags) x where workspace_id=a;
  if n>0 then raise exception 'Data outlived the workspace'; end if;
end $$;
rollback;
