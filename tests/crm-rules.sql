begin;
create function pg_temp.as_user(id uuid) returns void language sql as $$ select set_config('request.jwt.claim.sub',id::text,true) $$;
create function pg_temp.expect(got anyelement,want anyelement,what text) returns void language plpgsql as
  $$ begin if got is distinct from want then raise exception '%: got %, expected %',what,got,want; end if; end $$;

do $$
declare
  w uuid:=gen_random_uuid(); boss uuid:=gen_random_uuid(); sara uuid:=gen_random_uuid(); omar uuid:=gen_random_uuid(); lena uuid:=gen_random_uuid();
  raw text; want text; lid uuid; mine uuid; free uuid; gid uuid; secret text:=gen_random_uuid()||gen_random_uuid()::text; r jsonb; n int; m text;
  cfg jsonb;
begin
  -- Phone numbers
  for raw,want in select * from (values ('01012345678','+201012345678'),('00201012345678','+201012345678'),('201012345678','+201012345678'),
    ('1012345678','+201012345678'),('٠١٠ ١٢٣٤ ٥٦٧٨','+201012345678'),('+20 (0)10-1234-5678','+201012345678'),(U&'\200E+20 101 234 5678','+201012345678'),
    ('00966501234567','+966501234567'),('0501234567','0501234567'),('0223456789','0223456789'),('+12025550128','+12025550128'),('',''),(null,null)) x loop
    perform pg_temp.expect(private.phone_e164(raw),want,'number '||coalesce(raw,'null')); end loop;

  insert into auth.users(id,email,email_confirmed_at) select id,id||'@phase4.test',now() from unnest(array[boss,sara,omar,lena]) id;
  update private.account_approvals set approved_at=now() where user_id in (boss,sara,omar,lena);
  insert into public.organizations(id,name) values(w,'CRM');
  insert into public.workspaces(id,organization_id,name) values(w,w,'One');
  insert into public.workspace_members(workspace_id,user_id,role,display_name) values
    (w,boss,'admin','Boss'),(w,sara,'member','Sara'),(w,omar,'member','Omar'),(w,lena,'member','Lena');
  insert into tests.crm_access(workspace_id,user_id,role_code,teams) values
    (w,sara,'sales_agent','{East}'),(w,omar,'sales_agent','{West}'),(w,lena,'team_leader','{East}');
  perform pg_temp.as_user(boss);
  cfg:=private.crm_routing_config(w)||jsonb_build_object('primary',boss,'zone','UTC','fallback','West','method','round_robin');
  perform private.crm_routing_action(w,jsonb_build_object('kind','routing','routing',cfg));

  -- A lead typed by an agent stays with that agent, and the same number in another form finds the same person.
  perform pg_temp.as_user(sara);
  mine:=(public.crm_command(w,gen_random_uuid(),'{"kind":"create","name":"Mona","phone":"010 1234 5678","interest":"Villa"}')->>'id')::uuid;
  perform pg_temp.expect((select owner_id from public.crm_lead_records where id=mine),sara,'own lead');
  perform pg_temp.expect(public.crm_record(w,mine,'read')#>>'{contact,phone}','+201012345678','saved number');
  r:=public.crm_command(w,gen_random_uuid(),'{"kind":"create","name":"Mona","phone":"٠١٠١٢٣٤٥٦٧٨","interest":"Villa"}');
  perform pg_temp.expect(r->'joined','true'::jsonb,'same person');
  perform pg_temp.expect(public.crm_find(w,'crmLeads','{"q":"0101234"}',0)#>>'{listing,total}','1','search by local number');

  -- A lead without a number, and no way to empty a saved one.
  lid:=(public.crm_command(w,gen_random_uuid(),'{"kind":"create","name":"Walk-in company","phone":"","interest":"Office"}')->>'id')::uuid;
  perform pg_temp.expect(lid is not null,true,'lead without a number');
  begin perform public.crm_command(w,gen_random_uuid(),'{"kind":"create","name":"Wrong","phone":"12ab","interest":"Office"}'); raise exception 'Wrong number accepted';
    exception when check_violation then null; end;
  perform public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','profile','id',lid,'name','Walk-in','phone','','interest','Office'));
  begin perform public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','profile','id',mine,'name','Mona','phone','','interest','Villa')); raise exception 'Number emptied';
    exception when check_violation then null; end;

  -- A follow-up needs a future time.
  begin perform public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','followup','id',mine,'due',now()-interval '1 day')); raise exception 'Past follow-up accepted';
    exception when check_violation then null; end;

  -- Reminders and calls are no new version. An edit is.
  select version into n from public.crm_lead_records where id=mine;
  perform public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','followup','id',mine,'due',now()+interval '1 day'));
  perform pg_temp.expect((select version from public.crm_lead_records where id=mine),n,'version after a reminder');
  perform public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','profile','id',mine,'interest','Twin house'));
  perform pg_temp.expect((select version from public.crm_lead_records where id=mine)>n,true,'version after an edit');
  -- So are a note, a new meeting and a moved one, so two people never overwrite each other.
  for r in select x from jsonb_array_elements(jsonb_build_array(jsonb_build_object('kind','note','note','Asked for a plan'),
    jsonb_build_object('kind','meeting','due',now()+interval '2 days'),
    jsonb_build_object('kind','task','state','scheduled','due',now()+interval '3 days','ends',now()+interval '3 days 1 hour'))) x loop
    select version into n from public.crm_lead_records where id=mine;
    if r->>'kind'='task' then r:=r||jsonb_build_object('task',(select id from private.crm_tasks where lead_id=mine and kind='meeting')); end if;
    perform public.crm_command(w,gen_random_uuid(),r||jsonb_build_object('id',mine,'seen',n));
    begin perform public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','note','note','Second window','id',mine,'seen',n)); raise exception '% did not count',r->>'kind';
      exception when sqlstate 'PT409' then null; end;
  end loop;

  -- A leader is offered only the teams they lead.
  perform pg_temp.as_user(boss);
  insert into private.team_members(workspace_id,team_id,user_id) values(w,private.team_id(w,'West'),sara);
  perform pg_temp.as_user(lena);
  perform pg_temp.expect((select s->'teams' from jsonb_array_elements(public.crm_find(w,'crmLeads','{}',0)->'staff') s where s->>'id'=sara::text),'["East"]'::jsonb,'teams for the leader');
  perform pg_temp.as_user(boss);
  delete from private.team_members where user_id=sara and team_id=(select id from private.teams where workspace_id=w and name='West');

  -- Leads follow their owner to a new team only when asked.
  perform public.crm_update(w,(public.crm_settings(w)->>'revision')::uuid,jsonb_build_object('kind','member','id',sara,'code','sales_agent','teams','["West"]'::jsonb));
  perform pg_temp.expect((select private.team_name(w,team_id) from public.crm_lead_records where id=mine),'East','team kept');
  perform public.crm_update(w,(public.crm_settings(w)->>'revision')::uuid,jsonb_build_object('kind','member','id',sara,'code','sales_agent','teams','["West"]'::jsonb,'move',true));
  perform pg_temp.expect((select private.team_name(w,team_id)||' '||(owner_id=sara) from public.crm_lead_records where id=mine),'West true','team moved');

  -- Whoever changes teams keeps seeing the leads that stay with them, and nobody else's. A role that stops showing leads gives them back.
  declare beside uuid; closer uuid; begin
    beside:=(public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','create','name','Beside','phone','+201033333333','interest','Villa','owner',omar,'team','West','source','Meta'))->>'id')::uuid;
    perform public.crm_update(w,(public.crm_settings(w)->>'revision')::uuid,jsonb_build_object('kind','member','id',sara,'code','team_leader','teams','["East"]'::jsonb));
    perform pg_temp.as_user(sara);
    if public.crm_record(w,mine,'read') is null or not private.crm_inbox_eligible(w,mine,sara,'followup') then raise exception 'The own lead is out of sight'; end if;
    perform public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','note','id',mine,'note','Still mine'));
    if public.crm_record(w,beside,'read') is not null then raise exception 'A lead of somebody else in another team'; end if;
    perform pg_temp.as_user(boss);
    perform public.crm_update(w,(public.crm_settings(w)->>'revision')::uuid,jsonb_build_object('kind','member','id',sara,'code','sales_agent','teams','["West"]'::jsonb));
    perform public.crm_update(w,(public.crm_settings(w)->>'revision')::uuid,'{"kind":"role","name":"Closer","scope":"assigned","permissions":["contacts","edit"]}');
    select id into strict closer from private.crm_roles where workspace_id=w and name='Closer';
    perform public.crm_update(w,(public.crm_settings(w)->>'revision')::uuid,jsonb_build_object('kind','member','id',omar,'code',closer,'teams','["West"]'::jsonb));
    perform pg_temp.expect((select owner_id::text from public.crm_lead_records where id=beside),omar::text,'the role still shows leads');
    perform public.crm_update(w,(public.crm_settings(w)->>'revision')::uuid,jsonb_build_object('kind','role','id',closer,'name','Closer','scope','none','permissions','[]'::jsonb));
    perform pg_temp.expect((select coalesce(owner_id::text,'nobody') from public.crm_lead_records where id=beside),'nobody','the role shows no leads any more');
    perform pg_temp.expect((select reason from private.crm_assignment_reviews where lead_id=beside),'Owner left','it waits for a new owner');
    perform public.crm_update(w,(public.crm_settings(w)->>'revision')::uuid,jsonb_build_object('kind','member','id',omar,'code','sales_agent','teams','["West"]'::jsonb));
    delete from public.crm_lead_records where id=beside;
  end;

  -- The target of a team counts the team below it and names other currencies.
  update private.teams set parent_id=private.team_id(w,'East') where workspace_id=w and name='West';
  m:=to_char(now() at time zone 'UTC','YYYY-MM');
  perform public.crm_targets(w,jsonb_build_object('kind','save','month',m,'measure','revenue','team','East','amount',1000,'currency','EGP'));
  perform public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','qualify','id',mine));
  perform public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','deal','name','A','stage','won','id',mine,'value',250,'currency','EGP'));
  perform public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','qualify','id',lid));
  perform public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','deal','name','B','stage','won','id',lid,'value',10,'currency','USD'));
  r:=public.crm_targets(w,'{"kind":"data"}')#>'{rows,0}';
  if not r @> '{"actual":250,"other":[{"currency":"USD","count":1}]}' then raise exception 'Target %',r; end if;

  -- A website lead with an unreadable number waits for a manager.
  insert into private.crm_senders(workspace_id,source,account,form,mapping,fingerprint,enabled)
    values(w,'Website','site','','{}',sha256(convert_to(secret,'UTF8')),true);
  perform pg_temp.expect(public.crm_receive(secret,'{"ref":"w1","name":"Web","phone":"call me","interest":"Shop"}')->>'status','inserted','unreadable number');
  select l.id into free from public.crm_lead_records l join private.crm_people p on p.id=l.person_id where l.workspace_id=w and p.name='Web';
  perform pg_temp.expect((select reason from private.crm_assignment_reviews where lead_id=free),'Check the phone number','review reason');
  perform pg_temp.expect((select event->>'note' from private.crm_activity where lead_id=free and kind='intake'),'Phone number as typed: call me','typed number');
  perform pg_temp.expect(public.crm_receive(secret,'{"ref":"w2","name":"Web two","phone":"01098765432","interest":"Shop"}')->>'status','inserted','local website number');

  -- Leads leave a person whose permission group closes the CRM. Saving a group that still opens it changes nothing.
  free:=(public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','create','name','Late','phone','+201011111111','interest','Flat','owner',omar,'team','West'))->>'id')::uuid;
  perform pg_temp.expect((select owner_id from public.crm_lead_records where id=free),omar,'owner before');
  insert into private.permission_groups(workspace_id,name,purpose,created_by) values(w,'Closed','x',boss) returning id into gid;
  insert into private.permission_group_permissions(workspace_id,group_id,feature,access_level) values(w,gid,'crm_leads','deny');
  insert into private.workspace_member_permission_groups(workspace_id,user_id,group_id,assigned_by) values(w,omar,gid,boss);
  update private.permission_group_permissions set access_level='full' where group_id=gid;
  set constraints all immediate;
  perform pg_temp.expect((select owner_id from public.crm_lead_records where id=free),omar,'only the final state counts');
  perform set_config('portal.crm_released','',true);
  update private.permission_group_permissions set access_level='deny' where group_id=gid;
  perform pg_temp.expect((select owner_id from public.crm_lead_records where id=free),null::uuid,'released');
  perform pg_temp.expect((select pending from public.crm_lead_records where id=free),true,'waits for a manager');
end $$;
rollback;
