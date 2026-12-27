begin;
do $$
declare w uuid:=gen_random_uuid(); u uuid:=gen_random_uuid(); outsider uuid:=gen_random_uuid();
  a jsonb; b jsonb; total int; q record; lid uuid; pid uuid;
begin
  insert into auth.users(id,email,email_confirmed_at) select id,id::text||'@fixture.test',now() from unnest(array[u,outsider]) id;
  update private.account_approvals set approved_at=now() where user_id in (u,outsider);
  insert into public.organizations(id,name) values(w,'Fixture');
  insert into public.workspaces(id,organization_id,name) values(w,w,'A');
  insert into private.teams(workspace_id,name) values(w,'East'),(w,'North');
  insert into public.workspace_members(workspace_id,user_id,role) values(w,u,'admin');
  perform set_config('request.jwt.claim.sub',u::text,true);
  if public.crm_list_desk(w,'crmLeads','','',0) is distinct from public.crm_desk(w) then raise exception 'Small workspace changed'; end if;
  insert into public.crm_leads(workspace_id,id,team,owner_id,source,interest,received_at)
    select w,gen_random_uuid(),'East',u,'Website',case when n%2=0 then 'Sample' else 'Laptop' end,now()
    from generate_series(1,510) n;
  insert into public.crm_leads(workspace_id,id,team,owner_id,source,interest,received_at)
    select w,gen_random_uuid(),'North',u,'Referral','Sample',now() from generate_series(1,7);
  for q in select * from (values(u,'+201077778888'),(null,'+201077777777')) x(owner,phone) loop
    lid:=gen_random_uuid();
    insert into private.crm_people(workspace_id,name,phone) values(w,'Caller',q.phone) returning id into pid;
    insert into public.crm_leads(workspace_id,id,team,owner_id,source,interest,received_at) values(w,lid,'General',q.owner,'Phone','Call',now());
    insert into private.crm_details(workspace_id,lead_id,customer_id) values(w,lid,pid);
    insert into private.crm_journeys(workspace_id,lead_id,person_id,pipeline,stage) values(w,lid,pid,'sales','new');
  end loop;
  set local role authenticated;
  -- Part of a number finds one's own leads. Someone else's needs at least 9 digits.
  for q in select * from (values('7777',1),('+2010777',1),('77777777',0),('1077777777',1),('caller',2)) x(term,n) loop
    if (public.crm_list_desk(w,'crmLeads',q.term,'',0)#>>'{listing,total}')::int is distinct from q.n then raise exception 'Search % did not find %',q.term,q.n; end if;
  end loop;
  a:=public.crm_workflow_options(w);
  if a ?| array['leads','staff','totals'] or not a ?& array['roles','config']
    then raise exception 'Settings query should return only configuration and roles';end if;
  a:=public.crm_list_desk(w,'crmTeamToday','sample','East',0);
  b:=public.crm_list_desk(w,'crmTeamToday','sample','East',1);
  select sum((x->>'count')::int) into total from jsonb_array_elements(a#>'{listing,activity}') x where x->>'measure'='inquiries';
  if total is distinct from 255 or (a#>>'{listing,total}')::int is distinct from 255 or jsonb_array_length(a->'leads')<>50
    or exists(select from jsonb_array_elements(a->'leads') x join jsonb_array_elements(b->'leads') y on x->>'id'=y->>'id')
    then raise exception 'Page or trend totals incorrect'; end if;
  if a#>'{listing,activity}' is distinct from b#>'{listing,activity}'
    or not (a#>'{listing,activity}') @> '[{"measure":"inquiries","source":"Website","count":255}]'
    then raise exception 'Source counts changed across pages';end if;
  b:=public.crm_list_desk(w,'crmTeamToday','sample','North',0);
  if (b#>>'{listing,total}')::int is distinct from 7 or jsonb_array_length(b#>'{listing,activity}')<>1
    or not (b#>'{listing,activity}') @> '[{"measure":"inquiries","source":"Referral","count":7}]'
    then raise exception 'Team change retained another team’s inquiries';end if;
  if jsonb_array_length(public.crm_list_desk(w,'crmToday','','West',0)->'leads')<>0 then raise exception 'Team filter';end if;
  perform set_config('request.jwt.claim.sub',outsider::text,true);
  begin perform public.crm_workflow_options(w); raise exception 'Configuration exposed';
  exception when insufficient_privilege then null;end;
  begin perform public.crm_list_desk(w,'crmLeads','','',0);raise exception 'Workspace exposed';
  exception when insufficient_privilege then null;end;
end $$;
rollback;
