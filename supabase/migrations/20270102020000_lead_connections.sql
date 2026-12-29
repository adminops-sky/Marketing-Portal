set local lock_timeout='4s';

-- 1. A lead from a form that is not on the list waits in Needs review. It never becomes a lead by itself, and it is never dropped.
-- Changed: the reason, the checks of payload ? 'unlisted', and a lead that fails again takes the newer reason. The rest is the running text.
create or replace function private.crm_social_receive(wid uuid,kind text,acct text,payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  c private.crm_channels; e private.crm_submissions; item jsonb; result text;
  ref_arg text:=nullif(trim(payload->>'ref'),'');
begin
  if ref_arg is null or octet_length(payload::text)>16384 or length(ref_arg)>200 then raise check_violation; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,42));
  perform pg_advisory_xact_lock_shared(hashtextextended(wid::text,310));
  select * into c from private.crm_channels where workspace_id=wid and channel=kind and account=acct;
  -- Nobody has said yet whether this form is for Facebook or Instagram, so either of the two that is on keeps the lead.
  if payload ? 'unlisted' and coalesce(c.mode,'off')='off' and kind in ('fb_form','ig_form') then
    select * into c from private.crm_channels where workspace_id=wid and channel in ('fb_form','ig_form') and account=acct and mode<>'off' order by channel limit 1;
    if found then kind:=c.channel; end if;
  end if;
  if c.mode is null or c.mode='off' then return '{"status":"off"}'; end if;
  select * into e from private.crm_submissions where workspace_id=wid and channel=kind and account=acct and ref=ref_arg;
  if found and e.state='failed' and e.input ? 'fetchFailed' and payload ? 'fetchFailed' then
    update private.crm_submissions set input=input||jsonb_build_object('fetchFailed',payload->'fetchFailed') where id=e.id;
  end if;
  if e.id is not null and (e.state<>'failed' or payload ? 'fetchFailed') then return '{"status":"duplicate"}'; end if;
  select jsonb_object_agg(key,value) into item from jsonb_each(payload) where key in
    ('name','phone','interest','campaign','ref','ad','form','received','sender','excerpt','optOut','landingPage','fetchFailed','note');
  if kind='ctwa' and nullif(item->>'ad','') is null then raise check_violation; end if;
  insert into private.crm_submissions(workspace_id,channel,account,ref,input,state,reason)
    values(wid,kind,acct,ref_arg,item,case when item ? 'fetchFailed' then 'failed' else 'review' end,
      case when item ? 'fetchFailed' then 'Could not retrieve form details'
        when payload ? 'unlisted' then 'This form is not on the list in Social sources'
        when c.mode='review' then 'Review before capture' else 'Contact details needed' end)
    on conflict(workspace_id,channel,account,ref) do update set input=excluded.input,state=excluded.state,reason=excluded.reason
    returning * into e;
  result:=e.state;
  if result<>'failed' then
    update private.crm_channels set last_receipt=clock_timestamp() where workspace_id=wid and channel=kind and account=acct;
    if c.mode='auto' and not payload ? 'unlisted' and ((nullif(trim(item->>'name'),'') is not null and nullif(trim(item->>'phone'),'') is not null)
      or (kind in ('ig_comment','fb_comment','ig_dm','messenger') and nullif(item->>'sender','') is not null)) then
      result:=private.crm_capture_submission(e,item,null);
    end if;
  end if;
  return jsonb_build_object('status',result);
end $$;

-- 2. Adding, removing or reordering form IDs keeps capture on. Before, it switched every form of the Page or account off, and their leads were lost.
-- A first connection, a disconnected one and another Instagram account still start with capture off.
-- Saving a connection also asks at once for the leads that failed before, for example because the token had ended.
create or replace function public.crm_meta_manage(wid uuid,actor uuid,cmd jsonb) returns boolean
language plpgsql security definer set search_path='' as $$
declare
  acct text:=cmd->>'account'; network text:=coalesce(cmd->>'provider','page'); op text:=cmd->>'kind';
  ig text:=cmd->>'instagram'; old_page private.crm_meta_pages; old_link private.crm_channel_accounts;
  allowed text[]; ig_ids text[]; target text; remaining jsonb;
