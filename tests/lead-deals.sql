begin;
create function pg_temp.as_user(id uuid) returns void language sql as $$ select set_config('request.jwt.claim.sub',id::text,true) $$;
create function pg_temp.act(wid uuid,cmd jsonb,token uuid default gen_random_uuid()) returns uuid language sql as $$ select (public.crm_command(wid,token,cmd)->>'id')::uuid $$;
create function pg_temp.read(wid uuid,lid uuid) returns jsonb language sql as $$ select public.crm_record(wid,lid,'read') $$;
create function pg_temp.page(wid uuid,filter jsonb) returns jsonb language sql as $$ select public.crm_find(wid,'crmDeals',filter,0)->'listing' $$;
-- The names on the deals page, in order.
create function pg_temp.names(wid uuid,filter jsonb) returns text language sql as $$
  select coalesce(string_agg(x->>'name',',' order by n),'') from jsonb_array_elements(pg_temp.page(wid,filter)#>'{deals,rows}') with ordinality r(x,n) $$;
create function pg_temp.deal(wid uuid,lid uuid,title text) returns jsonb language sql as $$
  select x from jsonb_array_elements(pg_temp.read(wid,lid)->'deals') x where x->>'name'=title $$;
create function pg_temp.refused(query text,code text,words text default '') returns void language plpgsql as $$ begin
  begin execute query;
  exception when others then
    if sqlstate=code and strpos(sqlerrm,words)>0 then return; end if;
    raise exception '% gave % %, expected % %',query,sqlstate,sqlerrm,code,words; end;
  raise exception 'Accepted: %',query;
end $$;

do $$
declare
  a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); boss uuid:=gen_random_uuid(); mgr uuid:=gen_random_uuid(); rep uuid:=gen_random_uuid();
  peer uuid:=gen_random_uuid(); reader uuid:=gen_random_uuid(); outsider uuid:=gen_random_uuid();
  lid uuid; other uuid; far uuid; one uuid; two uuid; token uuid:=gen_random_uuid(); d jsonb; r jsonb; code text; n int; since text; bad jsonb; cfg jsonb;
  m text:=to_char(now() at time zone 'Africa/Cairo','YYYY-MM');
