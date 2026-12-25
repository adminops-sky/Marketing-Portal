set local lock_timeout='4s';

-- No message content. The server routes signed events from bound business numbers only.
create table private.crm_wa_settings (
  workspace_id uuid primary key references public.workspaces on delete cascade,
  mode text not null check(mode in ('manual','required','automatic')),
  numbers jsonb not null
);
create table private.crm_wa_receipts (
  workspace_id uuid references public.workspaces on delete cascade,
  business_id text, external_id text, id uuid unique not null default gen_random_uuid(),
  phone text not null, outcome text not null check(outcome in ('Sent','Reply')),
  happened_at timestamptz not null, received_at timestamptz not null default clock_timestamp(),
  activity uuid references private.crm_activity(id) on delete cascade,
  reviewed_by uuid, primary key(workspace_id,business_id,external_id)
);
create index crm_wa_pending on private.crm_wa_receipts(workspace_id,received_at)
  where activity is null and reviewed_by is null;
alter table private.crm_wa_settings enable row level security;
alter table private.crm_wa_receipts enable row level security;
revoke all on private.crm_wa_settings,private.crm_wa_receipts from public,anon,authenticated,service_role;
alter table private.crm_journeys add column whatsapp_pending_at timestamptz;

-- Project tracking policy without business number identifiers or unresolved receipts.
alter function private.crm_desk(uuid) rename to crm_sales_desk;
create function private.crm_desk(wid uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select private.crm_sales_desk(wid)||jsonb_build_object('whatsapp',coalesce((
    select jsonb_build_object('mode',mode,'sent',numbers @> '[{"sent":true}]',
      'reply',numbers @> '[{"reply":true}]') from private.crm_wa_settings where workspace_id=wid
  ),'{"mode":"manual","sent":false,"reply":false}'::jsonb))
$$;

-- Serialize with routing, transfers, profile changes and verified receipts.
create function private.crm_wa_guard(wid uuid,lid uuid) returns text
language plpgsql set search_path='' as $$
declare v jsonb:=private.crm_context(wid); dest text;
begin
  if v is null or not v->'permissions' ?& array['whatsapp','contacts','edit'] then raise insufficient_privilege; end if;
  select p.phone into dest from public.crm_leads l
    join private.crm_journeys j on j.workspace_id=l.workspace_id and j.lead_id=l.id
    join private.crm_people p on p.workspace_id=j.workspace_id and p.id=j.person_id
    where l.workspace_id=wid and l.id=lid and l.owner_id=auth.uid()
      and private.crm_visible(v,auth.uid(),l.owner_id,l.team) and j.closed is null
      and not p.opt_out and p.phone ~ '^[+][1-9][0-9]{5,14}$' for update of l,j,p;
  if not found then raise insufficient_privilege; end if;
  return dest;
end $$;

alter function private.crm_command(uuid,uuid,jsonb) rename to crm_intake_command;
create function private.crm_command(wid uuid,token uuid,cmd jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  lid uuid; result jsonb; outcome text:=cmd->>'outcome'; due_at timestamptz;
  next_step text:=nullif(trim(cmd->>'next'),''); memo text:=nullif(trim(cmd->>'note'),'');
  stamp timestamptz; actor_id uuid:=auth.uid(); dest text;
begin
  if coalesce(cmd->>'kind','') not in ('whatsapp','whatsapp-dismiss') then
    return private.crm_intake_command(wid,token,cmd);
  end if;
  if token is null or octet_length(cmd::text)>32768 or private.crm_context(wid) is null then raise insufficient_privilege; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,42));
  lid:=(cmd->>'id')::uuid;
  dest:=private.crm_wa_guard(wid,lid);
  if cmd ? 'phone' and dest is distinct from cmd->>'phone' then raise insufficient_privilege; end if;
  result:=jsonb_build_object('id',lid);
  insert into private.crm_requests values(wid,actor_id,token,result) on conflict do nothing;
  if not found then return private.crm_intake_command(wid,token,cmd); end if;
  if cmd->>'kind'='whatsapp-dismiss' then
    update private.crm_journeys set whatsapp_pending_at=null where workspace_id=wid and lead_id=lid;
    return result;
  end if;
  if outcome is null or outcome not in ('Sent','Reply','Failed','No response','Follow-up scheduled')
    or length(memo)>3000 or length(next_step)>500
    or (cmd ? 'note' and jsonb_typeof(cmd->'note')<>'string')
    or (cmd ? 'next' and jsonb_typeof(cmd->'next')<>'string') then raise check_violation; end if;
  if exists(select from private.crm_wa_settings where workspace_id=wid and mode='required')
    and (coalesce(memo,'') !~ '[^[:space:]]' or coalesce(next_step,'') !~ '[^[:space:]]') then
    raise check_violation using message='Add a note and a next action for WhatsApp'; end if;
  stamp:=clock_timestamp();
  due_at:=nullif(cmd->>'due','')::timestamptz;
  if outcome='Follow-up scheduled' or lower(next_step) in ('follow-up','follow-up scheduled','schedule follow-up')
    or due_at is not null then
    if due_at is null or not isfinite(due_at) or due_at<=stamp then
      raise check_violation using message='Choose a future follow-up time'; end if;
    insert into private.crm_tasks(workspace_id,lead_id,kind,due,note)
      values(wid,lid,'followup',due_at,coalesce(memo,next_step));
  end if;
  insert into private.crm_activity(workspace_id,lead_id,author_id,credited_to,occurred_at,kind,event)
    values(wid,lid,actor_id,actor_id,stamp,'whatsapp',jsonb_strip_nulls(jsonb_build_object(
      'outcome',outcome,'note',memo,'next',next_step,'due',due_at)));
  update private.crm_journeys set whatsapp_pending_at=null,
    attempt=coalesce(attempt,case when outcome='Sent' then stamp end),
    connected=coalesce(connected,case when outcome='Reply' then stamp end)
    where workspace_id=wid and lead_id=lid;
  return result;
