begin;
do $$
declare
  a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); boss uuid:=gen_random_uuid();
  rep uuid:=gen_random_uuid(); peer uuid:=gen_random_uuid(); wid uuid; lid uuid; task_id uuid;
  cfg jsonb; payload jsonb; entry jsonb; item jsonb; token uuid; command jsonb; other uuid; purpose text; role_id text;
begin
  insert into auth.users(id,email,email_confirmed_at)
    select id,id::text||'@crm.test',now() from unnest(array[boss,rep,peer]) id;
  update private.account_approvals set approved_at=now() where user_id in (boss,rep,peer);
  insert into public.organizations(id,name) values(a,'Calendar tests');
  insert into public.workspaces(id,organization_id,name) values(a,a,'Strada'),(b,a,'Bauto');
  insert into public.workspace_members(workspace_id,user_id,role) values
    (a,boss,'admin'),(b,boss,'admin'),(a,rep,'member'),(a,peer,'member'),(b,rep,'member');
  insert into public.crm_workspace_access(workspace_id,user_id,role_code,teams) values
    (a,rep,'sales_agent','{East}'),(a,peer,'sales_agent','{East}'),(b,rep,'sales_agent','{East}');
  set local role authenticated;
  foreach wid in array array[a,b] loop
    perform set_config('request.jwt.claim.sub',boss::text,true);
    cfg:=public.crm_desk(wid)->'config';
    cfg:=cfg||'{"feedbackFields":[{"id":"budget","label":"Budget","required":true},{"id":"interest","label":"Interest","required":false,"choices":["Low","High"]}]}';
    if wid=b then cfg:=jsonb_set(cfg,'{feedbackFields,0,required}','false'); end if;
    perform public.crm_command(wid,gen_random_uuid(),jsonb_build_object('kind','configure','config',cfg));
    perform set_config('request.jwt.claim.sub',rep::text,true);
    lid:=(public.crm_command(wid,gen_random_uuid(),'{"kind":"create","name":"Customer","phone":"+201000000000","interest":"Visit","team":"East"}')->>'id')::uuid;
    payload:=jsonb_build_object('id',lid,'kind','call','outcome','Meeting scheduled','organizer',rep,
      'attendees','Customer','mode','in-person','place','Showroom','due','2026-01-20T14:00','ends','2026-01-20T15:00');
    begin
      perform public.crm_command(wid,gen_random_uuid(),payload||'{"ends":"2026-01-20T12:00"}');
      raise exception 'invalid duration accepted';
    exception when check_violation then null; end;
    if public.crm_record(wid,lid,'read')->>'attempt' is not null then raise exception 'incomplete call logged'; end if;
    token:=gen_random_uuid();
    perform public.crm_command(wid,token,payload);
    perform public.crm_command(wid,token,payload);
    entry:=public.crm_record(wid,lid,'read');
    task_id:=(entry#>>'{tasks,0,id}')::uuid;
    if jsonb_array_length(entry->'tasks')<>1 or (entry#>>'{tasks,0,due}')::timestamptz<>'2026-01-20 12:00Z'::timestamptz
      or (select count(*) from jsonb_array_elements(entry->'timeline') e where e->>'kind'='call' and e#>>'{event,task}'=task_id::text)<>1
      then raise exception 'call not linked or duplicate task %',entry; end if;
    if public.crm_record(case when wid=a then b else a end,lid,'read') is not null then raise exception 'tenant'; end if;
    command:=jsonb_build_object('id',lid,'task',task_id,'kind','task');
    perform public.crm_command(wid,gen_random_uuid(),command||'{"state":"scheduled","due":"2026-01-20T16:00","ends":"2026-01-20T16:30"}');
    entry:=public.crm_record(wid,lid,'read');
    if jsonb_array_length(entry->'tasks')<>1 or (entry#>>'{tasks,0,ends}')::timestamptz is distinct from '2026-01-20 14:30Z'::timestamptz
      or not exists(select from jsonb_array_elements(entry->'timeline') x where x->>'kind'='meeting rescheduled'
        and (x#>>'{event,previous}')::timestamptz='2026-01-20 12:00Z'::timestamptz) then raise exception 'reschedule'; end if;
    perform public.crm_command(wid,gen_random_uuid(),command||'{"state":"held","attended":"Customer"}');
    perform public.crm_command(wid,gen_random_uuid(),command||'{"state":"draft","feedback":{"interest":"High"}}');
    item:=public.crm_record(wid,lid,'read')#>'{tasks,0}';
    if item->>'state' is distinct from 'held' or item#>>'{appointment,draft,interest}' is distinct from 'High'
      or public.crm_record(wid,lid,'search')#>'{tasks,0,appointment,draft}' is not null then raise exception 'draft'; end if;
    begin
      perform public.crm_command(wid,gen_random_uuid(),command||'{"state":"done","feedback":{"budget":"100","interest":"Invalid"}}');
      raise exception 'invalid choice';
    exception when check_violation then null; end;
    item:=command||'{"state":"done","feedback":{"interest":"High"}}';
    if wid=a then
      begin
        perform public.crm_command(wid,gen_random_uuid(),item);
        raise exception 'missing required budget';
      exception when check_violation then null; end;
      item:=jsonb_set(item,'{feedback,budget}','"100"');
    end if;
    token:=gen_random_uuid();
    perform public.crm_command(wid,token,item);
    perform public.crm_command(wid,token,item);
    begin
      perform public.crm_command(wid,gen_random_uuid(),item);
      raise exception 'submission reopened';
    exception when check_violation then null; end;
    token:=gen_random_uuid();
    item:=command||jsonb_build_object('state','followup','action','callback','due',now()+interval '1 day');
    perform public.crm_command(wid,token,item);
    perform public.crm_command(wid,token,item);
    perform set_config('request.jwt.claim.sub',boss::text,true);
    cfg:=jsonb_set(public.crm_desk(wid)->'config','{feedbackFields,0,label}','"Price"');
    perform public.crm_command(wid,gen_random_uuid(),jsonb_build_object('kind','configure','config',cfg));
    entry:=public.crm_record(wid,lid,'read');
    if jsonb_array_length(entry->'tasks')<>2 or entry#>>'{tasks,0,state}' is distinct from 'done'
      or entry#>>'{tasks,0,appointment,fields,0,label}' is distinct from 'Budget'
      or entry#>>'{tasks,0,feedback,interest}' is distinct from 'High'
      or (select count(*) from jsonb_array_elements(entry->'timeline') x where x->>'kind'='meeting done')<>1
      then raise exception 'submission or callback %',entry; end if;
    payload:=(payload-'outcome')||'{"kind":"meeting","mode":"online","place":"https://example.org/meet"}';
    for i in 1..2 loop
      perform public.crm_command(wid,gen_random_uuid(),payload);
      select (t->>'id')::uuid into strict other from jsonb_array_elements(public.crm_record(wid,lid,'read')->'tasks') t
        where t->>'kind'='meeting' and t->>'state'='scheduled';
      command:=jsonb_build_object('id',lid,'task',other,'kind','task');
      if i=1 then
        begin
          perform public.crm_command(wid,gen_random_uuid(),command||'{"state":"cancelled"}');
          raise exception 'cancellation without reason';
        exception when check_violation then null; end;
        perform public.crm_command(wid,gen_random_uuid(),command||'{"state":"cancelled","reason":"Unavailable"}');
      else
        perform public.crm_command(wid,gen_random_uuid(),command||'{"state":"no-show"}');
        perform public.crm_command(wid,gen_random_uuid(),command||'{"state":"followup","action":"none"}');
      end if;
    end loop;
    if exists(select from jsonb_array_elements(public.crm_record(wid,lid,'read')->'tasks') t
      where t->>'kind'='meeting' and t->>'state' in ('held','scheduled')) then raise exception 'stale meeting'; end if;
    perform public.crm_command(wid,gen_random_uuid(),jsonb_build_object('kind','followup','id',lid,'outcome','Meeting scheduled',
      'due','2026-01-24T15:00','note','Private follow-up'));
    if not exists(select from jsonb_array_elements(public.crm_record(wid,lid,'read')->'tasks') t
      where t->>'kind'='followup' and (t->>'due')::timestamptz='2026-01-24 13:00Z'::timestamptz)
      then raise exception 'follow-up used the wrong time zone'; end if;
    perform public.crm_update(wid,(public.crm_settings(wid)->>'revision')::uuid,
      '{"kind":"role","name":"Masked reviewer","scope":"assigned","permissions":["history","export","ai"]}');
    select r->>'code' into strict role_id from jsonb_array_elements(public.crm_settings(wid)->'roles') r
      where r->>'name'='Masked reviewer';
    perform public.crm_update(wid,(public.crm_settings(wid)->>'revision')::uuid,
      jsonb_build_object('kind','member','id',rep,'code',role_id,'teams',array['East']));
    perform set_config('request.jwt.claim.sub',rep::text,true);
    if public.crm_export_leads(wid,array[lid])#>>'{0,name}' is not null
      or public.crm_export_leads(wid,array[lid])#>>'{0,phone}' is not null then raise exception 'Unmasked export'; end if;
    foreach purpose in array array['read','search','export','ai'] loop
      entry:=public.crm_record(wid,lid,purpose);
      if entry is null or exists(select from jsonb_array_elements(entry->'tasks') t where t ?| array['note','appointment','feedback'])
        or exists(select from jsonb_array_elements(entry->'timeline') x where x->'event'<>'{}') then
        raise exception 'private meeting data exposed by %',purpose; end if;
    end loop;
  end loop;
end $$;
rollback;
