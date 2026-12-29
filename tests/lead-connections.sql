-- Lead forms that change, tokens that end and figures that come in twice a day.
begin;
do $$
declare w uuid:=gen_random_uuid(); boss uuid:=gen_random_uuid(); result text; n int;
  page jsonb:='{"kind":"save","account":"123","page":"sealed","forms":["10"],"instagram":"321","igForms":["20"],"label":"Main"}';
  ads jsonb:=jsonb_build_object('kind','save','provider','google','account','500','forms',array['42'],'digest',repeat('b',64));
  revision text;
begin
  insert into auth.users(id,email,email_confirmed_at) values(boss,'boss@lead-connections.test',now());
  update private.account_approvals set approved_at=now() where user_id=boss;
  insert into public.organizations(id,name) values(w,'Connections');
  insert into public.workspaces(id,organization_id,name) values(w,w,'Connections');
  insert into public.workspace_members(workspace_id,user_id,role) values(w,boss,'admin');
  perform set_config('request.jwt.claim.sub',boss::text,true);
  perform public.crm_meta_manage(w,boss,page); perform public.crm_meta_manage(w,boss,ads);
  if exists(select from private.crm_channels where workspace_id=w and mode<>'off') then raise exception 'A first connection captures by itself'; end if;
  perform public.crm_social(w,jsonb_build_object('kind','configure','channel',c,'account',a,'mode','auto'))
    from (values('fb_form','123'),('ig_form','123'),('google','500')) x(c,a);

  -- A form the token could not read, four days ago.
  perform public.crm_social_receive(w,'fb_form','123','{"ref":"900","form":"10","fetchFailed":"token"}');
  update private.crm_submissions set arrived=now()-interval '4 days',decided_at=now()-interval '1 hour' where workspace_id=w and ref='900';
  if exists(select from public.claim_crm_form_retries()) then raise exception 'Asked again too early'; end if;

  -- More forms, or the same in another order, keep capture on. Saving asks for the failed lead at once.
  select p.revision into revision from private.crm_meta_pages p where p.workspace_id=w;
  if not public.crm_meta_manage(w,boss,page||jsonb_build_object('forms',array['12','10'],'igForms',array['21','20'],'revision',revision)) then raise exception 'Forms were not saved'; end if;
  select a.revision into revision from private.crm_channel_accounts a where a.workspace_id=w;
  if not public.crm_meta_manage(w,boss,ads||jsonb_build_object('forms',array['43','42'],'revision',revision)) then raise exception 'Ad forms were not saved'; end if;
  select count(*) into n from private.crm_channels where workspace_id=w and mode='auto';
  if n<>3 then raise exception 'New forms switched capture off, % left on',n; end if;
  select count(*) into n from public.claim_crm_form_retries();
  if n<>1 then raise exception 'The failed lead was not asked for again'; end if;
  update private.crm_submissions set arrived=now()-interval '91 days',decided_at=null where workspace_id=w and ref='900';
  if exists(select from public.claim_crm_form_retries()) then raise exception 'Facebook has no lead of 91 days ago any more'; end if;

  -- Another Instagram account is a new connection.
  select p.revision into revision from private.crm_meta_pages p where p.workspace_id=w;
  perform public.crm_meta_manage(w,boss,page||jsonb_build_object('instagram','999','forms',array['12','10'],'revision',revision));
  if (select mode from private.crm_channels where workspace_id=w and channel='ig_form')<>'off'
    or (select mode from private.crm_channels where workspace_id=w and channel='fb_form')<>'auto' then raise exception 'Another Instagram account is handled wrong'; end if;

  -- A form that is not on the list waits for a person. One on the list becomes a lead by itself.
  result:=public.crm_social_receive(w,'fb_form','123','{"ref":"901","form":"99","name":"Mona","phone":"+201000000901","unlisted":"true"}')->>'status';
  if result<>'review' or (select reason from private.crm_submissions where workspace_id=w and ref='901')<>'This form is not on the list in Social sources'
    or (select input ? 'unlisted' from private.crm_submissions where workspace_id=w and ref='901') then raise exception 'An unknown form was not kept for review: %',result; end if;
  result:=public.crm_social_receive(w,'fb_form','123','{"ref":"902","form":"10","name":"Omar","phone":"+201000000902"}')->>'status';
  if result<>'inserted' then raise exception 'A known form made no lead: %',result; end if;
  result:=public.crm_social(w,jsonb_build_object('kind','accept','id',(select id from private.crm_submissions where workspace_id=w and ref='901')))->>'status';
  if result<>'inserted' then raise exception 'The lead of an unknown form could not be accepted: %',result; end if;

  -- A lead that fails again says why it fails now.
  perform public.crm_social_receive(w,'fb_form','123','{"ref":"905","form":"10","fetchFailed":"token"}');
  perform public.crm_social_receive(w,'fb_form','123','{"ref":"905","form":"10","fetchFailed":"access"}');
  if (select input->>'fetchFailed' from private.crm_submissions where workspace_id=w and ref='905')<>'access' then raise exception 'The old reason stayed'; end if;
  -- Facebook off, Instagram on: an unknown form can be either, so it is kept. A known one follows its own switch.
  perform public.crm_social(w,jsonb_build_object('kind','configure','channel',c,'account','123','mode',m)) from (values('fb_form','off'),('ig_form','auto')) x(c,m);
  if public.crm_social_receive(w,'fb_form','123','{"ref":"906","form":"98","name":"Nour","phone":"+201000000906","unlisted":"true"}')->>'status'<>'review'
    or public.crm_social_receive(w,'fb_form','123','{"ref":"907","form":"10","name":"Nour","phone":"+201000000907"}')->>'status'<>'off' then raise exception 'An unknown form was lost behind a switch'; end if;
  perform public.crm_social(w,'{"kind":"configure","channel":"fb_form","account":"123","mode":"auto"}');

  -- A lead that waits for its details follows its form to the other kind: there once, with the rule and the source of that kind.
  perform public.crm_social_receive(w,'fb_form','123',jsonb_build_object('ref',r,'form','20','fetchFailed','token')) from unnest(array['921','922','923']) r;
  result:=public.crm_social_receive(w,'ig_form','123','{"ref":"921","form":"20","name":"Laila","phone":"+201000000921","interest":"Penthouse"}')->>'status';
  if result<>'inserted' or (select string_agg(channel||' '||state,',') from private.crm_submissions where workspace_id=w and ref='921')<>'ig_form inserted'
    or (select source from public.crm_leads where workspace_id=w and interest='Penthouse')<>'Instagram' then raise exception 'A lead did not follow its form: %',result; end if;
  -- Behind a switch that is off it stays, and can be asked for again.
  perform public.crm_social(w,'{"kind":"configure","channel":"ig_form","account":"123","mode":"off"}');
  result:=public.crm_social_receive(w,'ig_form','123','{"ref":"922","form":"20","name":"Hany","phone":"+201000000922"}')->>'status';
  if result<>'off' or (select string_agg(channel||' '||state,',') from private.crm_submissions where workspace_id=w and ref='922')<>'fb_form failed' then raise exception 'A lead moved behind a closed switch: %',result; end if;
  -- An unlisted form asked for as Instagram is kept by Facebook, which is on, and is not there twice.
  result:=public.crm_social_receive(w,'ig_form','123','{"ref":"923","form":"97","name":"Dina","phone":"+201000000923","unlisted":"true"}')->>'status';
  if result<>'review' or (select string_agg(channel||' '||state,',') from private.crm_submissions where workspace_id=w and ref='923')<>'fb_form review' then raise exception 'A lead is there twice: %',result; end if;
  perform public.crm_social(w,'{"kind":"configure","channel":"ig_form","account":"123","mode":"auto"}');
  -- The other way round: stored as Instagram, which is off now, and its form is listed nowhere.
  perform public.crm_social_receive(w,'ig_form','123','{"ref":"924","form":"97","fetchFailed":"token"}');
  perform public.crm_social(w,'{"kind":"configure","channel":"ig_form","account":"123","mode":"off"}');
  result:=public.crm_social_receive(w,'fb_form','123','{"ref":"924","form":"97","name":"Adam","phone":"+201000000924","unlisted":"true"}')->>'status';
  if result<>'review' or (select string_agg(channel||' '||state,',') from private.crm_submissions where workspace_id=w and ref='924')<>'fb_form review' then raise exception 'A lead from Instagram is there twice: %',result; end if;
  perform public.crm_social(w,'{"kind":"configure","channel":"ig_form","account":"123","mode":"auto"}');

  -- A form without a phone question can be accepted, and says that the number is missing.
  perform public.crm_social_receive(w,'fb_form','123','{"ref":"903","form":"10","name":"Sara","phone":"","note":"email: sara@example.test"}');
  result:=public.crm_social(w,jsonb_build_object('kind','accept','id',(select id from private.crm_submissions where workspace_id=w and ref='903'),'name','Sara','phone','','interest','Villa'))->>'status';
  if result<>'inserted' or not exists(select from public.crm_leads l join private.crm_assignment_reviews r on r.workspace_id=w and r.lead_id=l.id where l.workspace_id=w and l.interest='Villa' and r.reason like '%Check the phone number%')
    then raise exception 'A lead without a phone could not be accepted: %',result; end if;

  -- A paid lead is not hidden behind a hundred comments.
  perform public.crm_social(w,'{"kind":"configure","channel":"fb_comment","account":"123","mode":"review"}');
  for n in 1..101 loop perform public.crm_social_receive(w,'fb_comment','123',jsonb_build_object('ref','c'||n,'sender','s'||n)); end loop;
  perform public.crm_social_receive(w,'fb_form','123','{"ref":"904","form":"10","name":"Late","phone":""}');
  if not public.crm_social(w,'{"kind":"review"}')->'events' @> '[{"input":{"ref":"904"}}]' then raise exception 'Comments hide a paid lead'; end if;

  -- With sharing on, a lead that failed first and is accepted by a person is reported to Meta. A disconnected Page captures nothing.
  select p.revision into revision from private.crm_meta_pages p where p.workspace_id=w;
  perform public.crm_meta_manage(w,boss,page||jsonb_build_object('instagram','999','forms',array['12','10'],'dataset','777','secret','sealed','revision',revision));
  perform public.crm_social_receive(w,'fb_form','123','{"ref":"908","form":"10","name":"Hana","phone":"12"}');
  if (select state from private.crm_submissions where workspace_id=w and ref='908')<>'failed' then raise exception 'A wrong number did not fail'; end if;
  result:=public.crm_social(w,jsonb_build_object('kind','accept','id',(select id from private.crm_submissions where workspace_id=w and ref='908'),'phone','+201000000908'))->>'status';
  if result<>'inserted' or not exists(select from private.crm_conversions where workspace_id=w and ref='908') then raise exception 'A corrected lead is not reported: %',result; end if;
  select p.revision into revision from private.crm_meta_pages p where p.workspace_id=w;
  perform public.crm_meta_manage(w,boss,jsonb_build_object('kind','remove','account','123','revision',revision));
  if exists(select from private.crm_channels where workspace_id=w and account='123' and mode<>'off') then raise exception 'A disconnected Page still captures'; end if;
