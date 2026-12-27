-- Local pilot scenarios P08-12, P08-20 and P08-22. No provider calls or live data.
begin;
do $$
declare
  a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); boss uuid:=gen_random_uuid();
  agent uuid:=gen_random_uuid(); w uuid; cfg jsonb; lid uuid; report jsonb; token uuid;
begin
  insert into auth.users(id,email,email_confirmed_at)
    select id,id::text||'@pilot.test',now() from unnest(array[boss,agent]) id;
  update private.account_approvals set approved_at=now() where user_id in (boss,agent);
  insert into public.organizations(id,name) values(a,'Pilot');
  insert into public.workspaces(id,organization_id,name) values(a,a,'One'),(b,a,'Two');
  insert into private.teams(workspace_id,name) values(b,'East');
  insert into public.workspace_members(workspace_id,user_id,role) values
    (a,boss,'admin'),(b,boss,'admin'),(a,agent,'member'),(b,agent,'member');
  insert into tests.crm_access(workspace_id,user_id,role_code,teams)
    values(a,agent,'team_leader','{East}'),(b,agent,'marketing','{}');
  perform set_config('request.jwt.claim.sub',boss::text,true);
  set local role authenticated;
  foreach w in array array[a,b] loop
    cfg:=public.crm_desk(w)->'config';
    cfg:=cfg||case when w=a then '{"conversion":"manual","method":"manual"}'::jsonb
      else jsonb_build_object('conversion','stage','conversionPipeline',cfg#>>'{pipelines,0,id}','conversionStage','new') end;
    perform public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','configure','config',cfg));
    lid:=(public.crm_command(w,gen_random_uuid(),jsonb_build_object('kind','create','name','Test',
      'interest','Sales','phone','+12025550102','source','Website','team','East','owner',boss))->>'id')::uuid;
    if w=a then
      token:=gen_random_uuid();
      for i in 1..2 loop
        perform public.crm_command(w,token,jsonb_build_object('kind','convert','id',lid));
      end loop;
    end if;
    if public.crm_record(w,lid,'read')->>'convertedBy' is distinct from (case when w=a then 'manual' else 'stage' end)
      or public.crm_reports(w)#>>'{totals,won}' is distinct from '0'
      or public.crm_desk(w)#>'{totals,revenue}' is distinct from '[]'::jsonb
      then raise exception 'Conversion settings or accidental revenue'; end if;
  end loop;
  perform set_config('request.jwt.claim.sub',agent::text,true);
  if jsonb_array_length(public.crm_desk(a)->'leads')<>1 or public.crm_record(b,lid,'read') is not null
    then raise exception 'Team and reports visibility'; end if;
  perform set_config('request.jwt.claim.sub',boss::text,true);
  perform public.crm_update(a,(public.crm_settings(a)->>'revision')::uuid,
    jsonb_build_object('kind','member','id',agent,'code',null,'teams','[]'::jsonb));
  perform set_config('request.jwt.claim.sub',agent::text,true);
  if public.crm_context(a) is not null or public.crm_reports(b)#>>'{totals,inquiries}' is distinct from '1'
    or exists(select from public.crm_leads) then raise exception 'Revocation changed another workspace'; end if;
  reset role;
  if (select count(*) from public.workspace_members where user_id=agent)<>2 then raise exception 'Portal membership'; end if;

  -- Grow workspace B to 100 inquiries. All eight wins already have a handoff.
  with ids as (select gen_random_uuid() id,n from generate_series(1,99) n),
  people as (insert into private.crm_people(workspace_id,id,name,phone)
    select b,id,'Example '||n,'+1202555'||lpad((200+n)::text,4,'0') from ids returning id),
  leads as (insert into public.crm_leads(workspace_id,id,team,owner_id,source,interest)
    select b,id,'East',boss,'Website','Sales' from people returning id)
  insert into private.crm_journeys(workspace_id,lead_id,person_id,pipeline,stage,qualified_at,handoff_at,closed)
    select b,id,id,'sales','qualified',now(),case when n<=30 then now() end,
      case when n<=8 then 'won' end
    from ids join leads using(id);
  insert into private.crm_deals(workspace_id,lead_id,name,amount,currency,stage,closed_at)
    select b,lead_id,'Deal',100,'EGP','won',now() from private.crm_journeys where workspace_id=b and closed='won';
  perform set_config('request.jwt.claim.sub',boss::text,true);
  set local role authenticated;
  report:=public.crm_reports(b);
  if not report @> '{"totals":{"inquiries":100,"handoffs":30,"won":8},
    "campaigns":[{"revenue":[{"currency":"EGP","amount":"800"}]}]}'
    then raise exception 'Handoff or sales totals %', report->'totals'; end if;
end $$;
rollback;
