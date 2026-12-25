set local lock_timeout='4s';

-- Provider credentials and the account-to-workspace allowlist stay on the server.
create table private.crm_channels (
  workspace_id uuid references public.workspaces on delete cascade,
  channel text check(channel in ('fb_form','ig_form','messenger','ig_dm','fb_comment','ig_comment','ctwa','google','tiktok')),
  account text check(length(account) between 1 and 80),
  mode text not null check(mode in ('auto','review','off')),
  last_receipt timestamptz, changed_by uuid not null, changed_at timestamptz not null default now(),
  primary key(workspace_id,channel,account)
);
create table private.crm_submissions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null, channel text not null, account text not null,
  ref text not null check(length(ref) between 1 and 200),
  input jsonb not null, state text not null, reason text, arrived timestamptz not null default clock_timestamp(),
  decided_by uuid, decided_at timestamptz,
  foreign key(workspace_id,channel,account) references private.crm_channels on delete cascade,
  unique(workspace_id,channel,account,ref)
);
create index crm_pending_submissions on private.crm_submissions(workspace_id,arrived) where state in ('review','failed');
alter table private.crm_channels enable row level security;
alter table private.crm_submissions enable row level security;
revoke all on private.crm_channels,private.crm_submissions from public,anon,authenticated,service_role;

-- No client-supplied owner, workflow state, timer or historical flag.
create function private.crm_capture_submission(e private.crm_submissions, item jsonb, actor uuid)
returns text language plpgsql set search_path='' as $$
declare
  src text:=case when e.channel like 'ig_%' then 'Instagram' when e.channel='google' then 'Google Ads'
    when e.channel='tiktok' then 'TikTok' when e.channel='ctwa' then 'WhatsApp' else 'Facebook' end;
  result text; failure text; lid uuid; pid uuid; cfg jsonb;
  received timestamptz; interest_arg text; author text:=nullif(trim(item->>'sender'),'');
begin
  begin
    -- Social contacts can have a platform identity before they share a phone.
    if e.channel in ('ig_comment','fb_comment','ig_dm','messenger') and author is not null
      and nullif(trim(item->>'phone'),'') is null then
      if exists(select from private.crm_receipts where workspace_id=e.workspace_id and source=lower(src)
        and account=e.account and ref=e.ref and record_type='lead') then
        result:='skipped';
      else
        cfg:=private.crm_rules(e.workspace_id);
        received:=coalesce(nullif(item->>'received','')::timestamptz,e.arrived);
        interest_arg:=coalesce(nullif(trim(item->>'interest'),''),'Interest pending');
        if length(interest_arg)>200 or length(author)>200 or not isfinite(received) then raise check_violation; end if;
        insert into private.crm_people(workspace_id,name,phone)
          values(e.workspace_id,left(coalesce(nullif(trim(item->>'name'),''),src||' · '||author),120),'') returning id into pid;
        insert into public.crm_leads(workspace_id,team,source,interest,received_at)
          values(e.workspace_id,'General',src,interest_arg,received) returning id into lid;
        insert into private.crm_details(workspace_id,lead_id,customer_id) values(e.workspace_id,lid,pid);
        insert into private.crm_journeys(workspace_id,lead_id,person_id,pipeline,stage,assigned_at)
          values(e.workspace_id,lid,pid,cfg#>>'{pipelines,0,id}','new',null);
        insert into private.crm_receipts(workspace_id,source,account,ref,record_type,lead_id)
          values(e.workspace_id,lower(src),e.account,e.ref,'lead',lid);
        insert into private.crm_activity(workspace_id,lead_id,author_id,occurred_at,kind,event)
          values(e.workspace_id,lid,coalesce(actor,e.workspace_id),received,'intake',
            jsonb_build_object('source',src,'account',e.account,'reference',e.ref,'automated',true,'channel',e.channel));
        perform private.crm_route(e.workspace_id,lid,jsonb_build_object('forceReview',
          case when cfg->>'selection'<>'default' and jsonb_array_length(cfg->'pipelines')>1 then 'Choose a pipeline' end));
        result:='inserted';
      end if;
    else
      result:=private.crm_ingest_row(e.workspace_id,src,e.account,false,item||jsonb_build_object(
      'ref',e.ref,'platform',src,'submission',e.ref))->>'status';
    end if;
  exception when check_violation or data_exception then
    failure:='Check the supplied details and contact number'; result:='failed';
  end;
  update private.crm_submissions set state=result,reason=failure,
    input=case when result='failed' then item else '{}'::jsonb end,decided_by=actor,decided_at=now()
    where id=e.id;
  return result;
end $$;

create function private.crm_social_receive(wid uuid,kind text,acct text,payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  c private.crm_channels; e private.crm_submissions; item jsonb; result text;
  ref_arg text:=nullif(trim(payload->>'ref'),'');
begin
  if ref_arg is null or octet_length(payload::text)>16384 or length(ref_arg)>200 then raise check_violation; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,42));
  perform pg_advisory_xact_lock_shared(hashtextextended(wid::text,310));
  select * into c from private.crm_channels where workspace_id=wid and channel=kind and account=acct;
  if not found or c.mode='off' then return '{"status":"off"}'; end if;
  select * into e from private.crm_submissions where workspace_id=wid and channel=kind and account=acct and ref=ref_arg;
  if found and (e.state<>'failed' or payload ? 'fetchFailed') then return '{"status":"duplicate"}'; end if;
  select jsonb_object_agg(key,value) into item from jsonb_each(payload) where key in
    ('name','phone','interest','campaign','ref','ad','form','received','sender','excerpt','optOut','landingPage','fetchFailed');
  if kind='ctwa' and nullif(item->>'ad','') is null then raise check_violation; end if;
  insert into private.crm_submissions(workspace_id,channel,account,ref,input,state,reason)
    values(wid,kind,acct,ref_arg,item,case when item ? 'fetchFailed' then 'failed' else 'review' end,
      case when item ? 'fetchFailed' then 'Could not retrieve form details'
        when c.mode='review' then 'Review before capture' else 'Contact details needed' end)
    on conflict(workspace_id,channel,account,ref) do update set input=excluded.input,state=excluded.state,reason=excluded.reason
    returning * into e;
  result:=e.state;
  if result<>'failed' then
    update private.crm_channels set last_receipt=clock_timestamp() where workspace_id=wid and channel=kind and account=acct;
    if c.mode='auto' and ((nullif(trim(item->>'name'),'') is not null and nullif(trim(item->>'phone'),'') is not null)
      or (kind in ('ig_comment','fb_comment','ig_dm','messenger') and nullif(item->>'sender','') is not null)) then
      result:=private.crm_capture_submission(e,item,null);
    end if;
  end if;
  return jsonb_build_object('status',result);