end $$;

-- A reviewer may explicitly choose one of the same-phone inquiries and one manual
-- report. Automatic confirmation requires one unambiguous report near event time.
create function private.crm_wa_apply(receipt private.crm_wa_receipts,lid uuid,manual_id uuid,reviewer uuid)
returns jsonb language plpgsql set search_path='' as $$
declare
  wid uuid:=receipt.workspace_id; owner_arg uuid; activity_id uuid; status text;
begin
  select l.owner_id into owner_arg from public.crm_leads l
    join private.crm_journeys j on j.workspace_id=l.workspace_id and j.lead_id=l.id
    join private.crm_people p on p.workspace_id=j.workspace_id and p.id=j.person_id
    where l.workspace_id=wid and l.id=lid and p.phone=receipt.phone and not p.opt_out
      and not j.historical and j.closed is null and l.owner_id is not null
      and j.assigned_at<=receipt.happened_at+interval '1 second' for update of l,j,p;
  if not found then raise check_violation using message='Review the current inquiry and contact'; end if;
  if manual_id is not null then
    update private.crm_activity set event=event||jsonb_build_object('verified',true,'verifiedAt',receipt.happened_at)
      where workspace_id=wid and lead_id=lid and id=manual_id and kind='whatsapp'
        and event->>'outcome'=receipt.outcome and not event ? 'verified' returning id into activity_id;
    if not found then raise check_violation using message='This report has changed'; end if;
    status:='confirmed';
  else
    insert into private.crm_activity(workspace_id,lead_id,author_id,credited_to,occurred_at,kind,event)
      values(wid,lid,wid,owner_arg,receipt.happened_at,'whatsapp',jsonb_build_object(
        'outcome',receipt.outcome,'verified',true,'automated',true)) returning id into activity_id;
    status:='recorded';
  end if;
  update private.crm_journeys set
    attempt=coalesce(attempt,case when receipt.outcome='Sent' then greatest(assigned_at,receipt.happened_at) end),
    connected=coalesce(connected,case when receipt.outcome='Reply' then greatest(assigned_at,receipt.happened_at) end),
    whatsapp_pending_at=case when whatsapp_pending_at>receipt.happened_at+interval '1 second' then whatsapp_pending_at end
    where workspace_id=wid and lead_id=lid;
  update private.crm_wa_receipts set activity=activity_id,reviewed_by=reviewer where id=receipt.id;
  return jsonb_build_object('status',status);
end $$;

