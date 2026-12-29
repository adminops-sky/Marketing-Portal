-- Invented sales, listening and Meta records for the local test environment. Loaded by tests/local/server.mjs only.
select setseed(0.42), set_config('demo.ws',demo.ident('ws',1)::text,false);

update public.workspace_members set access_level='full' where access_level is null;
insert into tests.crm_access(workspace_id,user_id,role_code,teams)
  select demo.ident('ws',1),demo.ident('person',1,n),role,teams from (values
    (1,'management',array['East','West','North']),(4,'management',array['East','West','North']),(6,'sales_manager',array['East','West','North']),
    (7,'team_leader',array['East']),(8,'sales_agent',array['East']),(9,'sales_agent',array['West']),(10,'sales_agent',array['North'])
  ) x(n,role,teams);

create temp table demo_leads as
  select gen_random_uuid() id,n,(array['East','West','North','East'])[1+n%4] team,
    case when n%12=0 then null else demo.ident('person',1,(array[8,9,10,7])[1+n%4]) end owner_id,
    (array['Facebook','Instagram','Website','Google Ads','Referral','TikTok','WhatsApp','Walk-in'])[1+floor(random()*random()*8)::int] source,
    (array['Two-bedroom apartment','Studio','Family villa','Office space','Retail unit','Townhouse'])[1+n%6] interest,
    now()-random()*random()*60*interval '1 day' received_at,
    (array['new','new','new','cold-call','no-answer','no-answer','re-call','switched-off','working','working','working','re-sale',
      'qualified','qualified','after-meeting','meeting','reservation','physical-meeting','online-meeting','won','won','old',
      'not-interested','not-interested','low-budget','already-purchased','fake','trash','qualified-lost'])[1+floor(random()*29)::int] stage
  from generate_series(1,240) n;
alter table demo_leads add phase text;
update demo_leads d set phase=s->>'phase' from jsonb_array_elements(private.crm_lead_stages()) s where s->>'id'=d.stage;

insert into public.crm_leads(workspace_id,id,team,owner_id,source,interest,received_at)
  select demo.ident('ws',1),id,team,owner_id,source,interest,received_at from demo_leads;
insert into private.crm_people(workspace_id,id,name,phone,customer_since)
  select demo.ident('ws',1),id,(array['Mona','Karim','Nour','Youssef','Salma','Omar','Laila','Hassan','Dina','Tarek'])[1+n%10]||' '||
    (array['Adel','Farid','Samir','Hamdy','Zaki','Nabil','Fouad'])[1+n%7],'+2010'||lpad(n::text,8,'0'),case when stage='won' then now()-interval '3 days' end
  from demo_leads;
insert into private.crm_details(workspace_id,lead_id,customer_id) select demo.ident('ws',1),id,id from demo_leads;
insert into private.crm_journeys(workspace_id,lead_id,person_id,pipeline,stage,assigned_at,attempt,connected,qualified_at,closed)
  select demo.ident('ws',1),id,id,'sales',stage,case when owner_id is not null then received_at end,
    case when phase<>'new' then received_at+(5+n%50)*interval '1 minute' end,
    case when phase in ('working','qualified','unqualified') then received_at+(60+n%50)*interval '1 minute' end,
    case when phase='qualified' or stage='qualified-lost' then least(now(),received_at+interval '1 day') end,
    case when stage='won' then 'won' when phase='unqualified' then 'lost' end
  from demo_leads;
update public.crm_lead_records l set lost_reason=(array['Budget','Location','Bought elsewhere','No response'])[1+n%4] from demo_leads d where d.id=l.id and d.phase='unqualified';
-- Every qualified lead has a deal, and every third one has a second deal that is still open or was lost.
insert into private.crm_deals(workspace_id,lead_id,name,amount,currency,stage,expected,closed_at,closed_by,created_at)
  select demo.ident('ws',1),id,interest,case when stage='won' then 900000+n*7000 else 700000+n*5000 end,'EGP',case when stage='won' then 'won' else (array['new','analysis','proposal','presentation','negotiation'])[1+n%5] end,
    case when stage<>'won' then (now()+n%30*interval '1 day')::date end,case when stage='won' then least(now(),received_at+interval '5 days') end,case when stage='won' then owner_id end,received_at
  from demo_leads where phase='qualified';