begin
  perform pg_advisory_xact_lock(hashtextextended(wid::text,42));
  perform pg_advisory_xact_lock_shared(hashtextextended(wid::text,310));
  if private.crm_for_member(wid,actor)->>'administrator' is distinct from 'true'
    or exists(select from private.workspace_demos where workspace_id=wid) then raise insufficient_privilege; end if;
  if (op in ('save','remove') and acct ~ '^[1-9][0-9]{0,29}$' and network in ('page','whatsapp','google','tiktok')) is not true
    then raise check_violation; end if;
  allowed:=array(select jsonb_array_elements_text(cmd->'forms'));
  ig_ids:=array(select jsonb_array_elements_text(cmd->'igForms'));
  if exists(select from unnest(allowed||ig_ids) f where f is null or f !~ '^[1-9][0-9]{0,29}$')
    or allowed && ig_ids then raise check_violation; end if;
  if network='page' then
    select * into old_page from private.crm_meta_pages where workspace_id=wid and account=acct for update;
    if old_page.revision::text is distinct from cmd->>'revision' then return false; end if;
    if op='save' then
      if cmd->>'dataset' is not null and cardinality(allowed)=0 then raise check_violation; end if;
      -- Permit moving a form between classifications in the same transaction.
      update private.crm_meta_pages set ig_forms='{}' where workspace_id=wid and account=acct;
    else
      update private.crm_channel_accounts set revision=gen_random_uuid() where workspace_id=wid and page_id=acct;
    end if;
    if not private.crm_meta_manage(wid,actor,cmd) then raise sqlstate 'P0002'; end if;
    if op='save' then
      update private.crm_meta_pages set instagram=ig,ig_forms=ig_ids,label=cmd->>'label' where workspace_id=wid and account=acct;
      update private.crm_submissions set decided_at=null where workspace_id=wid and account=acct and state='failed' and input ? 'fetchFailed';
    end if;
    update private.crm_channels set mode='off',changed_by=actor,changed_at=now() where workspace_id=wid and (
      (account=acct and channel in ('messenger','fb_comment','ig_form','fb_form') and (op='remove' or old_page.account is null))
      or (account=acct and channel='ig_form' and ig is distinct from old_page.instagram)
      or (channel in ('ig_dm','ig_comment') and account in (old_page.instagram,ig) and (op='remove' or ig is distinct from old_page.instagram)));
    return true;
  end if;
  select * into old_link from private.crm_channel_accounts where provider=network and account=acct for update;
  if (old_link.workspace_id is not null and old_link.workspace_id<>wid)
    or old_link.revision::text is distinct from cmd->>'revision' then return false;end if;
  target:=case when network='whatsapp' then 'ctwa' else network end;
  if op='remove' then
    if old_link.account is null then return false;end if;
    delete from private.crm_channel_accounts where workspace_id=wid and provider=network and account=acct;
  else
    if network<>'whatsapp' and (cardinality(allowed)=0 or cmd->>'pageId' is not null) then raise check_violation;end if;
    insert into private.crm_channel_accounts(workspace_id,provider,account,label,page_id,forms,digest)
      values(wid,network,acct,cmd->>'label',cmd->>'pageId',allowed,coalesce(cmd->>'digest',old_link.digest))
    on conflict(provider,account) do update set label=excluded.label,page_id=excluded.page_id,
      forms=excluded.forms,digest=excluded.digest,revision=excluded.revision
      where crm_channel_accounts.workspace_id=wid and crm_channel_accounts.revision=old_link.revision;
    if not found then return false;end if;
  end if;
  if op='remove' or old_link.account is null then
    update private.crm_channels set mode='off',changed_by=actor,changed_at=now()
      where workspace_id=wid and account=acct and channel=target;
    if network='whatsapp' then
      select coalesce(jsonb_agg(n),'[]') into remaining from private.crm_wa_settings s,jsonb_array_elements(s.numbers) n
        where s.workspace_id=wid and n->>'id'<>acct;
      update private.crm_wa_settings set numbers=remaining,mode=case when mode='automatic' and
        not (remaining @> '[{"sent":true}]' or remaining @> '[{"reply":true}]') then 'manual' else mode end where workspace_id=wid;
    end if;
  end if;
  insert into private.crm_history(workspace_id,actor,kind,subject,after_value)
    values(wid,actor,'workflow','Channel accounts',to_jsonb(network||' '||acct||' '||op));
  return true;
