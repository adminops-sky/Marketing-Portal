set local lock_timeout='4s';

create table private.crm_capture (
  workspace_id uuid primary key references public.workspaces on delete cascade,
  mode text not null check(mode in ('interest','active','separate')),
  days integer not null check(days between 1 and 3650),
  names boolean not null
);
create table private.crm_senders (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces on delete cascade,
  source text not null, account text not null, form text not null, mapping jsonb not null,
  enabled boolean not null default true, fingerprint bytea unique not null,
  unique(workspace_id,source,account)
);
create table private.crm_batches (
  workspace_id uuid references public.workspaces on delete cascade, id uuid,
  source text not null, account text not null, historical boolean not null,
  created_at timestamptz not null default clock_timestamp(), actor uuid, rows jsonb not null,
  primary key(workspace_id,id)
);
create index crm_batch_recent on private.crm_batches(workspace_id,created_at desc);
create table private.crm_disputes (
  workspace_id uuid references public.workspaces on delete cascade, id uuid default gen_random_uuid(),
  source text not null, account text not null, historical boolean not null, input jsonb not null,
  reason text not null, candidates uuid[] not null, created_at timestamptz not null default clock_timestamp(),
  decision text, resolved_by uuid, resolved_at timestamptz, primary key(workspace_id,id)
);
create index crm_open_disputes on private.crm_disputes(workspace_id,created_at) where decision is null;
-- The same event can have both a legacy CRM key and an advertising platform key.
create table private.crm_receipts (
  workspace_id uuid references public.workspaces on delete cascade,
  source text, account text, ref text, record_type text, lead_id uuid, dispute_id uuid,
  primary key(workspace_id,source,account,ref,record_type),
  foreign key(workspace_id,lead_id) references public.crm_leads on delete cascade,
  foreign key(workspace_id,dispute_id) references private.crm_disputes on delete cascade,
  check(num_nonnulls(lead_id,dispute_id)=1)
);
create index crm_receipt_lead on private.crm_receipts(workspace_id,lead_id);
create index crm_receipt_review on private.crm_receipts(workspace_id,dispute_id);
create table private.crm_deferred_tasks (
  workspace_id uuid, lead_id uuid, due timestamptz not null, activated boolean not null default false,
  primary key(workspace_id,lead_id),
  foreign key(workspace_id,lead_id) references public.crm_leads on delete cascade
);
alter table private.crm_capture enable row level security;
alter table private.crm_senders enable row level security;
alter table private.crm_batches enable row level security;
alter table private.crm_disputes enable row level security;
alter table private.crm_receipts enable row level security;
alter table private.crm_deferred_tasks enable row level security;
revoke all on private.crm_capture,private.crm_senders,private.crm_batches,private.crm_disputes,
  private.crm_receipts,private.crm_deferred_tasks from public,anon,authenticated,service_role;

create function private.crm_policy(wid uuid) returns jsonb language sql stable set search_path='' as $$
  select coalesce((select to_jsonb(c)-'workspace_id' from private.crm_capture c where workspace_id=wid),
    '{"mode":"interest","days":90,"names":false}'::jsonb)
$$;

create function private.crm_ingest_row(wid uuid,src text,acct text,hist boolean,item jsonb,
  decision text default null,target uuid default null)