insert into private.crm_deals(workspace_id,lead_id,name,amount,currency,stage,expected,closed_at,closed_by,reason,created_at)
  select demo.ident('ws',1),id,'Parking and storage',case when n%6=0 then 90000 end,case when n%6=0 then 'EGP' end,case when n%6=0 then 'lost' else 'analysis' end,null,
    case when n%6=0 then least(now(),received_at+interval '6 days') end,case when n%6=0 then owner_id end,case when n%6=0 then 'Price is too high' end,received_at+interval '1 day'
  from demo_leads where phase='qualified' and n%3=0;
insert into private.crm_tasks(workspace_id,lead_id,kind,due,ends,state)
  select demo.ident('ws',1),id,case when n%3=0 then 'meeting' else 'followup' end,due,case when n%3=0 then due+interval '1 hour' end,'scheduled'
  from (select *,date_trunc('hour',now())+(n%14-4)*interval '1 day'+(n%9-3)*interval '1 hour' due from demo_leads
    where owner_id is not null and phase in ('contacted','working','qualified') and stage<>'won' and n%2=0) d;
insert into private.crm_activity_log(workspace_id,lead_id,author_id,credited_to,kind,occurred_at,event)
  select demo.ident('ws',1),l.id,l.owner_id,l.owner_id,k,at,case k when 'call' then jsonb_build_object('outcome',case when j.connected is null then 'No answer' else 'Interested' end)
    when 'create' then jsonb_build_object('campaign',(array['Palm launch','North Coast summer','Ready to move'])[1+abs(hashtext(l.id::text))%3]) else '{}' end
  from demo_leads l join private.crm_journeys j on j.lead_id=l.id cross join lateral (values
    ('create',l.received_at),('call',j.attempt),('qualified',j.qualified_at),('won',(select max(d.closed_at) from private.crm_deals d where d.lead_id=l.id and d.stage='won'))) x(k,at)
  where l.owner_id is not null and at is not null;
insert into private.crm_targets(workspace_id,starts_on,measure,owner,team,amount,currency)
  select demo.ident('ws',1),date_trunc('month',now() at time zone 'Africa/Cairo')::date,m,o,t,a,c from (values
    ('qualified',demo.ident('person',1,8),null::text,20,null::text),('won',demo.ident('person',1,8),null,5,null),
    ('revenue',null,'East',40000000,'EGP'),('qualified',null,'West',15,null)) x(m,o,t,a,c);

-- One of each request on the Needs review page, and the rule for leads nobody calls: once to the next person, then the Team Leader.
do $$ declare w uuid:=demo.ident('ws',1); open_lead demo_leads; send jsonb; begin
  perform set_config('request.jwt.claim.sub',demo.ident('person',1,2)::text,true);
  perform public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','configure','config',private.crm_rules(w)||'{"attemptMinutes":120,"contactMinutes":600}'));
  perform public.crm_intake(w,jsonb_build_object('kind','routing','routing',private.crm_routing_config(w)||'{"fallback":"East","missedAttempt":"automatic"}'));
  select * into strict open_lead from demo_leads where phase='working' and team='East' and owner_id=demo.ident('person',1,8) order by received_at desc limit 1;
  send:=jsonb_build_object('name','Returning visitor','phone',(select phone from private.crm_people where id=open_lead.id));
  perform public.crm_intake(w,jsonb_build_object('kind','import','source','Website form','account','Main','historical',false,'batch',gen_random_uuid(),
    'rows',jsonb_build_array(send||'{"ref":"web-1"}',send||jsonb_build_object('ref','web-2','interest',open_lead.interest,'campaign','Spring offer'))));
  insert into private.crm_routes(workspace_id,lead_id) values(w,open_lead.id) on conflict do nothing;
  perform private.crm_open_review(w,open_lead.id,'Multiple rules matched',open_lead.owner_id,'East',null,false);
  perform public.crm_social(w,'{"kind":"configure","channel":"fb_form","account":"1001","mode":"review"}');
  perform public.crm_social_receive(w,'fb_form','1001','{"ref":"form-1","name":"Facebook visitor","phone":"+201000009001","interest":"Studio","campaign":"Spring offer"}');
end $$;