end $$;

create function private.crm_social(wid uuid,cmd jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  op text:=cmd->>'kind'; e private.crm_submissions; result text; item jsonb;
begin
  if op is null or octet_length(cmd::text)>8192 then raise insufficient_privilege; end if;
  if op not in ('data','review') then
    perform pg_advisory_xact_lock(hashtextextended(wid::text,42));
    perform pg_advisory_xact_lock_shared(hashtextextended(wid::text,310));
  end if;
  if (private.crm_context(wid)->>'administrator')::boolean is not true then raise insufficient_privilege; end if;
  if op='data' then
    return jsonb_build_object('channels',coalesce((select jsonb_agg(jsonb_build_object(
      'channel',c.channel,'account',c.account,'mode',c.mode,'last',c.last_receipt,
      'pending',s.n,'failure',s.failure))
      from private.crm_channels c cross join lateral (
        select count(*) n,max(reason) filter(where state='failed') failure from private.crm_submissions
        where workspace_id=wid and channel=c.channel and account=c.account and state in ('failed','review')) s
      where c.workspace_id=wid), '[]'::jsonb));
  elsif op='review' then
    return jsonb_build_object('events',coalesce((select jsonb_agg(to_jsonb(r)) from (
      select id,channel,account,input,reason,arrived from private.crm_submissions where workspace_id=wid
        and state in ('review','failed') order by arrived limit 100) r),'[]'::jsonb));
  elsif op='configure' then
    insert into private.crm_channels(workspace_id,channel,account,mode,changed_by)
      values(wid,cmd->>'channel',trim(cmd->>'account'),cmd->>'mode',auth.uid())
      on conflict(workspace_id,channel,account) do update set mode=excluded.mode,changed_by=auth.uid(),changed_at=now();
    return '{"status":"saved"}';
  end if;
  select * into e from private.crm_submissions where workspace_id=wid and id=(cmd->>'id')::uuid and state in ('review','failed');
  if not found then raise sqlstate 'PT409'; end if;
  if op='dismiss' then
    update private.crm_submissions set state='dismissed',input='{}',decided_by=auth.uid(),decided_at=now() where id=e.id;
    return '{"status":"dismissed"}';
  elsif op='accept' and not e.input ? 'fetchFailed' then
    select e.input || coalesce(jsonb_object_agg(key,value),'{}') into item from jsonb_each(cmd)
      where key in ('name','phone','interest') and jsonb_typeof(value)='string';
    result:=private.crm_capture_submission(e,item,auth.uid());
    return jsonb_build_object('status',result);
  end if;
  raise check_violation;
end $$;

create function public.crm_social(wid uuid,cmd jsonb) returns jsonb language sql security invoker set search_path='' as $$
  select private.crm_social(wid,cmd)
$$;
create function public.crm_social_receive(wid uuid,kind text,acct text,payload jsonb)
returns jsonb language sql security definer set search_path='' as $$
  select private.crm_social_receive(wid,kind,acct,payload)
$$;
revoke all on function private.crm_capture_submission(private.crm_submissions,jsonb,uuid),
  public.crm_social(uuid,jsonb),private.crm_social(uuid,jsonb),
  public.crm_social_receive(uuid,text,text,jsonb),private.crm_social_receive(uuid,text,text,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function public.crm_social(uuid,jsonb),private.crm_social(uuid,jsonb) to authenticated;
grant execute on function public.crm_social_receive(uuid,text,text,jsonb) to service_role;