returns jsonb language plpgsql set search_path='' as $$
declare
  viewer jsonb:=private.crm_context(wid);
  actor uuid:=coalesce(auth.uid(),wid);
  cfg jsonb:=private.crm_rules(wid); policy jsonb:=private.crm_policy(wid);
  phone_arg text:=regexp_replace(item->>'phone','[ ()-]','','g'); name_arg text:=trim(item->>'name');
  interest_arg text:=coalesce(nullif(trim(item->>'interest'),''),case when item->>'recordType'='customer' then 'Customer record' else 'Interest pending' end);
  ext text:=nullif(trim(item->>'ref'),''); sub_id text:=nullif(trim(item->>'submission'),'');
  platform_arg text:=coalesce(nullif(trim(item->>'platform'),''),src);
  account_arg text:=coalesce(nullif(trim(item->>'platformAccount'),''),acct);
  keys_arg jsonb; old private.crm_receipts; hit boolean:=false; lid uuid; pid uuid; did uuid;
  options uuid[]; issue text; forced text; status_arg text:='inserted'; owner_arg uuid; eligible jsonb;
  group_arg text:=nullif(trim(item->>'team'),''); pipeline_arg text:=nullif(trim(item->>'pipeline'),'');
  stage_arg text:=coalesce(nullif(item->>'stage',''),'new'); choices text[]; pl jsonb;
  first_at timestamptz; connected_at timestamptz; qualified timestamptz; handed timestamptz;
  outcome text; closed_at timestamptz; deal_arg jsonb; milestone record;
  received timestamptz; callback timestamptz; opt boolean; metadata jsonb; changes jsonb;