-- Listening: approved sources with sixty days of posts.
insert into public.sources(id,workspace_id,project_id,name,platform,reference,provider,eligibility,rights_note,listening_purpose,brand_name,last_success_at)
  select demo.ident('source',1,n),demo.ident('ws',1),demo.ident('project',1,1),name,platform,reference,'fixture','approved','Invented records',purpose,brand,now()-n*interval '1 hour'
  from (values (1,'Cairo homes community','facebook_group','100200300','community',''),(2,'Harbour residences page','facebook_page','demo.harbour','owned','Harbour residences'),
    (3,'Harbour residences Instagram','instagram','demo.harbour','owned','Harbour residences'),(4,'Rival homes','facebook_page','demo.rival','competitor','Rival homes'),
    (5,'Property talk','tiktok','demo.talk','community','')) x(n,name,platform,reference,purpose,brand);
insert into public.signals(id,workspace_id,project_id,source_id,external_id,content,search_text,url,published_at,observed_at,metrics_observed_at,reactions,comment_count,shares,
    sentiment,review_status,evidence_kind,segment,topic,alert_type,classification_method,views)
  select demo.ident('signal',1,n),demo.ident('ws',1),demo.ident('project',1,1),demo.ident('source',1,1+n%5),'demo-'||n,body,lower(body),
    'https://www.facebook.com/demo/posts/'||n,posted,posted+interval '1 hour',posted+interval '1 hour',5+(n*37)%240,n%31,case when n%5 in (1,3) then n%13 end,
    (array['positive','neutral','inquiry','positive','negative','unclassified','neutral','inquiry'])[1+n%8],
    (array['pending','reviewed','important','reviewed','resolved'])[1+n%5],'post',(array['Buyers','Investors','Owners'])[1+n%3],
    (array['price','delivery','service','availability'])[1+n%4],case when n%23=0 then 'complaint' end,'rules',case when n%5=4 then 900+n*17 end
  from (select n,now()-power(random(),1.4)*60*interval '1 day' posted,(array['Has anyone visited Harbour residences this month?',
    'The payment plan was explained clearly. Good experience.','Still waiting for my delivery date. Nobody called back.',
    'What is the price of a two-bedroom unit?','The new entrance of Rival homes looks great.','Comparing three projects near the coast.',
    'خدمة ممتازة وتعامل محترم من فريق البيع','مسؤول المبيعات لم يرد على الرسائل','السعر ٥٠٠٠ جنيه للمتر والتسليم خلال سنة',
    'We visited three projects last weekend. The first one had good views, but the finishing was not ready. '||
    'The second was close to the school and the price was fair. The third one is still under construction, and the sales team could not give us a date. '||
    'We asked about the payment plan, the parking and the maintenance fees, and we are still waiting for a written answer to all three questions. '||
    'If anyone bought here before, please tell us how long the delivery really took and whether the yearly fees changed later.'])[1+(n/5)%10] body
    from generate_series(1,260) n) s;
insert into public.signals(id,workspace_id,project_id,source_id,external_id,content,search_text,observed_at,published_at,sentiment,review_status,evidence_kind,parent_signal_id)
  select demo.ident('comment',1,n),demo.ident('ws',1),demo.ident('project',1,1),demo.ident('source',1,1+n%5),'demo-comment-'||n,'I have the same question.','i have the same question.',
    now()-n%60*interval '1 day',now()-n%60*interval '1 day','inquiry','pending','comment',demo.ident('signal',1,n) from generate_series(1,180) n;
update private.social_accounts set status='current',last_success_at=now()-interval '2 hours' where workspace_id=demo.ident('ws',1) and demo;
delete from private.social_snapshots s using private.social_accounts a where a.id=s.account_id and a.workspace_id=demo.ident('ws',1);
insert into private.social_snapshots(account_id,day,observed_at,metrics,content)
  select a.id,a.last_success_at::date-i,a.last_success_at-i*interval '1 day',
    jsonb_build_object('followers',size-i*(3+size/4000)-i%4,'posts',size/60-i/2,'likes',size*3-i*21,'profileViews',size/90+(i*13)%40,
      'views',size/4+(i*517)%(size/6),'reach',size/6+(i*331)%(size/9),'uniqueViewers',size/7+(i*271)%(size/10),'videoViews',size/12+(i*97)%(size/20),
      'interactions',size/40+(i*37)%90,'saves',9+(i*7)%23,'shares',14+(i*11)%31),
    (select jsonb_agg(jsonb_build_object('id','demo-'||k,'title',(array['Harbour homes walk-through','Payment plan explained','Meet the site team','New entrance reveal','Two-bedroom tour'])[k],
      'published',now()-k*4*interval '1 day','likes',480-k*70,'comments',52-k*8,'shares',31-k*5,'saves',26-k*3,'views',size/3-k*900)) from generate_series(1,5) k)
  from (select *,case provider when 'facebook' then 18400 when 'instagram' then 26900 else 21300 end size from private.social_accounts
    where demo and workspace_id=demo.ident('ws',1)) a cross join generate_series(0,59) i;