exception when unique_violation or no_data_found then return false;
end $$;

-- 3. Facebook keeps a lead for 90 days, so the portal asks for a failed one as long. Before, it gave up after three days.
create or replace function public.claim_crm_form_retries() returns table(wid uuid,channel text,account text,input jsonb)
language sql security definer set search_path='' as $$
  update private.crm_submissions s set decided_at=now() from (
    select f.id from private.crm_submissions f where f.state='failed' and f.input ? 'fetchFailed' and f.arrived>now()-interval '90 days'
      and coalesce(f.decided_at,f.arrived)+greatest(interval '5 minutes',f.decided_at-f.arrived)<=now()
    order by f.arrived limit 5 for update skip locked) due
  where s.id=due.id returning s.workspace_id,s.channel,s.account,s.input
$$;

-- 4. A lead that failed first and was accepted later is reported to Meta too, when sharing is on.
drop trigger crm_meta_captured on private.crm_submissions;
create trigger crm_meta_captured after update of state on private.crm_submissions
  for each row when (new.channel='fb_form' and new.state='inserted' and old.state in ('review','failed') and new.ref ~ '^[0-9]{1,30}$')
  execute function private.crm_meta_submission();

-- 5. A Page token from a Facebook login has no end date. Before, the portal stopped reading the Page after 60 days, with the end date of the login.
-- Changed: 'expires_at'. Pages that are connected already get it with their next reconnect.
create or replace function public.social_connect(wid uuid, actor_id uuid, network text, external_key text, label text, revision_id uuid, page_token text)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  key_id text:=external_key; title text:=label; result uuid; grant_data jsonb;
begin
  perform pg_advisory_xact_lock(hashtextextended(wid::text,744));
  perform private.lock_meta_operator(wid,actor_id);
  if not private.social_operator(wid,actor_id) then raise insufficient_privilege; end if;
  if network='tiktok' then
    select t.external_id,t.display_name,v.decrypted_secret::jsonb into key_id,title,grant_data
    from private.tiktok_offers t join vault.decrypted_secrets v on v.id=t.secret_id
    where t.workspace_id=wid and t.actor_id=$2 and t.id=revision_id and t.expires_at>now() for update of t;
    delete from private.tiktok_offers t where t.id=revision_id and t.workspace_id=wid and t.actor_id=$2;
  else
    if external_key !~ '^[0-9]{1,32}$' or (network='facebook' and coalesce(length(page_token),0)<8)
      then raise check_violation; end if;
    select jsonb_build_object('access_token',case when network='facebook' then page_token else v.decrypted_secret end,
      'expires_at',case when network<>'facebook' then c.user_token_expires_at end) into grant_data
    from private.workspace_meta_credentials c join vault.decrypted_secrets v on v.id=c.user_secret_id
    where c.workspace_id=wid and c.revision=revision_id and not c.page_only
      and (c.user_token_expires_at is null or c.user_token_expires_at>now());
  end if;
  if grant_data is null then raise sqlstate 'PT409'; end if;
  perform pg_advisory_xact_lock(hashtextextended(network||':'||key_id,746));
  if exists(select from public.meta_portfolios p where p.origin='graph' and p.workspace_id<>wid
    and ((network='facebook' and p.page_id=key_id) or (network='instagram' and p.instagram_id=key_id)))
    then raise insufficient_privilege; end if;
  insert into private.social_accounts as a(workspace_id,provider,external_id,display_name,sponsor,secret_id)
    values(wid,network,key_id,title,$2,vault.create_secret(grant_data::text,null,'Company social grant',null))
    on conflict(provider,external_id) where not demo do update
      set display_name=excluded.display_name,sponsor=excluded.sponsor,secret_id=excluded.secret_id,
        due_at=now(),status='ready',failures=0,claim=null where a.workspace_id=wid
    returning a.id into result;
  if result is null then raise insufficient_privilege; end if;
  return result;