begin
  if jsonb_typeof(item) is distinct from 'object' or octet_length(item::text)>32768
    or greatest(length(ext),length(sub_id),length(account_arg),length(platform_arg))>200
    then raise check_violation using message='Check row and reference length'; end if;
  keys_arg:=jsonb_build_array(jsonb_build_array(lower(src),acct,ext,coalesce(item->>'recordType','lead')),jsonb_build_array(lower(platform_arg),account_arg,sub_id,'lead'));
  if ext is null and sub_id is null then
    -- Coalesce retries of the exact same unresolved row, never identify a person by a hash.
    if decision is null then
      select id into did from private.crm_disputes dis where workspace_id=wid and source=src and account=acct
        and historical=hist and input=item and reason='Missing source reference' and dis.decision is null limit 1;
      if found then return jsonb_build_object('status','skipped','reason','Already awaiting review'); end if;
    end if;
  end if;
  for old in select r.* from private.crm_receipts r join jsonb_array_elements(keys_arg) k
    on r.source=k->>0 and r.account=k->>1 and r.ref=k->>2 and r.record_type=k->>3 where r.workspace_id=wid loop
    if decision is not null and old.dispute_id is not null then continue; end if;
    if hit and (lid is distinct from old.lead_id or did is distinct from old.dispute_id) then
      raise check_violation using message='Conflicting source references. Check both IDs'; end if;
    hit:=true; lid:=old.lead_id; did:=old.dispute_id;
  end loop;
  if hit then
    if lid is not null and item->>'optOut'='true' and auth.uid() is not null then
      update private.crm_people p set opt_out=true from private.crm_journeys j
        where j.workspace_id=wid and j.lead_id=lid and p.workspace_id=wid and p.id=j.person_id and not p.opt_out;
      if found then issue:='Opt-out preserved'; end if;
    end if;
    status_arg:=case when issue is null then 'skipped' else 'updated' end;
  else
    if coalesce(phone_arg,'') !~ '^[+]?[0-9]{6,15}$' or coalesce(length(name_arg),0) not between 1 and 150
       or coalesce(length(interest_arg),0) not between 1 and 200 or length(group_arg)>50
       or coalesce(item->>'recordType','lead') not in ('customer','lead')
      then raise check_violation using message='Check contact name, phone, record type and interest'; end if;
    received:=coalesce(nullif(item->>'received','')::timestamptz,now());
    callback:=nullif(item->>'followup','')::timestamptz;
    if not isfinite(received) or not isfinite(callback) then raise check_violation using message='Check dates'; end if;
    if hist then
      first_at:=nullif(item->>'attempt','')::timestamptz;
      connected_at:=nullif(item->>'connected','')::timestamptz;
      qualified:=nullif(item->>'qualified','')::timestamptz;
      handed:=nullif(item->>'handoff','')::timestamptz;
      outcome:=lower(nullif(item->>'closed',''));
      closed_at:=nullif(item->>'closedAt','')::timestamptz;
      if outcome not in ('won','lost','handoff') or (outcome is null)<>(closed_at is null)
        or exists(select from unnest(array[first_at,connected_at,qualified,handed,closed_at]) stamp
          where not isfinite(stamp) or stamp<received) then
        raise check_violation using message='Check milestone dates. Closed records need a date and won, lost or handoff'; end if;
      if outcome='handoff' then handed:=coalesce(handed,closed_at); end if;
      if qualified is not null or handed is not null or outcome='won' then stage_arg:='qualified'; end if;
      if item ? 'value' then
        if coalesce(item->>'value','') !~ '^[0-9]{1,15}([.][0-9]{1,2})?$' or coalesce(item->>'currency','') !~ '^[A-Z]{3}$'
          then raise check_violation using message='Check deal amount and three-letter currency'; end if;
        deal_arg:=jsonb_build_object('value',(item->>'value')::numeric,'currency',item->>'currency','actual',closed_at);
      elsif outcome='won' then deal_arg:=jsonb_build_object('actual',closed_at); end if;
    end if;
    opt:=coalesce(nullif(item->>'optOut','')::boolean,false);
    owner_arg:=nullif(item->>'owner','')::uuid;
    if owner_arg is not null then
      eligible:=private.crm_for_member(wid,owner_arg);
      group_arg:=coalesce(group_arg,eligible#>>'{teams,0}','General');
      if (eligible->>'scope'<>'none' and eligible->'permissions' ? 'edit'
        and (eligible->>'scope'='workspace' or eligible->'teams' ? group_arg
          or (eligible->'teams'='[]'::jsonb and group_arg='General'))) is not true
        then raise check_violation using message='Map the owner to an eligible workspace agent and group'; end if;
    end if;
    if pipeline_arg is null and not hist then
      if cfg->>'selection'='manual' then forced:='Choose a pipeline';
      elsif cfg->>'selection'='automatic' then
        select array_agg(distinct x->>'id') into choices from jsonb_array_elements(cfg->'pipelines') x,
          jsonb_array_elements_text(x->'matches') term
          where lower(term) in (lower(src),lower(interest_arg),lower(item->>'campaign'),lower(item->>'form'));
        if cardinality(choices)>1 then forced:='Multiple pipelines match'; else pipeline_arg:=choices[1]; end if;
      end if;
    end if;
    pipeline_arg:=coalesce(pipeline_arg,cfg#>>'{pipelines,0,id}');
    select x into pl from jsonb_array_elements(cfg->'pipelines') x where x->>'id'=pipeline_arg;
    if pl is null or not exists(select from jsonb_array_elements(pl->'stages') s where s->>'id'=stage_arg)
      or (not hist and stage_arg<>'new') then raise check_violation using message='Map the pipeline and stage. New intake starts at New'; end if;
    metadata:=jsonb_strip_nulls(jsonb_build_object('source',src,'account',acct,'reference',ext,'campaign',item->>'campaign',
      'form',item->>'form','ad',item->>'ad','platform',item->>'platform','submission',sub_id,'landingPage',item->>'landingPage',
      'note',item->>'note','automated',true,'historical',hist));
    changes:=coalesce(item->'fields','{}');
    if jsonb_typeof(changes)<>'object' then raise check_violation using message='Check custom fields'; end if;
    select coalesce(jsonb_object_agg(key,value),'{}') into changes from jsonb_each(changes)
      where value not in ('null'::jsonb,'""'::jsonb);
    if viewer is null then viewer:='{"code":"sender","permissions":["fields_view","fields_edit"]}'; end if;
    if decision is null then
      select coalesce(array_agg(l.id order by
        (j.closed is null and abs(extract(epoch from received-l.received_at))<=(policy->>'days')::int*86400
          and (policy->>'mode'='active' or (policy->>'mode'='interest' and lower(l.interest)=lower(interest_arg)))) desc,
        l.received_at desc),'{}') into options
      from private.crm_people p join private.crm_journeys j on j.workspace_id=p.workspace_id and j.person_id=p.id
        join public.crm_leads l on l.workspace_id=j.workspace_id and l.id=j.lead_id
      where p.workspace_id=wid and (p.phone=phone_arg or ((policy->>'names')::boolean and lower(p.name)=lower(name_arg)));
      if ext is null and sub_id is null then issue:='Missing source reference';
      elsif cardinality(options)>0 then issue:='Possible existing contact'; end if;
    end if;
    if decision in ('link','new') then
      select person_id into strict pid from private.crm_journeys where workspace_id=wid and lead_id=target for update;
      if opt then update private.crm_people set opt_out=true where workspace_id=wid and id=pid; end if;
    end if;
    if decision='new' and (item->>'recordType'='customer' or outcome='won') then
      update private.crm_people set customer_since=coalesce(closed_at,received),converted_by='Import'
        where workspace_id=wid and id=pid and customer_since is null;
    end if;
    if decision='link' then
      if policy->>'mode'='separate' or not exists(select from public.crm_leads l where l.workspace_id=wid and l.id=target
        and abs(extract(epoch from received-l.received_at))<=(policy->>'days')::int*86400
        and (policy->>'mode'='active' or lower(l.interest)=lower(interest_arg)))
        then raise check_violation using message='This inquiry falls outside your duplicate rules'; end if;
      if exists(select from private.crm_journeys where workspace_id=wid and lead_id=target and closed is not null)
        then raise check_violation using message='Choose an active inquiry'; end if;
      lid:=target; status_arg:='updated';
    else
      -- Roll back provisional inserts for an uncertain identity, but still validate every supplied field.
      begin
        if pid is null then
          insert into private.crm_people(workspace_id,name,phone,opt_out,customer_since,converted_by)
            values(wid,name_arg,phone_arg,opt,case when outcome='won' then closed_at when item->>'recordType'='customer' then received end,
              case when item->>'recordType'='customer' or outcome='won' then 'Import' end) returning id into pid;
        end if;
        insert into public.crm_leads(workspace_id,team,owner_id,source,interest,received_at)
          values(wid,coalesce(group_arg,'General'),case when hist then owner_arg end,src,interest_arg,received) returning id into lid;
        insert into private.crm_details(workspace_id,lead_id,customer_id) values(wid,lid,pid);
        insert into private.crm_journeys(workspace_id,lead_id,person_id,pipeline,stage,assigned_at,qualified_at,historical,
          attempt,connected,handoff_at,closed,deal)
          values(wid,lid,pid,pipeline_arg,stage_arg,null,case when stage_arg='qualified' then coalesce(qualified,received) end,hist,
            first_at,connected_at,handed,outcome,deal_arg);
        if hist then
          for milestone in select * from (values ('attempt',first_at),('connected',connected_at),('qualified',qualified),
            ('handoff',handed),(outcome,closed_at)) m(label,stamp) where stamp is not null and (label<>'handoff' or stamp is distinct from handed)
            union select 'handoff',handed where handed is not null loop
            insert into private.crm_activity(workspace_id,lead_id,author_id,credited_to,occurred_at,kind,event)
              values(wid,lid,actor,owner_arg,milestone.stamp,milestone.label,'{"historical":true,"automated":true}');
          end loop;
        end if;
        if changes<>'{}' then
          if decision='new' then
            select changes - array(select jsonb_object_keys(answers)) into changes from private.crm_people where workspace_id=wid and id=pid;
          end if;
          perform private.crm_profile(wid,lid,viewer,cfg,changes);
        end if;
        if issue is not null then raise sqlstate 'P1001'; end if;
        if callback is not null then
          if hist then insert into private.crm_deferred_tasks values(wid,lid,callback,false);
          else insert into private.crm_tasks(workspace_id,lead_id,kind,due) values(wid,lid,'followup',callback); end if;
        end if;
        if not hist then
          perform private.crm_route(wid,lid,jsonb_strip_nulls(metadata||jsonb_build_object('owner',owner_arg,
            'team',group_arg,'interest',interest_arg,'forceReview',forced,'fields',changes)));
        end if;
      exception when sqlstate 'P1001' then
        lid:=null; status_arg:='disputed';
        insert into private.crm_disputes(workspace_id,source,account,historical,input,reason,candidates)
          values(wid,src,acct,hist,case when ext is null and sub_id is null then item else item||jsonb_build_object('interest',interest_arg,'received',received) end,issue,options) returning id into did;
      end;
    end if;
    if decision='new' and changes<>'{}' then perform private.crm_reroute(wid,lid); end if;
    if lid is not null then
      insert into private.crm_activity(workspace_id,lead_id,author_id,occurred_at,kind,event)
        values(wid,lid,actor,received,case when decision='link' then 'linked inquiry' when hist then 'import' else 'intake' end,
          metadata||jsonb_strip_nulls(jsonb_build_object('decision',decision)));
    end if;
  end if;
  insert into private.crm_receipts(workspace_id,source,account,ref,record_type,lead_id,dispute_id)
    select wid,k->>0,k->>1,k->>2,k->>3,lid,did from jsonb_array_elements(keys_arg) k where k->>2 is not null
    on conflict do nothing;
  if hit and found then status_arg:='updated'; issue:='Added source reference'; end if;
  return jsonb_strip_nulls(jsonb_build_object('status',status_arg,'reason',issue,'id',lid,
    'review',case when status_arg='disputed' then did end,'input',jsonb_build_object('ref',ext,'name',name_arg,'followup',case when hist and lid is not null then callback end)));
end $$;

create function private.crm_batch(wid uuid,cmd jsonb) returns jsonb
language plpgsql set search_path='' as $$
declare
  batch_id uuid:=(cmd->>'batch')::uuid; src text:=trim(cmd->>'source'); acct text:=trim(cmd->>'account');
  hist boolean:=coalesce((cmd->>'historical')::boolean,true); entry jsonb; results jsonb:='[]'; outcome jsonb;
  prior private.crm_batches;
begin
  if (batch_id is not null and length(src) between 1 and 80 and length(acct) between 1 and 80
    and jsonb_typeof(cmd->'rows')='array' and jsonb_array_length(cmd->'rows') between 1 and 100) is not true
    then raise check_violation using message='Choose a source, account and 1–100 rows'; end if;
  select * into prior from private.crm_batches where workspace_id=wid and id=batch_id;
  if found then
    if prior.source<>src or prior.account<>acct or prior.historical<>hist then raise sqlstate 'PT409'; end if;
    return jsonb_build_object('rows',prior.rows);
  end if;
  -- Preview exercises the same writes and matching order, then rolls back its subtransaction.
  begin
    for entry in select * from jsonb_array_elements(cmd->'rows') loop
      begin
        outcome:=private.crm_ingest_row(wid,src,acct,hist,entry);
      exception when check_violation or data_exception or insufficient_privilege then
        outcome:=jsonb_build_object('status','invalid','input',entry,'reason',
          case when sqlstate='23514' and sqlerrm not like '%constraint%' then sqlerrm
            when sqlstate='42501' then 'Check field permissions and conditional visibility'
            else 'Check dates, owner IDs and field types' end);
      end;
      results:=results||jsonb_build_array(outcome);
    end loop;
    if cmd->>'kind'='preview' then raise sqlstate 'P1002'; end if;
    insert into private.crm_batches(workspace_id,id,source,account,historical,actor,rows)
      values(wid,batch_id,src,acct,hist,auth.uid(),results);
  exception when sqlstate 'P1002' then null;
  end;
  return jsonb_build_object('rows',results);
end $$;

create function private.crm_intake(wid uuid,cmd jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v jsonb:=private.crm_context(wid); op text:=cmd->>'kind'; page_id text:=cmd->>'page';
  result jsonb; candidate uuid; d private.crm_disputes; secret_arg text; due_at timestamptz;
  decision_arg text:=cmd->>'decision'; id_arg uuid; source_arg text; acct text; fields_arg jsonb;
begin
  if v is null or op is null or octet_length(cmd::text)>950000 then raise insufficient_privilege; end if;
  if op='data' and page_id in ('crmApprovals','crmRouting','summary') then
    return private.crm_routing_data(wid);
  end if;
  if op<>'data' then
    perform pg_advisory_xact_lock(hashtextextended(wid::text,42));
    perform pg_advisory_xact_lock_shared(hashtextextended(wid::text,310));
    v:=private.crm_context(wid);
    if v is null then raise insufficient_privilege; end if;
  end if;
  if op in ('routing','resolve','designate') then return private.crm_routing_action(wid,cmd); end if;
  -- Raw imports and identity reviews may contain records from multiple teams and restricted fields.
  if (v->>'administrator')::boolean is not true then raise insufficient_privilege; end if;
  if op='data' then
    result:=jsonb_build_object('policy',private.crm_policy(wid),'batches','[]'::jsonb,'disputes','[]'::jsonb,'sources','[]'::jsonb);
    if page_id in ('crmImports','crmBatches') then
      result:=result||private.crm_routing_data(wid);
      if page_id in ('crmBatches','crmImports') then
        result:=result||jsonb_build_object('batches',coalesce((select jsonb_agg(to_jsonb(b) order by created_at desc)
          from (select id,source,account,historical,created_at,rows from private.crm_batches
            where workspace_id=wid order by created_at desc limit (case when page_id='crmImports' then 1 else 30 end)) b),'[]'));
      end if;
    elsif page_id='crmSources' then
      result:=result||jsonb_build_object('sources',coalesce((select jsonb_agg(to_jsonb(s)-'fingerprint'-'workspace_id' order by source)
        from private.crm_senders s where workspace_id=wid),'[]'));
    elsif page_id='crmDuplicates' then
      result:=result||jsonb_build_object('disputes',coalesce((select jsonb_agg(to_jsonb(r)||jsonb_build_object('candidates',
        coalesce((select jsonb_agg(jsonb_build_object('id',l.id,'name',p.name,'phone',p.phone,'interest',l.interest,
          'at',l.received_at,'source',l.source,'closed',j.closed,'owner',m.name) order by array_position(r.candidates,l.id))
          from public.crm_leads l join private.crm_journeys j on j.workspace_id=l.workspace_id and j.lead_id=l.id
          join private.crm_people p on p.workspace_id=l.workspace_id and p.id=j.person_id
          left join private.crm_staff(wid) m on m.id=l.owner_id where l.workspace_id=wid and l.id=any(r.candidates)),'[]'))
          order by r.created_at)
        from (select id,source,account,historical,input,created_at,reason,candidates from private.crm_disputes
          where workspace_id=wid and decision is null order by created_at limit 100) r),'[]'));
    end if;
    return result;
  end if;
  if op in ('preview','import') then return private.crm_batch(wid,cmd); end if;
  id_arg:=(cmd->>'id')::uuid;
  if op='policy' then
    insert into private.crm_capture values(wid,cmd->>'mode',(cmd->>'days')::int,(cmd->>'names')::boolean)
      on conflict(workspace_id) do update set mode=excluded.mode,days=excluded.days,names=excluded.names;
  elsif op='source' then
    source_arg:=trim(cmd->>'source'); acct:=trim(cmd->>'account'); fields_arg:=coalesce(cmd->'mapping','{}');
    if (length(source_arg) between 1 and 80 and length(acct) between 1 and 80 and length(coalesce(cmd->>'form',''))<=150
      and jsonb_typeof(fields_arg)='object' and octet_length(fields_arg::text)<=4096) is not true
      then raise check_violation using message='Check the source, account and mapping'; end if;
    secret_arg:=gen_random_uuid()::text||gen_random_uuid()::text;
    insert into private.crm_senders(workspace_id,source,account,form,mapping,fingerprint)
      values(wid,source_arg,acct,trim(coalesce(cmd->>'form','')),fields_arg,sha256(convert_to(secret_arg,'UTF8')));
    return jsonb_build_object('secret',secret_arg);
  elsif op='toggle' then
    update private.crm_senders set enabled=(cmd->>'enabled')::boolean where workspace_id=wid and id=id_arg;
    if not found then raise insufficient_privilege; end if;
  elsif op='activate' then
    update private.crm_deferred_tasks set activated=true where workspace_id=wid and lead_id=id_arg and not activated returning due into due_at;
    if found then
      insert into private.crm_tasks(workspace_id,lead_id,kind,due) values(wid,id_arg,'followup',due_at);
      update private.crm_batches b set rows=(select jsonb_agg(case when x->>'id'=id_arg::text and x#>>'{input,followup}' is not null
        then jsonb_set(x,'{input,activated}','true') else x end order by n) from jsonb_array_elements(b.rows) with ordinality as e(x,n))
        where b.workspace_id=wid and b.historical and b.rows @> jsonb_build_array(jsonb_build_object('id',id_arg));
    end if;
  elsif op='match' then
    select * into d from private.crm_disputes where workspace_id=wid and id=id_arg and decision is null for update;
    if not found then raise sqlstate 'PT409'; end if;
    candidate:=nullif(cmd->>'lead','')::uuid;
    if (decision_arg='separate' or (decision_arg in ('link','new') and candidate=any(d.candidates))) is not true
      then raise insufficient_privilege; end if;
    result:=private.crm_ingest_row(wid,d.source,d.account,d.historical,d.input,decision_arg,candidate);
    update private.crm_receipts set lead_id=(result->>'id')::uuid,dispute_id=null where workspace_id=wid and dispute_id=d.id;
    update private.crm_batches b set rows=(select jsonb_agg(case when x->>'review'=d.id::text
      then result||jsonb_build_object('reason','Review completed') else x end order by n)
      from jsonb_array_elements(b.rows) with ordinality as e(x,n))
      where b.workspace_id=wid and b.rows @> jsonb_build_array(jsonb_build_object('review',d.id));
    update private.crm_disputes set decision=decision_arg,resolved_by=auth.uid(),resolved_at=now() where workspace_id=wid and id=d.id;
    return result;
  else raise check_violation;
  end if;
  return '{}'::jsonb;
end $$;

-- Only the server passes a bearer credential. Resolve both workspace and account from the registered sender.
create function private.crm_receive(secret text,payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  sender private.crm_senders; item jsonb:='{}'; result jsonb; k text; val jsonb;
begin
  select * into sender from private.crm_senders where enabled and fingerprint=sha256(convert_to(secret,'UTF8'));
  if not found or jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text)>32768 then raise insufficient_privilege; end if;
  perform pg_advisory_xact_lock(hashtextextended(sender.workspace_id::text,42));
  perform pg_advisory_xact_lock_shared(hashtextextended(sender.workspace_id::text,310));
  if not exists(select from private.crm_senders where id=sender.id and enabled) then raise insufficient_privilege; end if;
  foreach k in array array['ref','name','phone','interest','form','campaign','landingPage','ad','received','optOut','fields'] loop
    val:=payload->coalesce(sender.mapping->>k,k);
    if val is not null then item:=jsonb_set(item,array[k],val); end if;
  end loop;
  if sender.form<>'' and sender.form is distinct from item->>'form' then raise insufficient_privilege; end if;
  if nullif(trim(item->>'ref'),'') is null then raise check_violation using message='A stable reference is required'; end if;
  result:=private.crm_ingest_row(sender.workspace_id,sender.source,sender.account,false,item);
  return jsonb_build_object('status',result->>'status');
end $$;

create function public.crm_intake(wid uuid,cmd jsonb) returns jsonb language sql security invoker set search_path='' as $$
  select private.crm_intake(wid,cmd)
$$;
create function public.crm_receive(secret text,payload jsonb) returns jsonb language sql security definer set search_path='' as $$
  select private.crm_receive(secret,payload)
$$;
revoke all on function private.crm_policy(uuid),private.crm_batch(uuid,jsonb),
  private.crm_ingest_row(uuid,text,text,boolean,jsonb,text,uuid),private.crm_intake(uuid,jsonb),
  private.crm_receive(text,jsonb),public.crm_receive(text,jsonb),public.crm_intake(uuid,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function private.crm_intake(uuid,jsonb),public.crm_intake(uuid,jsonb) to authenticated;
grant execute on function public.crm_receive(text,jsonb) to service_role;

-- Apply identity review to manual entry as well. Never return another agent's customer or lead ID.
alter function private.crm_command(uuid,uuid,jsonb) rename to crm_routed_command;
create function private.crm_command(wid uuid,token uuid,cmd jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v jsonb:=private.crm_context(wid); policy jsonb; result jsonb; matches uuid[]; entry jsonb; actor uuid:=auth.uid();
  person_arg uuid; phone_arg text:=regexp_replace(cmd->>'phone','[ ()-]','','g');
begin
  if v is null then raise insufficient_privilege; end if;
  if cmd->>'kind' is distinct from 'create' then return private.crm_routed_command(wid,token,cmd); end if;
  if token is null or octet_length(cmd::text)>32768 or not v->'permissions' ?& array['create','contacts']
    or v->>'scope'='none' then raise insufficient_privilege; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,42));
  select r.result into result from private.crm_requests r where workspace_id=wid and r.actor=auth.uid() and r.token=$2;
  if found then return private.crm_routed_command(wid,token,cmd); end if;
  policy:=private.crm_policy(wid);
  person_arg:=nullif(cmd->>'person','')::uuid;
  select array_agg(l.id order by l.received_at desc) into matches
    from private.crm_people p join private.crm_journeys j on j.workspace_id=p.workspace_id and j.person_id=p.id
    join public.crm_leads l on l.workspace_id=j.workspace_id and l.id=j.lead_id
    where p.workspace_id=wid and (
      (person_arg is null and (p.phone=phone_arg or ((policy->>'names')::boolean and lower(p.name)=lower(trim(cmd->>'name')))))
      or (person_arg=p.id and j.closed is null and l.received_at>=now()-make_interval(days=>(policy->>'days')::int)
        and (policy->>'mode'='active' or (policy->>'mode'='interest' and lower(l.interest)=lower(trim(cmd->>'interest'))))));
  if matches is not null then
    if person_arg is not null and not exists(select from public.crm_leads l join private.crm_journeys j
      on l.workspace_id=j.workspace_id and l.id=j.lead_id where j.workspace_id=wid and j.person_id=person_arg
      and private.crm_visible(v,actor,l.owner_id,l.team)) then raise insufficient_privilege; end if;
    if length(coalesce(trim(cmd->>'interest'),'')) not between 1 and 200
      or (person_arg is null and (length(coalesce(trim(cmd->>'name'),'')) not between 1 and 150 or
        coalesce(phone_arg,'') !~ '^[+]?[0-9]{6,15}$')) then raise check_violation using message='Check contact and interest'; end if;
    entry:=jsonb_strip_nulls(jsonb_build_object('ref',token,'name',cmd->>'name','phone',phone_arg,'interest',cmd->>'interest',
      'campaign',cmd->>'campaign','form',cmd->>'form','received',now()));
    if person_arg is not null then
      select entry||jsonb_build_object('phone',phone,'name',name,'optOut',opt_out) into entry
        from private.crm_people where workspace_id=wid and id=person_arg;
    end if;
    insert into private.crm_disputes(workspace_id,source,account,historical,input,reason,candidates)
      values(wid,coalesce(nullif(trim(cmd->>'source'),''),'Manual'),'Manual entry',false,entry,'Possible repeat inquiry',matches);
    result:='{"submitted":true}';
    insert into private.crm_requests values(wid,actor,token,result);
    return result;
  end if;
  result:=private.crm_routed_command(wid,token,cmd);
  if result->>'id' is not null and private.crm_project(wid,actor,(result->>'id')::uuid,'search') is null then
    result:='{"submitted":true}';
    update private.crm_requests r set result='{"submitted":true}' where workspace_id=wid and r.actor=auth.uid() and r.token=$2;
  end if;
  return result;
end $$;
revoke all on function private.crm_routed_command(uuid,uuid,jsonb),private.crm_command(uuid,uuid,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function private.crm_command(uuid,uuid,jsonb) to authenticated;
