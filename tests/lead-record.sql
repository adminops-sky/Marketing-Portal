begin;
create function pg_temp.as_user(id uuid) returns void language sql as $$ select set_config('request.jwt.claim.sub',id::text,true) $$;
create function pg_temp.act(wid uuid,cmd jsonb,token uuid default gen_random_uuid()) returns uuid language sql as $$ select (public.crm_command(wid,token,cmd)->>'id')::uuid $$;
create function pg_temp.seen(wid uuid,lid uuid) returns integer language sql as $$ select (public.crm_record(wid,lid,'read')->>'version')::int $$;
create function pg_temp.file(wid uuid,cmd jsonb) returns jsonb language plpgsql as $$ begin return public.crm_file(wid,cmd); end $$;
create function pg_temp.refused(query text,code text,words text default '') returns void language plpgsql as $$ begin
  begin execute query;
  exception when others then
    if sqlstate=code and strpos(sqlerrm,words)>0 then return; end if;
    raise exception '% gave % %, expected % %',query,sqlstate,sqlerrm,code,words; end;
  raise exception 'Accepted: %',query;
end $$;

do $$
declare
  a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); boss uuid:=gen_random_uuid(); mgr uuid:=gen_random_uuid();
  rep uuid:=gen_random_uuid(); peer uuid:=gen_random_uuid(); blind uuid:=gen_random_uuid(); reader uuid:=gen_random_uuid(); helper uuid:=gen_random_uuid(); outsider uuid:=gen_random_uuid();
  lid uuid; other uuid; far uuid; token uuid; f uuid; f2 uuid; v jsonb; e jsonb; n int; outcome text; person uuid; code text;