create function public.crm_wa_event(wid uuid,number_id text,payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  receipt private.crm_wa_receipts; candidates uuid[]; reports uuid[];
  outcome_arg text:=payload->>'outcome'; stamp timestamptz:=(payload->>'at')::timestamptz;
begin
  if coalesce(payload->>'phone','') !~ '^[+][1-9][0-9]{5,14}$'
    or length(coalesce(trim(payload->>'id'),'')) not between 1 and 512
    or stamp is null or not isfinite(stamp) or stamp>clock_timestamp()+interval '1 minute'
    or coalesce(outcome_arg,'') not in ('Sent','Reply') then return '{"status":"unsupported"}'; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,42));
  if not exists(select from private.crm_wa_settings s,jsonb_array_elements(s.numbers) n
    where s.workspace_id=wid and s.mode='automatic' and n->>'id'=number_id
      and n->(case when outcome_arg='Sent' then 'sent' else 'reply' end)='true'::jsonb)
    then return '{"status":"unsupported"}'; end if;
  insert into private.crm_wa_receipts(workspace_id,business_id,external_id,phone,outcome,happened_at)
    values(wid,number_id,payload->>'id',payload->>'phone',outcome_arg,stamp)
    on conflict do nothing returning * into receipt;
  if not found then return '{"status":"duplicate"}'; end if;
  -- Never narrow a shared number to a single customer by ignoring another
  -- open inquiry simply because it is waiting for an owner or opted out.
  select array_agg(case when not p.opt_out and j.assigned_at<=stamp+interval '1 second'
    and l.owner_id is not null and not j.historical then j.lead_id end) into candidates from private.crm_people p
    join private.crm_journeys j on j.workspace_id=p.workspace_id and j.person_id=p.id
    join public.crm_leads l on j.workspace_id=l.workspace_id and j.lead_id=l.id
    where p.workspace_id=wid and p.phone=receipt.phone and j.closed is null;
  if cardinality(candidates) is distinct from 1 or candidates[1] is null then return '{"status":"review"}'; end if;
  select array_agg(id) into reports from private.crm_activity
    where workspace_id=wid and lead_id=candidates[1] and kind='whatsapp'
      and event->>'outcome'=outcome_arg and not event ? 'verified'
      and occurred_at between stamp-interval '15 minutes' and stamp+interval '15 minutes';
  -- Older events with a later report or an intervening transfer need review.
  if cardinality(reports)>1 or (reports is null and exists(
    select from private.crm_activity where workspace_id=wid and lead_id=candidates[1]
      and occurred_at>stamp and (kind in ('transfer','transfer approved') or
        (kind='whatsapp' and event->>'outcome'=outcome_arg and not event ? 'verified'))
  )) then return '{"status":"review"}'; end if;
  return private.crm_wa_apply(receipt,candidates[1],reports[1],null);
end $$;