end $$;

-- The token of a Page has no end date, the one of the person who signed in has. A weaker second run keeps the figures of the day.
do $$
declare w uuid:=gen_random_uuid(); boss uuid:=gen_random_uuid(); rev uuid; fb uuid; ig uuid; job record; kept private.social_snapshots; n int;
begin
  insert into auth.users(id,email,email_confirmed_at) values(boss,'owner@lead-connections.test',now());
  update private.account_approvals set approved_at=now() where user_id=boss;
  insert into public.organizations(id,name) values(w,'Figures');
  insert into public.workspaces(id,organization_id,name) values(w,w,'Figures');
  insert into public.workspace_members(workspace_id,user_id,role) values(w,boss,'owner');
  perform public.set_meta_graph_token(w,boss,'fixture-only',now()+interval '60 days');
  select revision into rev from private.workspace_meta_credentials where workspace_id=w;
  fb:=public.social_connect(w,boss,'facebook','7001','Page',rev,'fixture-only'); ig:=public.social_connect(w,boss,'instagram','7002','Profile',rev,null);
  if (select v.decrypted_secret::jsonb->>'expires_at' from private.social_accounts a join vault.decrypted_secrets v on v.id=a.secret_id where a.id=fb) is not null
    or (select v.decrypted_secret::jsonb->>'expires_at' from private.social_accounts a join vault.decrypted_secrets v on v.id=a.secret_id where a.id=ig) is null
    then raise exception 'The end dates of the tokens are wrong'; end if;
  select * into strict job from public.claim_social_jobs() where account=fb;
  perform public.finish_social_job(fb,job.lease,'current','{"followers":10,"views":90}','[{"id":"1"}]');
  update private.social_accounts set due_at=now()-interval '1 minute' where id=fb;
  select * into strict job from public.claim_social_jobs() where account=fb;
  perform public.finish_social_job(fb,job.lease,'partial','{"followers":11,"views":null}','[]');
  select * into strict kept from private.social_snapshots where account_id=fb;
  if kept.metrics<>'{"followers":11,"views":90}' or kept.content<>'[{"id":"1"}]' then raise exception 'The evening run emptied the morning: %',to_jsonb(kept); end if;
  update private.social_accounts set due_at=now()-interval '1 minute' where id=fb;
  select * into strict job from public.claim_social_jobs() where account=fb;
  perform public.finish_social_job(fb,job.lease,'current','{"followers":12,"views":null}','[]');
  select * into strict kept from private.social_snapshots where account_id=fb;
  if kept.metrics<>'{"followers":12,"views":null}' or kept.content<>'[]' then raise exception 'A full run did not replace the day: %',to_jsonb(kept); end if;

  -- A Page whose token Meta refuses is asked twice a day, a working one every five minutes until the day is there.
  perform public.select_meta_page(w,boss,rev,'7001','Page','fixture-only',null,null);
  update public.meta_portfolios set status='access',last_attempt=now()-interval '1 hour' where workspace_id=w;
  select count(*) into n from public.pending_meta_snapshots(20) p where p.workspace_id=w;
  update public.meta_portfolios set last_attempt=now()-interval '13 hours' where workspace_id=w;
  if n<>0 or not exists(select from public.pending_meta_snapshots(20) p where p.workspace_id=w) then raise exception 'A refused Page is asked too often or never'; end if;
  update public.meta_portfolios set status='ready',last_attempt=now()-interval '6 minutes' where workspace_id=w;
  if not exists(select from public.pending_meta_snapshots(20) p where p.workspace_id=w) then raise exception 'A working Page waits too long'; end if;
end $$;
rollback;