-- Ratings, tags and repeat inquiries, for the filters of the leads list.
with numbered as (select id,row_number() over(order by received_at desc,id) n from public.crm_lead_records where workspace_id=demo.ident('ws',1))
  update public.crm_lead_records l set rating=(array['hot','warm','cold','qualified','not_qualified'])[n%7] from numbered where l.workspace_id=demo.ident('ws',1) and l.id=numbered.id;
insert into private.tags(workspace_id,name) select demo.ident('ws',1),unnest(array['VIP','Investor','Payment plan','Needs Arabic','شقق']);
insert into private.crm_lead_tags(workspace_id,lead_id,tag_id) select l.workspace_id,l.id,t.id from public.crm_lead_records l
  join (select *,row_number() over(order by name) k from private.tags where workspace_id=demo.ident('ws',1)) t on t.workspace_id=l.workspace_id
  where l.number%(k*3)=1;
insert into private.crm_lead_sources(workspace_id,lead_id,source,campaign,received_at,added_by) select workspace_id,id,'Referral','Referral drive',now()-number%20*interval '1 day',owner_id
  from public.crm_lead_records where workspace_id=demo.ident('ws',1) and number%9=0 and owner_id is not null;
drop table demo_leads;

-- Enough campaigns to page, sort and filter.
insert into public.campaigns(workspace_id,project_id,name,objective,starts_on,ends_on,status)
  select p.workspace_id,p.id,(array['Spring launch','Open house','Payment plan','Referral drive','Site tour','Year-end offer'])[1+n%6]||' '||n,
    (array['Book site visits','Collect qualified enquiries','Reach returning buyers'])[1+n%3],current_date-n*5,
    case when n%7=0 then null else current_date-n*5+45 end,(array['active','planned','finished','active','archived'])[1+n%5]
  from generate_series(1,64) n join (select workspace_id,id,row_number() over(order by name) k,count(*) over() c from public.projects
    where workspace_id=demo.ident('ws',1)) p on p.k=1+n%p.c;

-- Clients: six companies with a manager, teams, contracts, fees and contact people, and one of each health.
do $$ declare w uuid:=demo.ident('ws',1); begin
  update public.time_accounts a set name=c.name,manager_id=demo.ident('person',1,c.boss),paused=c.paused,contract_start=current_date-300,contract_end=current_date+c.ends,notes=c.notes
    from (values (1,'Harbour Residences',6,false,210,'Wants the weekly report on Sunday morning. Approves copy within one day.'),(2,'Palm Clinics',6,false,18,'The contract is being renewed.'),
      (3,'Nile Motors',7,false,160,''),(4,'Delta Foods',7,false,95,''),(5,'Orchid School',6,true,240,'On hold until the new school year.'),(6,'مطاعم الساحل',null,false,120,''))
      c(n,name,boss,paused,ends,notes) where a.workspace_id=w and a.id=demo.ident('client',1,c.n);
  -- The copywriters and the analyst work for two clients by name. Their teams bring the others.
  delete from public.time_account_assignments where workspace_id=w and user_id in (demo.ident('person',1,8),demo.ident('person',1,9),demo.ident('person',1,10))
    and account_id not in (demo.ident('client',1,1),demo.ident('client',1,2));
  insert into private.client_teams(workspace_id,client_id,team_id,leads) select w,demo.ident('client',1,c.n),t.id,c.leads
    from (values (1,'East',true),(1,'North',false),(2,'West',true),(3,'North',true),(4,'East',false)) c(n,team,leads) join private.teams t on t.workspace_id=w and t.name=c.team;
  insert into private.client_fees select w,demo.ident('client',1,n),fee,'EGP' from (values (1,85000),(2,42000),(3,60000),(4,38000)) f(n,fee);
  insert into private.client_contacts(workspace_id,client_id,n,name,job,email,phone) values
    (w,demo.ident('client',1,1),1,'Heba Lotfy','Marketing manager','heba@harbour.example.test','+201000007001'),(w,demo.ident('client',1,1),2,'سامي رفعت','Owner','','+201000007002'),
    (w,demo.ident('client',1,2),1,'Dr. Amal Fahmy','Clinic director','amal@palm.example.test',''),(w,demo.ident('client',1,3),1,'Tamer Aziz','Sales director','','+201000007003');
  update public.projects p set client_id=c.client_id from demo.project_clients c where c.project_id=p.id and p.workspace_id=w and p.id<>demo.ident('project',1,12);
  update private.social_accounts set client_id=demo.ident('client',1,1) where workspace_id=w and demo and provider<>'tiktok';
  update public.crm_lead_records set client_id=demo.ident('client',1,(1+number%4)::int) where workspace_id=w and number%3<>0;
  -- Harbour Residences and Nile Motors have no late work. Delta Foods has one task that is a day late.
  update public.tasks t set due_on=current_date+3 where t.workspace_id=w and t.due_on<current_date and t.status not in ('approved','done','cancelled')
    and exists(select from (select t.client_account_id client union select p.client_id from public.projects p where p.id=t.project_id) c
      where c.client in (demo.ident('client',1,1),demo.ident('client',1,2),demo.ident('client',1,3),demo.ident('client',1,4)));
  update public.tasks set due_on=current_date-1 where id=(select t.id from public.tasks t join public.projects p on p.id=t.project_id
    where p.client_id=demo.ident('client',1,4) and t.status not in ('approved','done','cancelled') order by t.id limit 1);