end $$;

-- 6. A weaker second run keeps the figures of the first run of that day. Before, a passing error at Meta in the evening emptied the morning's figures.
-- Changed: the part after "do update set".
create or replace function public.finish_social_job(account uuid,lease uuid,outcome text,counts jsonb,posts jsonb) returns boolean
language plpgsql security definer set search_path='' as $$
declare
  saved private.social_accounts;
  captured timestamptz:=statement_timestamp();
begin
  select * into saved from private.social_accounts a where a.id=account and a.claim=lease and a.due_at>now() for update;
  if not found then return false; end if;
  if not private.social_operator(saved.workspace_id,saved.sponsor) then outcome:='access'; end if;
  if outcome in ('current','partial') then
    insert into private.social_snapshots as kept(account_id,day,observed_at,metrics,content)
      values (account,(captured at time zone 'Africa/Cairo')::date,captured,counts,posts)
      on conflict(account_id,day) do update set observed_at=excluded.observed_at,
        metrics=case when outcome='partial' then kept.metrics||jsonb_strip_nulls(excluded.metrics) else excluded.metrics end,
        content=case when outcome='partial' and excluded.content='[]' then kept.content else excluded.content end;
    update private.social_accounts a set status=outcome,claim=null,due_at=captured+interval '12 hours',
      last_success_at=captured,failures=0,capabilities=array(select jsonb_object_keys(jsonb_strip_nulls(counts)) order by 1)
      where a.id=account;
  elsif outcome in ('access','rate','unavailable') then
    update private.social_accounts a set status=outcome,claim=null,failures=least(8,failures+1),
      due_at=case when outcome<>'access' then captured+interval '5 minutes'*power(2,least(failures,7)) end
      where a.id=account;
  else raise check_violation;
  end if;
  return true;
end $$;

-- 7. A Page whose token Meta refuses is asked again twice a day instead of every five minutes. The failing calls could use up the limit of the app.
create or replace function public.pending_meta_snapshots(batch_size integer) returns table(workspace_id uuid)
language sql stable security definer set search_path='' as $$
  select p.workspace_id from public.meta_portfolios p
  join private.workspace_meta_credentials c on c.workspace_id=p.workspace_id
  where p.origin='graph' and c.page_secret_id is not null
    and (p.last_attempt is null or p.last_attempt<now()-case when p.status='access' then interval '12 hours' else interval '5 minutes' end)
    and not exists(select 1 from public.meta_daily_metrics m where m.workspace_id=p.workspace_id
      and m.page_id=p.page_id and m.origin=p.origin and m.day=(now() at time zone 'Africa/Cairo')::date
      and m.instagram_id is not distinct from p.instagram_id)
  order by p.last_attempt asc nulls first,p.workspace_id
  limit greatest(1,least(20,batch_size))
$$;