begin
  insert into auth.users(id,email,email_confirmed_at) select id,id||'@record.test',now() from unnest(array[boss,mgr,rep,peer,blind,reader,helper,outsider]) id;
  update private.account_approvals set approved_at=now() where approved_at is null;
  insert into public.organizations(id,name) values(a,'Records');
  insert into public.workspaces(id,organization_id,name) values(a,a,'One'),(b,a,'Two');
  insert into public.workspace_members(workspace_id,user_id,role,display_name) values(a,boss,'admin','Boss'),(b,outsider,'admin','Outsider'),
    (a,mgr,'member','Manager'),(a,rep,'member','Rep'),(a,peer,'member','Peer'),(a,blind,'member','Blind'),(a,reader,'member','Reader'),(a,helper,'member','Helper');
  insert into tests.crm_access(workspace_id,user_id,role_code,teams) values
    (a,mgr,'sales_manager','{East}'),(a,rep,'sales_agent','{East}'),(a,peer,'sales_agent','{East}');
  perform pg_temp.as_user(boss);
  for person,e in values (blind,'["edit","edit_team","history"]'::jsonb),(reader,'["contacts"]'),(helper,'["contacts","edit"]') loop
    perform public.crm_update(a,(public.crm_settings(a)->>'revision')::uuid,jsonb_build_object('kind','role','name','Role '||person,'scope','workspace','permissions',e));
    select r->>'code' into strict code from jsonb_array_elements(public.crm_settings(a)->'roles') r where r->>'name'='Role '||person;
    perform public.crm_update(a,(public.crm_settings(a)->>'revision')::uuid,jsonb_build_object('kind','member','id',person,'code',code,'teams','[]'::jsonb));
  end loop;
  lid:=pg_temp.act(a,jsonb_build_object('kind','create','name','Test','phone','+201000000001','interest','Villa','owner',rep,'team','East',
    'source','Meta','campaign','Spring','form','Homes','ad','Blue'));
  other:=pg_temp.act(a,jsonb_build_object('kind','create','name','Other','phone','+201000000002','interest','Villa','owner',rep,'team','East'));
  perform pg_temp.as_user(outsider);
  far:=pg_temp.act(b,jsonb_build_object('kind','create','name','Far','phone','+201000000003','interest','Villa','owner',outsider,'team','General'));

  -- 1. Two people open the same lead. The one who saves second is told, and nothing of theirs is stored.
  perform pg_temp.as_user(rep);
  n:=pg_temp.seen(a,lid);
  if n is null then raise exception 'No version'; end if;
  token:=gen_random_uuid();
  perform pg_temp.act(a,jsonb_build_object('kind','note','id',lid,'note','First window','seen',n),token);
  if (pg_temp.seen(a,lid)>n) is not true then raise exception 'A note did not count'; end if;
  perform pg_temp.act(a,jsonb_build_object('kind','note','id',lid,'note','First window','seen',n),token);
  if (select count(*) from private.crm_activity where lead_id=lid and kind='note')<>1 then raise exception 'A resent save was stored twice'; end if;
  perform pg_temp.as_user(mgr);
  foreach outcome in array array['{"kind":"note","note":"Second window"}','{"kind":"call","outcome":"Connected"}','{"kind":"move","stage":"working"}',
    '{"kind":"rating","rating":"hot"}','{"kind":"followup","due":"2030-01-01T10:00"}','{"kind":"profile","name":"Changed"}'] loop
    perform pg_temp.refused(format('select pg_temp.act(%L,%L)',a,outcome::jsonb||jsonb_build_object('id',lid,'seen',n)),'PT409','This lead changed');
  end loop;
  if exists(select from private.crm_activity where lead_id=lid and author_id=mgr) then raise exception 'A late save was stored'; end if;
  perform pg_temp.act(a,jsonb_build_object('kind','note','id',lid,'note','Second window','seen',pg_temp.seen(a,lid)));
  perform pg_temp.act(a,jsonb_build_object('kind','rating','id',lid,'rating','hot'));
  -- WhatsApp has its own path and the same check.
  perform pg_temp.as_user(rep);
  perform pg_temp.refused(format('select pg_temp.act(%L,%L)',a,jsonb_build_object('kind','whatsapp','id',lid,'outcome','Sent','seen',n)),'PT409','This lead changed');
  -- Someone who may not see the lead learns nothing about it.
  perform pg_temp.as_user(peer);
  perform pg_temp.refused(format('select pg_temp.act(%L,%L)',a,jsonb_build_object('kind','note','id',lid,'note','x','seen',n)),'42501');
  perform pg_temp.as_user(outsider);
  perform pg_temp.refused(format('select pg_temp.act(%L,%L)',b,jsonb_build_object('kind','note','id',lid,'note','x','seen',n)),'42501');

  -- 2. Every call result saves in one step: result, stage, note, next follow-up and the old follow-ups.
  perform pg_temp.as_user(rep);
  for outcome in select k from private.crm_rules(a) r,jsonb_object_keys(r->'outcomes') k where k<>'Meeting scheduled' loop
    perform pg_temp.act(a,jsonb_build_object('kind','call','id',lid,'outcome',outcome,'note','Said '||outcome,'reason','Reason','next','Next',
      'due',now()+interval '1 day','finish',true));
    select x.event into strict e from private.crm_activity x where lead_id=lid and kind='call' order by occurred_at desc,id limit 1;
    if (select count(*) from private.crm_tasks where lead_id=lid and state='scheduled')<>1 then raise exception 'Open follow-ups after %',outcome; end if;
  end loop;
  n:=(select count(*) from private.crm_tasks where lead_id=lid and state='done');
  if n<>(select count(*)-2 from private.crm_rules(a) r,jsonb_object_keys(r->'outcomes') k) then raise exception 'Completed %',n; end if;
  if (select sum((event->>'completed')::int) from private.crm_activity where lead_id=lid and kind='call') is distinct from n then raise exception 'The history does not say it'; end if;

  -- 3. A follow-up can change the stage too. Meetings and other leads keep their dates, and nothing is completed unless asked.
  perform pg_temp.act(a,jsonb_build_object('kind','followup','id',other,'due',now()+interval '1 day'));
  insert into private.crm_tasks(workspace_id,lead_id,kind,due) values(a,lid,'meeting',now()+interval '2 days');
  token:=gen_random_uuid();
  perform pg_temp.act(a,jsonb_build_object('kind','followup','id',lid,'note','Send the plan','stage','meeting','due',now()+interval '3 days','finish',true),token);
  perform pg_temp.act(a,jsonb_build_object('kind','followup','id',lid,'note','Send the plan','stage','meeting','due',now()+interval '3 days','finish',true),token);
  if (select (stage,qualified_at is not null)::text from public.crm_lead_records where id=lid) is distinct from '(meeting,t)' then raise exception 'Stage'; end if;
  if (select array_agg(kind order by kind) from private.crm_tasks where lead_id=lid and state='scheduled') is distinct from array['followup','meeting'] then raise exception 'Open tasks'; end if;
  if (select due from private.crm_tasks where lead_id=lid and state='scheduled' and kind='followup') is distinct from now()+interval '3 days' then raise exception 'The new follow-up was completed'; end if;
  if (select count(*) from private.crm_tasks where lead_id=other and state='scheduled')<>1 then raise exception 'Another lead lost its follow-up'; end if;
  select x.event into strict e from private.crm_activity x where lead_id=lid and kind='followup' order by occurred_at desc,id limit 1;
  if (e->>'note',e->>'completed') is distinct from ('Send the plan','1') or e->>'stage' is null then raise exception 'One line in the history %',e; end if;
  perform pg_temp.act(a,jsonb_build_object('kind','followup','id',lid,'due',now()+interval '4 days'));
  if (select count(*) from private.crm_tasks where lead_id=lid and state='scheduled' and kind='followup')<>2 then raise exception 'Completed without asking'; end if;
  perform pg_temp.act(a,jsonb_build_object('kind','whatsapp','id',lid,'outcome','Sent','note','Brochure','stage','re-call','due',now()+interval '5 days','finish',true));
  if (select stage from public.crm_lead_records where id=lid) is distinct from 're-call'
    or (select array_agg(due) from private.crm_tasks where lead_id=lid and state='scheduled' and kind='followup') is distinct from array[now()+interval '5 days'] then raise exception 'WhatsApp in one step'; end if;
  -- A stage that needs more details stops the whole save.
  n:=(select count(*) from private.crm_activity where lead_id=lid);
  perform pg_temp.refused(format('select pg_temp.act(%L,%L)',a,jsonb_build_object('kind','followup','id',lid,'due',now()+interval '6 days','stage','won','finish',true)),'23514');
  perform pg_temp.refused(format('select pg_temp.act(%L,%L)',a,jsonb_build_object('kind','whatsapp','id',lid,'outcome','Sent','stage','won')),'23514');
  if (select count(*) from private.crm_activity where lead_id=lid)<>n or (select count(*) from private.crm_tasks where lead_id=lid and state='scheduled')<>2 then raise exception 'Half a save'; end if;

  -- 4. The record names every owner and every source.
  perform pg_temp.as_user(boss);
  perform pg_temp.act(a,jsonb_build_object('kind','transfer','id',other,'owner',peer,'team','East','reason','On holiday'));
  v:=public.crm_record(a,other,'read');
  if jsonb_array_length(v->'owners')<>2 or (v#>>'{owners,0,name}',v#>>'{owners,0,by}',v#>>'{owners,0,reason}') is distinct from ('Peer','Boss','On holiday')
    or v#>>'{owners,0,until}' is not null or v#>>'{owners,1,name}' is distinct from 'Rep' or v#>>'{owners,1,until}' is null then raise exception 'Owners %',v->'owners'; end if;
  v:=public.crm_record(a,lid,'read');
  if (v#>>'{sources,0,source}',v#>>'{sources,0,campaign}',v#>>'{sources,0,form}',v#>>'{sources,0,ad}',v#>>'{sources,0,by}') is distinct from ('Meta','Spring','Homes','Blue','Boss')
    then raise exception 'Sources %',v->'sources'; end if;
  if public.crm_record(a,lid,'search') ?| array['owners','sources','files'] then raise exception 'Lists carry the record'; end if;

  -- 5. A lead's file follows the lead. The person who works on it adds a file, and the history says so.
  perform pg_temp.as_user(rep);
  n:=pg_temp.seen(a,lid);
  f:=(pg_temp.file(a,jsonb_build_object('kind','add','lead',lid,'name','Contract.pdf','format','pdf','bytes',2000))->>'file')::uuid;
  if public.crm_record(a,lid,'read')->'files' is distinct from '[]' then raise exception 'A file that has not arrived is listed'; end if;
  perform pg_temp.refused(format('select pg_temp.file(%L,%L)',a,jsonb_build_object('kind','open','file',f)),'42501');
  perform pg_temp.as_user(mgr);
  perform pg_temp.refused(format('select pg_temp.file(%L,%L)',a,jsonb_build_object('kind','done','file',f)),'42501');
  perform pg_temp.as_user(rep);
  perform pg_temp.file(a,jsonb_build_object('kind','done','file',f));
  perform pg_temp.refused(format('select pg_temp.file(%L,%L)',a,jsonb_build_object('kind','done','file',f)),'42501');
  v:=public.crm_record(a,lid,'read')#>'{files,0}';
  if (v->>'id',v->>'name',v->>'by',(v->>'bytes')::int) is distinct from (f::text,'Contract.pdf','Rep',2000) then raise exception 'File %',v; end if;
  if (select event->>'name' from private.crm_activity where lead_id=lid and kind='file added') is distinct from 'Contract.pdf' then raise exception 'Not in the history'; end if;
  if pg_temp.file(a,jsonb_build_object('kind','open','file',f)) is distinct from jsonb_build_object('file',f,'format','pdf') then raise exception 'Own file'; end if;
  f2:=(pg_temp.file(a,jsonb_build_object('kind','add','lead',lid,'name','Broken.pdf','format','pdf','bytes',2000))->>'file')::uuid;
  perform pg_temp.file(a,jsonb_build_object('kind','failed','file',f2));
  if jsonb_array_length(public.crm_record(a,lid,'read')->'files')<>1 or not exists(select from private.workspace_asset_cleanup where object_id=f2) then raise exception 'Failed upload'; end if;
  perform pg_temp.refused(format('select pg_temp.file(%L,%L)',a,jsonb_build_object('kind','add','lead',lid,'name','Virus.exe','format','exe','bytes',2000)),'23514');
  perform pg_temp.refused(format('select pg_temp.file(%L,%L)',a,jsonb_build_object('kind','add','lead',lid,'name','Big.pdf','format','pdf','bytes',4000000)),'23514');

  -- 6. Who sees the lead with its contact details opens the file. Nobody else does, whatever they may do on the Files page.
  foreach person in array array[mgr,boss] loop
    perform pg_temp.as_user(person);
    if pg_temp.file(a,jsonb_build_object('kind','open','file',f))->>'format' is distinct from 'pdf' then raise exception 'Leader refused'; end if;
  end loop;
  foreach person in array array[peer,blind,outsider] loop
    perform pg_temp.as_user(person);
    foreach outcome in array array['open','remove','done','failed'] loop
      perform pg_temp.refused(format('select pg_temp.file(%L,%L)',a,jsonb_build_object('kind',outcome,'file',f)),'42501');
      perform pg_temp.refused(format('select pg_temp.file(%L,%L)',b,jsonb_build_object('kind',outcome,'file',f)),'42501');
    end loop;
    perform pg_temp.refused(format('select pg_temp.file(%L,%L)',a,jsonb_build_object('kind','add','lead',lid,'name','x.pdf','format','pdf','bytes',9)),'42501');
  end loop;
  -- Reading a lead is not enough to change its files, and neither is the right to edit your own leads.
  foreach person in array array[reader,helper] loop
    perform pg_temp.as_user(person);
    if pg_temp.file(a,jsonb_build_object('kind','open','file',f)) is null then raise exception 'Reader refused'; end if;
    if public.crm_record(a,lid,'read') ? 'owners' then raise exception 'Past owners without the right to see the history'; end if;
    perform pg_temp.refused(format('select pg_temp.file(%L,%L)',a,jsonb_build_object('kind','add','lead',lid,'name','x.pdf','format','pdf','bytes',9)),'42501');
    perform pg_temp.refused(format('select pg_temp.file(%L,%L)',a,jsonb_build_object('kind','remove','file',f)),'42501');
  end loop;
  perform pg_temp.as_user(blind);
  if public.crm_record(a,lid,'read') is null or public.crm_record(a,lid,'read') ? 'files' then raise exception 'File names without contact details'; end if;
  perform pg_temp.refused(format('select pg_temp.file(%L,%L)',a,jsonb_build_object('kind','add','lead',far,'name','x.pdf','format','pdf','bytes',9)),'42501');
  -- A file cannot point at a lead of another workspace, even from inside the database.
  perform pg_temp.refused(format('insert into public.workspace_assets(workspace_id,lead_id,object_name,file_format,byte_size) values(%L,%L,%L,%L,9)',a,far,'x','pdf'),'23503');

  -- 7. The Files page, its functions and its notices leave a lead's files alone.
  perform pg_temp.as_user(boss);
  insert into public.workspace_assets(workspace_id,created_by,object_name,file_format,byte_size,state) values(a,boss,'Shared.pdf','pdf',9,'ready') returning id into f2;
  set local role authenticated;
  if (select array_agg(object_name) from public.workspace_assets where workspace_id=a) is distinct from array['Shared.pdf'] then raise exception 'Files page'; end if;
  perform pg_temp.refused(format('select public.remove_workspace_asset(%L,%L,%L)',a,f,f),'P0002');
  perform pg_temp.refused(format('select public.reserve_workspace_asset_replacement(%L,%L,%L,%L,%L,9)',a,f,f,'x.pdf','pdf'),'P0002');
  reset role;
  if (select array_agg(distinct resource_id) from private.portal_notification_events where workspace_id=a and area='file') is distinct from array[f2] then raise exception 'File notice'; end if;
  perform pg_temp.as_user(rep);
  f2:=(pg_temp.file(a,jsonb_build_object('kind','add','lead',lid,'name','Plan.png','format','png','bytes',9))->>'file')::uuid;
  perform pg_temp.refused(format('select public.finish_workspace_asset(%L,%L,true)',a,f2),'42501');
  perform pg_temp.as_user(boss);
  f2:=(pg_temp.file(a,jsonb_build_object('kind','add','lead',lid,'name','Map.png','format','png','bytes',9))->>'file')::uuid;
  perform pg_temp.refused(format('select public.finish_workspace_asset(%L,%L,true)',a,f2),'P0002');

  -- 8. The person who added a file, or someone who leads the team, takes it away. Its storage is cleared too.
  perform pg_temp.file(a,jsonb_build_object('kind','done','file',f2));
  perform pg_temp.as_user(rep);
  perform pg_temp.refused(format('select pg_temp.file(%L,%L)',a,jsonb_build_object('kind','remove','file',f2)),'42501');
  if pg_temp.file(a,jsonb_build_object('kind','remove','file',f)) is distinct from jsonb_build_object('file',f) then raise exception 'Own file stays'; end if;
  if exists(select from public.workspace_assets where id=f) or not exists(select from private.workspace_asset_cleanup where object_id=f) then raise exception 'Removed file'; end if;
  if (select event->>'name' from private.crm_activity where lead_id=lid and kind='file removed') is distinct from 'Contract.pdf' then raise exception 'Removal not in the history'; end if;
  -- A deleted lead hides its files, and restoring it brings them back.
  perform pg_temp.as_user(boss);
  update public.crm_lead_records set deleted_at=now(),deleted_by=boss where id=lid;
  perform pg_temp.refused(format('select pg_temp.file(%L,%L)',a,jsonb_build_object('kind','open','file',f2)),'42501');
  update public.crm_lead_records set deleted_at=null,deleted_by=null where id=lid;
  if pg_temp.file(a,jsonb_build_object('kind','open','file',f2)) is null then raise exception 'Restored lead lost its file'; end if;
  delete from public.crm_lead_records where id=lid;
  if exists(select from public.workspace_assets where id=f2) or not exists(select from private.workspace_asset_cleanup where object_id=f2) then raise exception 'File outlived its lead'; end if;

  -- More than eight uploads in a minute have to wait.
  perform pg_temp.as_user(mgr);
  for n in 1..8 loop perform pg_temp.file(a,jsonb_build_object('kind','add','lead',other,'name',n||'.pdf','format','pdf','bytes',9)); end loop;
  perform pg_temp.refused(format('select pg_temp.file(%L,%L)',a,jsonb_build_object('kind','add','lead',other,'name','9.pdf','format','pdf','bytes',9)),'PT429');

  -- 9. Signed out, nothing works.
  if has_function_privilege('anon','public.crm_file(uuid,jsonb)','execute') or has_function_privilege('anon','private.crm_file(uuid,jsonb)','execute') then raise exception 'Signed out may call it'; end if;
  perform set_config('request.jwt.claim.sub','',true);
  set local role anon;
  perform pg_temp.refused(format('select public.crm_file(%L,%L)',a,'{"kind":"open"}'),'42501');
  perform pg_temp.refused('select id from public.workspace_assets','42501');
  reset role;
end $$;
rollback;