end $$;

-- Tasks: about a lead, for someone who cannot open that lead, somebody's own, of a campaign, and a full day of one person. None has a client, so the numbers of the clients stay.
do $$ declare w uuid:=demo.ident('ws',1); today date:=(now() at time zone 'Africa/Cairo')::date; deal private.crm_deals; place public.campaigns; item record; begin
  select d.* into strict deal from private.crm_deals d join public.crm_lead_records l on l.workspace_id=w and l.id=d.lead_id
    where d.workspace_id=w and d.stage not in ('won','lost') and l.closed is null and l.owner_id=demo.ident('person',1,8) order by l.number,d.created_at limit 1;
  select * into strict place from public.campaigns where project_id=demo.ident('project',1,12) and status='active' order by name limit 1;
  for item in select * from (values (1,7,8,'Send the price list before the visit','With and without a parking space.','todo','high',0,'16:00'::time),
      (2,7,9,'Draw the floor plan for a new offer','The customer wants a bigger kitchen.','doing','normal',2,null),
      (3,12,12,'Order new business cards','','todo','normal',1,'14:30'),(4,12,12,'Sort the photos of the last event','','doing','low',null,null),
      (5,2,12,'Choose the photos for the campaign','Three for the page and one for the poster.','todo','normal',5,null),
      (6,7,10,'Check the numbers of the month','','doing','normal',6,'10:00'),(7,7,10,'Prepare the sales meeting','','todo','high',6,'12:00'),(8,7,10,'Update the price list','','todo','normal',6,null),
      (9,7,10,'Write answers to common questions','','todo','low',6,null),(10,10,10,'Plan the visits of next week','','doing','normal',6,null)) x(n,maker,person,title,body,status,priority,days,at) loop
    -- The notice goes to the person of the task, but not for their own.
    perform set_config('request.jwt.claim.sub',demo.ident('person',1,item.maker)::text,true);
    insert into public.tasks(id,workspace_id,created_by,assignee,title,description,status,priority,due_on,due_time,lead_id,deal_id,project_id,campaign_id,created_at)
      values(demo.ident('work',1,item.n),w,auth.uid(),demo.ident('person',1,item.person),item.title,item.body,item.status,item.priority,today+item.days,item.at,
        case when item.n<3 then deal.lead_id end,case when item.n=1 then deal.id end,case when item.n=5 then place.project_id end,case when item.n=5 then place.id end,now()-interval '2 days');
  end loop;
  perform set_config('request.jwt.claim.sub',demo.ident('person',1,2)::text,true);
  insert into private.task_comments(workspace_id,task_id,author_id,body,created_at)
    select w,demo.ident('work',1,1),demo.ident('person',1,person),body,now()-ago from (values (7,'The customer asked for the price of the parking space too.',interval '5 hours'),
      (8,'The list is ready. I send it after lunch.',interval '3 hours'),(6,'Please add the new payment plan.',interval '40 minutes')) x(person,body,ago);
  insert into public.workspace_assets(workspace_id,task_id,created_by,object_name,file_format,byte_size,state,created_at)
    values(w,demo.ident('work',1,1),demo.ident('person',1,7),'Price list.pdf','pdf',184320,'ready',now()-interval '4 hours');