create function private.crm_wa(wid uuid,cmd jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v jsonb; op text:=cmd->>'kind'; mode_arg text:=cmd->>'mode'; numbers_arg jsonb:=cmd->'numbers';
  lid uuid:=(cmd->>'id')::uuid; dest text; receipt private.crm_wa_receipts;
  settings jsonb; reviews jsonb;
begin
  if private.crm_context(wid) is null then raise insufficient_privilege; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,42));
  v:=private.crm_context(wid);
  if op='open' then
    dest:=private.crm_wa_guard(wid,lid);
    if dest is distinct from cmd->>'phone' then raise insufficient_privilege; end if;
    update private.crm_journeys set whatsapp_pending_at=clock_timestamp() where workspace_id=wid and lead_id=lid;
    return jsonb_build_object('phone',dest);
  end if;
  if v is null or not v ? 'administrator' or not v->'permissions' ? 'integrations' then raise insufficient_privilege; end if;
  if op='settings' then
    if mode_arg is null or mode_arg not in ('manual','required','automatic')
      or jsonb_typeof(numbers_arg) is distinct from 'array' or jsonb_array_length(numbers_arg)>100
      or exists(select from jsonb_array_elements(numbers_arg) n where
        coalesce(n->>'id','') !~ '^[0-9]{1,80}$' or jsonb_typeof(n->'id')<>'string'
        or jsonb_typeof(n->'sent') is distinct from 'boolean' or jsonb_typeof(n->'reply') is distinct from 'boolean'
        or n-array['id','sent','reply']<>'{}'::jsonb)
      or exists(select from jsonb_array_elements(numbers_arg) n group by n->>'id' having count(*)>1)
      or (mode_arg='automatic' and not (numbers_arg @> '[{"sent":true}]' or numbers_arg @> '[{"reply":true}]'))
      then raise check_violation using message='Confirm at least one supported event for automatic tracking'; end if;
    insert into private.crm_wa_settings values(wid,mode_arg,numbers_arg)
      on conflict(workspace_id) do update set mode=excluded.mode,numbers=excluded.numbers;
    return '{}';
  end if;
  if op in ('apply','dismiss') then
    if not v->'permissions' ?& array['contacts','history','assign'] or v->>'scope'<>'workspace'
      then raise insufficient_privilege; end if;
    select * into receipt from private.crm_wa_receipts where workspace_id=wid and id=(cmd->>'receipt')::uuid
      and reviewed_by is null and activity is null for update;
    if not found then raise check_violation using message='Refresh the review list'; end if;
    if op='apply' then
      return private.crm_wa_apply(receipt,lid,nullif(cmd->>'manual','')::uuid,auth.uid());
    end if;
    update private.crm_wa_receipts set reviewed_by=auth.uid() where id=receipt.id;
    return '{}';
  end if;
  if op is distinct from 'data' then raise check_violation; end if;
  select jsonb_build_object('mode',mode,'numbers',numbers) into settings from private.crm_wa_settings where workspace_id=wid;
  if found then
    select settings||jsonb_build_object('health',coalesce(jsonb_object_agg(business_id,
      jsonb_build_object('last',latest,'pending',pending)),'{}')) into settings
      from (select business_id,max(received_at) latest,count(*) filter(where activity is null and reviewed_by is null) pending
        from private.crm_wa_receipts where workspace_id=wid group by business_id) stats;
  end if;
  if v->'permissions' ?& array['contacts','history','assign'] and v->>'scope'='workspace' then
    select jsonb_agg(jsonb_build_object('id',r.id,'outcome',r.outcome,'at',r.happened_at,
      'number',r.business_id,'candidates',coalesce((
        select jsonb_agg(jsonb_build_object('id',l.id,'label',p.name||' · '||l.interest,
          'reports',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'at',a.occurred_at) order by a.occurred_at desc)
            from private.crm_activity a where a.workspace_id=wid and a.lead_id=l.id and a.kind='whatsapp'
            and a.event->>'outcome'=r.outcome and not a.event ? 'verified'),'[]')))
        from private.crm_people p join private.crm_journeys j on j.workspace_id=p.workspace_id and j.person_id=p.id
        join public.crm_leads l on l.workspace_id=j.workspace_id and l.id=j.lead_id
        where p.workspace_id=wid and p.phone=r.phone and not p.opt_out and not j.historical and j.closed is null
          and l.owner_id is not null and j.assigned_at<=r.happened_at+interval '1 second'),'[]')) order by r.received_at)
      into reviews from (select * from private.crm_wa_receipts where workspace_id=wid and activity is null
        and reviewed_by is null order by received_at limit 50) r;
  end if;
  return coalesce(settings,'{"mode":"manual","numbers":[]}')||jsonb_build_object('reviews',coalesce(reviews,'[]'));
end $$;

create function public.crm_wa(wid uuid,cmd jsonb) returns jsonb
language sql security invoker set search_path='' as $$ select private.crm_wa(wid,cmd) $$;
revoke all on function private.crm_wa_guard(uuid,uuid),private.crm_wa_apply(private.crm_wa_receipts,uuid,uuid,uuid),
  private.crm_intake_command(uuid,uuid,jsonb),private.crm_command(uuid,uuid,jsonb),private.crm_sales_desk(uuid),
  private.crm_desk(uuid),private.crm_wa(uuid,jsonb),public.crm_wa(uuid,jsonb),public.crm_wa_event(uuid,text,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function public.crm_wa_event(uuid,text,jsonb) to service_role;
grant execute on function private.crm_command(uuid,uuid,jsonb),private.crm_desk(uuid),private.crm_wa(uuid,jsonb),
  public.crm_wa(uuid,jsonb) to authenticated;