-- 8. Lead forms come first in Needs review. Before, 100 waiting comments and messages hid a paid lead that arrived after them.
-- Changed: "order by" in op='review'.
create or replace function private.crm_social(wid uuid, cmd jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  op text:=cmd->>'kind'; e private.crm_submissions; result text; item jsonb;
begin
  if op is null or octet_length(cmd::text)>8192 then raise insufficient_privilege; end if;
  if op not in ('data','review') then
    perform pg_advisory_xact_lock(hashtextextended(wid::text,42));
    perform pg_advisory_xact_lock_shared(hashtextextended(wid::text,310));
  end if;
  if (private.crm_context(wid)->>'administrator')::boolean is not true then raise insufficient_privilege; end if;
  if op not in ('data','review') and not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429'; end if;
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
      select id,channel,account,private.hide_input(input) input,reason,arrived from private.crm_submissions where workspace_id=wid
        and state in ('review','failed') order by channel in ('fb_comment','ig_comment','messenger','ig_dm'),arrived limit 100) r),'[]'::jsonb));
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
      where key in ('name','phone','interest') and jsonb_typeof(value)='string' and (key<>'phone' or value<>'""');
    result:=private.crm_capture_submission(e,item,auth.uid());
    return jsonb_build_object('status',result);
  end if;
  raise check_violation;
end $$;

-- 9. A person can accept a lead without a phone number, for example from a form that asks only for an email. It is marked "Check the phone number", like leads from a website.
-- Changed: the last part of the call of crm_ingest_row.
create or replace function private.crm_capture_submission(e private.crm_submissions, item jsonb, actor uuid)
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
      elsif exists(select from private.crm_receipts r join private.crm_journeys j on j.workspace_id=r.workspace_id and j.lead_id=r.lead_id
          join public.crm_leads l on l.workspace_id=r.workspace_id and l.id=r.lead_id
        where r.workspace_id=e.workspace_id and r.source=lower(src) and r.account=e.account and r.ref=author
          and r.record_type='sender' and j.closed is null) then
        select r.lead_id into lid from private.crm_receipts r where r.workspace_id=e.workspace_id and r.source=lower(src)
          and r.account=e.account and r.ref=author and r.record_type='sender';
        insert into private.crm_receipts(workspace_id,source,account,ref,record_type,lead_id)
          values(e.workspace_id,lower(src),e.account,e.ref,'lead',lid);
        insert into private.crm_activity(workspace_id,lead_id,author_id,occurred_at,kind,event)
          values(e.workspace_id,lid,coalesce(actor,e.workspace_id),coalesce(nullif(item->>'received','')::timestamptz,e.arrived),'linked inquiry',
            jsonb_build_object('source',src,'account',e.account,'reference',e.ref,'automated',true,'channel',e.channel));
        perform private.give_lead_client(e.workspace_id,lid,item,e.account);
        result:='updated';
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
          values(e.workspace_id,lower(src),e.account,e.ref,'lead',lid),(e.workspace_id,lower(src),e.account,author,'sender',lid)
          on conflict(workspace_id,source,account,ref,record_type) do update set lead_id=excluded.lead_id,dispute_id=null;
        insert into private.crm_activity(workspace_id,lead_id,author_id,occurred_at,kind,event)
          values(e.workspace_id,lid,coalesce(actor,e.workspace_id),received,'intake',
            jsonb_build_object('source',src,'account',e.account,'reference',e.ref,'automated',true,'channel',e.channel));
        perform private.crm_route(e.workspace_id,lid,jsonb_build_object('account',e.account,'forceReview',
          case when cfg->>'selection'<>'default' and jsonb_array_length(cfg->'pipelines')>1 then 'Choose a pipeline' end));
        result:='inserted';
      end if;
    else
      result:=private.crm_ingest_row(e.workspace_id,src,e.account,false,item||jsonb_build_object(
      'ref',e.ref,'platform',src,'submission',e.ref)
        ||case when actor is not null and nullif(trim(item->>'phone'),'') is null then '{"phone":"","checkPhone":true}'::jsonb else '{}' end)->>'status';
    end if;
  exception when check_violation or data_exception then
    failure:='Check the supplied details and contact number'; result:='failed';
  end;
  update private.crm_submissions set state=result,reason=failure,
    input=case when result='failed' then item else '{}'::jsonb end,decided_by=actor,decided_at=now()
    where id=e.id;
  return result;
end $$;

notify pgrst,'reload schema';