end $$;

-- Market intelligence: what AI knows of two clients, a page of a second client, a search word, and complaints that nobody reviewed yet.
do $$ declare w uuid:=demo.ident('ws',1); begin
  update public.time_accounts set market='Homes and offices on the North Coast for families and investors in Greater Cairo.' where id=demo.ident('client',1,1);
  update public.time_accounts set market='Private clinics in Nasr City and Heliopolis: dentists, skin care and children.' where id=demo.ident('client',1,2);
  insert into public.sources(id,workspace_id,project_id,name,platform,reference,provider,eligibility,rights_note,listening_purpose,brand_name,last_success_at)
    select demo.ident('source',1,n),w,(select id from public.projects where workspace_id=w and client_id=demo.ident('client',1,client) order by id limit 1),name,platform,reference,'creatorcrawl','approved','Invented records',purpose,brand,now()-n*interval '1 hour'
    from (values (6,2,'Palm Clinics page','instagram','demo.palm','owned','Palm Clinics'),(7,1,'Homes on the coast','tiktok_search','شقق الساحل','community',''),
      (8,2,'Other clinics','facebook_page','demo.clinic','competitor','City Clinics')) x(n,client,name,platform,reference,purpose,brand);
  insert into public.signals(id,workspace_id,project_id,source_id,external_id,content,search_text,url,published_at,observed_at,reactions,comment_count,sentiment,segment,topic,alert_type,classification_method,summary,review_status,evidence_kind)
    select demo.ident('market',1,n),s.workspace_id,s.project_id,s.id,'market-'||n,body,lower(body),case when s.platform='tiktok_search' then 'https://www.tiktok.com/@_/video/73000000000000000'||n else 'https://www.instagram.com/p/demo'||n||'/' end,
      at,at,9*n,n,sentiment,segment,topic,alert,'gemini-flash',summary,'pending','post'
    from (values (10,3,now()-interval '3 days','I paid the first instalment in May and still have no contract.','negative','customer experience','complaint','service','A buyer has no contract yet.'),
      (11,3,now()-interval '5 hours','The lift has been broken for a week and nobody answers the phone.','negative','customer experience','complaint','service','The lift is broken and nobody answers.'),
      (12,6,now()-interval '4 hours','الحجز اتلغى من غير ما حد يبلغني','negative','customer experience','complaint','service','A visit was cancelled without a message.'),
      (13,6,now()-interval '26 hours','How much is a first visit for a child?','inquiry','purchase intent',null,'price','A parent asks for the price of a first visit.'),
      (14,7,now()-interval '27 hours','شقة أوضتين على البحر، التسليم فوري','neutral','unassigned',null,'other','A two-bedroom flat by the sea.'),
      (15,8,now()-interval '28 hours','Free check-up for new patients this week.','positive','unassigned',null,'other','A free check-up for new patients.'),
      (16,2,now()-interval '2 hours','حصل حريق في الجراج والإنذار ما اشتغلش','negative','customer experience','possible emergency','safety','Someone reports a fire in the garage.'),
      (17,2,now()-interval '25 hours','I want to buy a two-bedroom flat. Which ones are left?','inquiry','purchase intent',null,'availability','Someone wants to buy a two-bedroom flat.')) x(n,source,at,body,sentiment,segment,alert,topic,summary)
      join public.sources s on s.id=demo.ident('source',1,x.source);
  perform private.alert_complaints(w);
  update public.signals set alerted_at=published_at where id=demo.ident('market',1,10);
  insert into private.collection_credit_limits(workspace_id,provider,daily_credits) values(w,'creatorcrawl',120),(w,'scrapecreators',50) on conflict do nothing;
  -- Invented keys. On the local site both providers answer from providers.mjs.
  insert into private.workspace_provider_credentials(workspace_id,provider,secret_id)
    select w,p,vault.create_secret('invented',null,'Invented provider key',null) from unnest(array['creatorcrawl','scrapecreators']) p;
  -- Yesterday's summary, as the morning job writes it.
  perform private.inbox_reminders();
end $$;