begin
  insert into auth.users(id,email,email_confirmed_at) select id,id||'@deals.test',now() from unnest(array[boss,mgr,rep,peer,reader,outsider]) id;
  update private.account_approvals set approved_at=now() where approved_at is null;
  insert into public.organizations(id,name) values(a,'Deals');
  insert into public.workspaces(id,organization_id,name) values(a,a,'One'),(b,a,'Two');
  insert into public.workspace_members(workspace_id,user_id,role,display_name) values(a,boss,'admin','Boss'),(b,outsider,'admin','Outsider'),
    (a,mgr,'member','Manager'),(a,rep,'member','Rep'),(a,peer,'member','Peer'),(a,reader,'member','Reader');
  insert into tests.crm_access(workspace_id,user_id,role_code,teams) values(a,mgr,'sales_manager','{East}'),(a,rep,'sales_agent','{East}'),(a,peer,'sales_agent','{East}');
  perform pg_temp.as_user(boss);
  perform public.crm_update(a,(public.crm_settings(a)->>'revision')::uuid,'{"kind":"role","name":"Reader","scope":"workspace","permissions":["contacts","history"]}');
  select x->>'code' into strict code from jsonb_array_elements(public.crm_settings(a)->'roles') x where x->>'name'='Reader';
  perform public.crm_update(a,(public.crm_settings(a)->>'revision')::uuid,jsonb_build_object('kind','member','id',reader,'code',code,'teams','[]'::jsonb));
  lid:=pg_temp.act(a,jsonb_build_object('kind','create','name','Test','phone','+201000000001','interest','Villa','owner',rep,'team','East','source','Meta'));
  other:=pg_temp.act(a,jsonb_build_object('kind','create','name','Other','phone','+201000000002','interest','Office','owner',rep,'team','East','source','Website'));
  perform public.crm_targets(a,jsonb_build_object('kind','save','month',m,'measure','won','owner',rep,'amount',5));
  perform public.crm_targets(a,jsonb_build_object('kind','save','month',m,'measure','revenue','team','East','amount',5000,'currency','EGP'));
  perform pg_temp.as_user(outsider);
  far:=pg_temp.act(b,jsonb_build_object('kind','create','name','Far','phone','+201000000003','interest','Villa','owner',outsider,'team','General'));
  perform pg_temp.act(b,jsonb_build_object('kind','deal','id',far,'name','Far deal','value','70','currency','EGP'));

  -- 1. A lead can have several deals, each with its own name, amount and stage.
  perform pg_temp.as_user(rep);
  if pg_temp.read(a,lid)->'deals' is distinct from '[]' then raise exception 'Starts with %',pg_temp.read(a,lid)->'deals'; end if;
  perform pg_temp.act(a,jsonb_build_object('kind','deal','id',lid,'name',' Sea villa ','value','1000.50','currency','EGP','expected','2030-03-05'));
  perform pg_temp.act(a,jsonb_build_object('kind','deal','id',lid,'name','Garden villa','stage','analysis'));
  if jsonb_array_length(pg_temp.read(a,lid)->'deals')<>2 then raise exception 'Two deals %',pg_temp.read(a,lid)->'deals'; end if;
  d:=pg_temp.deal(a,lid,'Sea villa'); one:=d->>'id'; two:=pg_temp.deal(a,lid,'Garden villa')->>'id';
  if not d @> '{"stage":"new","amount":1000.50,"currency":"EGP","expected":"2030-03-05","closed_at":null}' then raise exception 'First deal %',d; end if;
  if not pg_temp.deal(a,lid,'Garden villa') @> '{"stage":"analysis","amount":null,"currency":null}' then raise exception 'Second deal'; end if;
  foreach bad in array array['{}','{"name":" "}','{"name":"x","value":"-1","currency":"EGP"}','{"name":"x","value":"5"}','{"name":"x","value":"5","currency":"egp"}',
    '{"name":"x","value":"1e9","currency":"EGP"}','{"name":"x","stage":"closed"}','{"name":"x","stage":"lost"}']::jsonb[] loop
    perform pg_temp.refused(format('select pg_temp.act(%L,%L)',a,bad||jsonb_build_object('kind','deal','id',lid)),'23514');
  end loop;
  perform pg_temp.refused(format('select pg_temp.act(%L,%L)',a,jsonb_build_object('kind','deal','id',lid,'name',repeat('x',201))),'23514');

  -- 2. A change keeps what it does not mention, and says so in the history.
  perform pg_temp.act(a,jsonb_build_object('kind','deal','id',lid,'deal',one,'stage','negotiation'));
  if not pg_temp.deal(a,lid,'Sea villa') @> '{"stage":"negotiation","amount":1000.50,"expected":"2030-03-05"}' then raise exception 'Moved %',pg_temp.deal(a,lid,'Sea villa'); end if;
  if not pg_temp.read(a,lid)#>'{timeline,0}' @> '{"kind":"deal","event":{"name":"Sea villa","from":"New","stage":"Negotiation"}}' then raise exception 'History %',pg_temp.read(a,lid)#>'{timeline,0}'; end if;
  perform pg_temp.act(a,jsonb_build_object('kind','deal','id',lid,'deal',one,'value','','expected',''));
  if not pg_temp.deal(a,lid,'Sea villa') @> '{"amount":null,"currency":null,"expected":null}' then raise exception 'Not cleared'; end if;

  -- 3. A lost deal needs a reason, leaves the lead open, and can come back.
  perform pg_temp.refused(format('select pg_temp.act(%L,%L)',a,jsonb_build_object('kind','deal','id',lid,'deal',one,'stage','lost','reason',' ')),'23514','reason');
  perform pg_temp.act(a,jsonb_build_object('kind','deal','id',lid,'deal',one,'stage','lost','reason','Too expensive'));
  d:=pg_temp.deal(a,lid,'Sea villa');
  if d->>'reason'<>'Too expensive' or d->>'closed_at' is null or pg_temp.read(a,lid)->>'closed' is not null then raise exception 'Lost deal %',d; end if;
  if exists(select from private.crm_activity where lead_id=lid and kind='lost') then raise exception 'A lost deal counted as a lost lead'; end if;
  perform pg_temp.act(a,jsonb_build_object('kind','deal','id',lid,'deal',one,'stage','proposal'));
  if not pg_temp.deal(a,lid,'Sea villa') @> '{"stage":"proposal","reason":null,"closed_at":null}' then raise exception 'Deal not reopened'; end if;

  -- 4. A lost lead takes its open deals with it. Reopening the lead brings back only those.
  perform pg_temp.act(a,jsonb_build_object('kind','deal','id',lid,'name','Old villa','stage','lost','reason','Sold to someone else'));
  perform pg_temp.act(a,jsonb_build_object('kind','deal','id',lid,'deal',two,'value','250','currency','EGP','expected','2030-04-02'));
  perform pg_temp.act(a,jsonb_build_object('kind','move','id',lid,'stage','low-budget','reason','No money'));
  d:=pg_temp.deal(a,lid,'Garden villa');
  if not d @> '{"stage":"lost","amount":250,"currency":"EGP","expected":"2030-04-02"}' then raise exception 'Losing the lead erased its deal %',d; end if;
  r:=pg_temp.read(a,lid);
  if r->>'closed'<>'lost' or r->>'lost_reason'<>'No money' or not pg_temp.deal(a,lid,'Sea villa') @> '{"stage":"lost","reason":"No money"}'
    or not pg_temp.deal(a,lid,'Old villa') @> '{"stage":"lost","reason":"Sold to someone else"}' then raise exception 'Lost lead %',r; end if;
  perform pg_temp.refused(format('select pg_temp.act(%L,%L)',a,jsonb_build_object('kind','deal','id',lid,'name','New')),'23514','closed');
  perform pg_temp.act(a,jsonb_build_object('kind','move','id',lid,'stage','working'));
  r:=pg_temp.read(a,lid);
  if r->>'closed' is not null or r->>'lost_reason' is not null or not pg_temp.deal(a,lid,'Sea villa') @> '{"stage":"proposal","reason":null,"closed_at":null}'
    or not pg_temp.deal(a,lid,'Garden villa') @> '{"stage":"analysis","amount":250,"currency":"EGP","expected":"2030-04-02"}' or pg_temp.deal(a,lid,'Old villa')->>'stage'<>'lost' then raise exception 'Reopened lead %',r; end if;
  perform pg_temp.act(a,jsonb_build_object('kind','deal','id',lid,'deal',two,'value','','expected',''));

  -- An edit of a closed deal keeps the day it closed.
  update private.crm_deals set closed_at='2026-02-03Z' where lead_id=lid and name='Old villa';
  perform pg_temp.act(a,jsonb_build_object('kind','deal','id',lid,'deal',pg_temp.deal(a,lid,'Old villa')->>'id','reason','Sold to someone'));
  if not pg_temp.deal(a,lid,'Old villa') @> '{"reason":"Sold to someone"}' or (pg_temp.deal(a,lid,'Old villa')->>'closed_at')::timestamptz<>'2026-02-03Z' then raise exception 'Closing date moved'; end if;

  -- 5. Winning needs an amount. It moves the lead to Done deal and makes the person a customer, once.
  perform pg_temp.refused(format('select pg_temp.act(%L,%L)',a,jsonb_build_object('kind','deal','id',lid,'deal',one,'stage','won')),'23514','amount');
  perform pg_temp.act(a,jsonb_build_object('kind','deal','id',lid,'deal',one,'stage','won','value','1000','currency','EGP'),token);
  perform pg_temp.act(a,jsonb_build_object('kind','deal','id',lid,'deal',one,'stage','won','value','1000','currency','EGP'),token);
  perform pg_temp.refused(format('select pg_temp.act(%L,%L)',a,jsonb_build_object('kind','deal','id',lid,'deal',one,'stage','won','value','2000','currency','EGP')),'23514','won');
  perform pg_temp.refused(format('select pg_temp.act(%L,%L)',a,jsonb_build_object('kind','deal','id',lid,'deal',one,'stage','new')),'23514','won');
  r:=pg_temp.read(a,lid); since:=r->>'customerSince';
  if not r @> '{"stage":"won","closed":"won"}' or r->>'qualified_at' is null or since is null then raise exception 'Won lead %',r; end if;
  if (select count(*) from private.crm_activity where lead_id=lid and kind='won')<>1 then raise exception 'Counted twice'; end if;
  if not public.crm_targets(a,'{"kind":"data"}') @> '{"rows":[{"measure":"won","actual":1}]}' then raise exception 'Target %',public.crm_targets(a,'{"kind":"data"}'); end if;

  -- 6. The lead's other deal can still be won. Every count shows two deals and one customer.
  perform pg_temp.as_user(mgr);
  perform pg_temp.act(a,jsonb_build_object('kind','deal','id',lid,'deal',two,'stage','won','value','500','currency','EGP'));
  r:=pg_temp.read(a,lid);
  if r->>'stage'<>'won' or r->>'customerSince'<>since then raise exception 'Second win %',r; end if;
  -- Inside one transaction a win is later than now(), and the trend stops at now().
  update private.crm_deals set closed_at=now() where closed_at>now();
  perform pg_temp.as_user(boss);
  r:=public.crm_targets(a,'{"kind":"data"}');
  -- The second win belongs to the manager who closed it. The team gets both amounts.
  if not r @> '{"rows":[{"measure":"won","actual":1},{"measure":"revenue","actual":1500}]}' then raise exception 'Targets %',r; end if;
  r:=public.crm_report(a,'{"period":"month"}',false);
  if not r @> '{"totals":{"inquiries":2,"won":2},"revenue":[{"currency":"EGP","amount":1500}],"rows":[{"label":"Meta","won":2,"revenue":[{"amount":1500}]}]}'
    or (select sum((x->>'won')::int) from jsonb_array_elements(r->'trend') x)<>2 then raise exception 'Report %',r; end if;
  if not public.crm_report(a,'{}',false) #>'{work,rows}' @> '[{"label":"Rep","won":1},{"label":"Manager","won":1}]' then raise exception 'Owners'; end if;
  if not public.crm_desk(a)->'totals' @> '{"won":2,"revenue":[{"currency":"EGP","amount":1500}]}' then raise exception 'Totals %',public.crm_desk(a)->'totals'; end if;
  if (public.crm_reports(a)->'totals') is distinct from ((public.crm_desk(a)->'totals')-'revenue') then raise exception 'Old report %',public.crm_reports(a)->'totals'; end if;

  -- 7. The deals page lists deals, not leads.
  perform pg_temp.act(a,jsonb_build_object('kind','deal','id',other,'name','Office','stage','presentation','value','90','currency','USD','expected','2030-05-01'));
  perform pg_temp.act(a,jsonb_build_object('kind','deal','id',other,'name','Desk','value','20','currency','USD','expected','2030-04-01'));
  r:=pg_temp.page(a,'{}');
  if (r->>'total')::int<>5 or jsonb_array_length(r->'order')<>2 or not r#>'{deals,totals}' @>
    '[{"stage":"won","currency":"EGP","count":2,"amount":1500},{"stage":"presentation","currency":"USD","count":1,"amount":90},{"stage":"lost","currency":null,"count":1}]' then raise exception 'Page %',r; end if;
  if not r#>'{deals,rows}' @> jsonb_build_array(jsonb_build_object('lead',other,'name','Office','stage','presentation','amount',90,'expected','2030-05-01')) then raise exception 'Rows %',r#>'{deals,rows}'; end if;
  for bad,code in select * from (values('{"deal":"presentation"}'::jsonb,'Office'),('{"state":"open","sort":"value"}','Desk,Office'),('{"state":"open","sort":"-value"}','Office,Desk'),
      ('{"state":"open","sort":"expected"}','Desk,Office'),('{"state":"lost"}','Old villa'),('{"reason":"SOMEONE"}','Old villa'),('{"expected":"2030-04-01..2030-04-30"}','Desk'),
      ('{"q":"office","sort":"value"}','Desk,Office'),('{"q":"garden"}','Garden villa'),('{"state":"won","closed":"today","sort":"value"}','Garden villa,Sea villa'),('{"owner":"none"}','')) x loop
    if pg_temp.names(a,bad)<>code then raise exception '% gave %, expected %',bad,pg_temp.names(a,bad),code; end if;
  end loop;
  if pg_temp.page(a,'{"deal":"presentation","state":"open"}')#>'{deals,totals}' is distinct from r#>'{deals,totals}' then raise exception 'The totals follow the chosen stage'; end if;
  -- The money of several people together needs the right to see revenue. The amount of one deal stays.
  perform pg_temp.as_user(mgr);
  if pg_temp.page(a,'{}')#>'{deals,totals}' is distinct from r#>'{deals,totals}' then raise exception 'Sums of a manager %',pg_temp.page(a,'{}')#>'{deals,totals}'; end if;
  update public.crm_workspace_access set role_code='team_leader' where workspace_id=a and user_id=mgr;
  d:=pg_temp.page(a,'{}')->'deals';
  if not d->'totals' @> '[{"stage":"won","currency":"EGP","count":2,"amount":null}]' or not d->'rows' @> '[{"name":"Office","amount":90}]' then raise exception 'Sums of a team leader %',d; end if;
  update public.crm_workspace_access set role_code='sales_manager' where workspace_id=a and user_id=mgr;
  perform pg_temp.as_user(boss);
  perform pg_temp.refused(format('select pg_temp.page(%L,%L)',a,'{"deal":"closed"}'),'23514');
  if public.crm_find(a,'crmLeads','{"has":"deals"}',0)#>>'{listing,total}'<>'2' or public.crm_find(a,'crmLeads','{"has":"no_deals"}',0)#>>'{listing,total}'<>'0' then raise exception 'Has deals'; end if;
  -- The board takes the first 25 of every stage, so a full stage cannot push the others out.
  insert into private.crm_deals(workspace_id,lead_id,name,stage) select a,other,'Many','analysis' from generate_series(1,27);
  r:=pg_temp.page(a,'{"as":"board"}');
  if (r->>'total')::int<>32 or (select count(*) from jsonb_array_elements(r#>'{deals,rows}') x where x->>'stage'='analysis')<>25
    or (select count(distinct x->>'stage') from jsonb_array_elements(r#>'{deals,rows}') x)<>5 then raise exception 'Board %',r->'total'; end if;

  -- 8. Deals follow the lead's access. Someone without the right to see money sees none of them.
  perform pg_temp.as_user(peer);
  if pg_temp.read(a,lid) is not null or pg_temp.page(a,'{}')->>'total'<>'0' then raise exception 'Another agent sees the deal'; end if;
  perform pg_temp.refused(format('select pg_temp.act(%L,%L)',a,jsonb_build_object('kind','deal','id',other,'name','x')),'42501');
  perform pg_temp.as_user(reader);
  r:=pg_temp.read(a,lid);
  if r is null or r->'deals'<>'null'::jsonb or r::text ~ 'villa|\y1000(\.|\y)' or pg_temp.page(a,'{}')->>'total'<>'0'
    or pg_temp.page(a,'{}')::text ~ 'Desk|USD' or public.crm_find(a,'crmLeads','{"has":"deals"}',0)#>>'{listing,total}'<>'0' then raise exception 'Reader sees a deal %',r; end if;
  perform pg_temp.refused(format('select pg_temp.act(%L,%L)',a,jsonb_build_object('kind','deal','id',other,'name','x')),'42501');
  perform pg_temp.as_user(outsider);
  perform pg_temp.refused(format('select pg_temp.act(%L,%L)',a,jsonb_build_object('kind','deal','id',other,'name','x')),'42501');
  perform pg_temp.refused(format('select pg_temp.act(%L,%L)',b,jsonb_build_object('kind','deal','id',far,'deal',one,'name','x')),'42501');
  if pg_temp.names(b,'{}')<>'Far deal' then raise exception 'Other workspace %',pg_temp.names(b,'{}'); end if;
  perform pg_temp.as_user(rep);
  -- A deal is changed only through its own lead.
  perform pg_temp.refused(format('select pg_temp.act(%L,%L)',a,jsonb_build_object('kind','deal','id',lid,'deal',(select x->>'id' from jsonb_array_elements(pg_temp.page(a,'{"deal":"presentation"}')#>'{deals,rows}') x),'name','x')),'42501');
  n:=(pg_temp.read(a,other)->>'version')::int;
  perform pg_temp.act(a,jsonb_build_object('kind','deal','id',other,'name','Lamp','seen',n));
  perform pg_temp.refused(format('select pg_temp.act(%L,%L)',a,jsonb_build_object('kind','deal','id',other,'name','Chair','seen',n)),'PT409');

  -- An open deal of a won lead adds nothing to the results. Once it is won, it is a second win for the same person.
  perform pg_temp.act(a,jsonb_build_object('kind','deal','id',lid,'name','Roof','value','7','currency','EGP'));
  perform pg_temp.as_user(boss);
  if not public.crm_desk(a)->'totals' @> '{"won":2,"revenue":[{"currency":"EGP","amount":1500}]}' then raise exception 'Open deal counted %',public.crm_desk(a)->'totals'; end if;
  perform pg_temp.as_user(rep);
  perform pg_temp.act(a,jsonb_build_object('kind','deal','id',lid,'deal',pg_temp.deal(a,lid,'Roof')->>'id','stage','won'));
  perform pg_temp.as_user(boss);
  if not public.crm_report(a,'{}',false) #>'{work,rows}' @> '[{"label":"Rep","won":2},{"label":"Manager","won":1}]' then raise exception 'Two wins of one person'; end if;
  -- A lead holds 50 deals at most.
  insert into private.crm_deals(workspace_id,lead_id,name) select a,other,'More' from generate_series(1,50-(select count(*)::int from private.crm_deals where lead_id=other));
  perform pg_temp.refused(format('select pg_temp.act(%L,%L)',a,jsonb_build_object('kind','deal','id',other,'name','One too many')),'23514','50');

  -- 9. Qualification still guards a win. A pipeline that ends with a handoff has no deals.
  perform pg_temp.as_user(boss);
  cfg:=public.crm_desk(a)->'config';
  perform public.crm_command(a,gen_random_uuid(),jsonb_build_object('kind','configure','config',cfg||'{"method":"review"}'));
  far:=pg_temp.act(a,jsonb_build_object('kind','create','name','Third','phone','+201000000004','interest','Shop','owner',rep,'team','East'));
  perform pg_temp.refused(format('select pg_temp.act(%L,%L)',a,jsonb_build_object('kind','deal','id',far,'name','Shop','stage','won','value','5','currency','EGP')),'23514','Qualify');
  cfg:=public.crm_desk(a)->'config';
  perform public.crm_command(a,gen_random_uuid(),jsonb_build_object('kind','configure','config',jsonb_set(cfg,'{pipelines,0,goal}','"handoff"')));
  perform pg_temp.refused(format('select pg_temp.act(%L,%L)',a,jsonb_build_object('kind','deal','id',far,'name','Shop')),'23514','handoff');

  -- 10. An import brings its value as a deal.
  perform public.crm_intake(a,jsonb_build_object('kind','import','source','Sheet','account','S','historical',true,'batch',gen_random_uuid(),'rows',jsonb_build_array(
    jsonb_build_object('ref','1','name','Bought','phone','+201000000011','interest','Flat','owner',rep,'team','East','received','2026-01-01','closed','won','closedAt','2026-01-05','value','300','currency','EGP'),
    jsonb_build_object('ref','2','name','Bought too','phone','+201000000012','received','2026-01-01','closed','won','closedAt','2026-01-06'),
    jsonb_build_object('ref','3','name','Left','phone','+201000000013','interest','Flat','received','2026-01-01','stage','low-budget'),
    jsonb_build_object('ref','4','name','Maybe','phone','+201000000014','interest','Shop','received','2026-01-01','stage','working','value','40','currency','EGP'))));
  if pg_temp.names(a,'{"state":"won","closed":"2026-01-01..2026-01-31","sort":"actual"}')<>'Flat,Deal' or pg_temp.names(a,'{"q":"maybe"}')<>'Shop'
    then raise exception 'Imported % %',pg_temp.names(a,'{"state":"won","sort":"actual"}'),pg_temp.names(a,'{"q":"maybe"}'); end if;
  if (select lost_reason from public.crm_lead_records l join private.crm_people p on p.id=l.person_id where p.name='Left') is distinct from 'Low Budget' then raise exception 'Imported reason'; end if;
  -- Why a lead was lost is part of its deals, so it follows the same right.
  perform pg_temp.as_user(reader);
  select id into far from public.crm_lead_records where workspace_id=a and closed='lost' limit 1;
  if pg_temp.read(a,far)->'lost_reason' is distinct from 'null' then raise exception 'Reader sees the loss reason %',pg_temp.read(a,far); end if;
  perform pg_temp.as_user(boss);
  if pg_temp.read(a,far)->>'lost_reason'<>'Low Budget' then raise exception 'Loss reason'; end if;
  if not public.crm_report(a,'{"period":"2026-01-01..2026-01-31"}',false) @> '{"totals":{"won":2},"revenue":[{"currency":"EGP","amount":300}]}' then raise exception 'Imported revenue'; end if;
  if not public.crm_reports(a,'2026-01') @> '{"totals":{"won":2},"pipelines":[{"revenue":[{"currency":"EGP","amount":"300"}]}]}' then raise exception 'Old report of one month %',public.crm_reports(a,'2026-01'); end if;
  -- A lead won in two months gives each month its own amount.
  update private.crm_deals set closed_at='2026-01-20Z' where id=two;
  if not public.crm_reports(a,'2026-01') @> '{"totals":{"won":3},"pipelines":[{"revenue":[{"currency":"EGP","amount":"800"}]}]}'
    or not public.crm_report(a,'{"period":"2026-01-01..2026-01-31"}',false) @> '{"totals":{"won":3},"revenue":[{"currency":"EGP","amount":800}]}' then raise exception 'Two months %',public.crm_reports(a,'2026-01'); end if;

  -- 11. Deals go with a deleted lead, and nothing reads the old value on the lead any more.
  perform public.crm_recycle(a,jsonb_build_object('kind','delete','id',other));
  if pg_temp.names(a,'{"q":"office"}')<>'' then raise exception 'Deals of a deleted lead'; end if;
  if exists(select from pg_proc p join pg_namespace s on s.oid=p.pronamespace where s.nspname in ('public','private') and p.prokind='f'
    and pg_get_functiondef(p.oid) ~ '(\mj|\ml|\mh|lead\))\.deal\M') then raise exception 'The old deal value is still read'; end if;
  if (select not relrowsecurity from pg_class where oid='private.crm_deals'::regclass) or has_table_privilege('authenticated','private.crm_deals','select')
    or has_table_privilege('anon','private.crm_deals','select') or has_column_privilege('authenticated','public.crm_lead_records','lost_reason','select') then raise exception 'Deals can be read directly'; end if;
end $$;
rollback;
