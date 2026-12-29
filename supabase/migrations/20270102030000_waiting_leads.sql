-- A lead that Facebook did not hand over at first is stored under the kind of form the portal knew then, Facebook or Instagram.
-- When its form is listed under the other kind later, the portal asked for it under the old kind: never, twice, or with the wrong source.
-- The function is the one of 20270102020000_lead_connections.sql. Only the part marked "New" is added.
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
  -- New: a lead that still waits for its details follows its form to the other kind. It is there once, with the rule and the source of that kind.
  if kind in ('fb_form','ig_form') then
    update private.crm_submissions s set channel=kind where s.workspace_id=wid and s.account=acct and s.ref=ref_arg
      and s.channel in ('fb_form','ig_form') and s.channel<>kind and s.state='failed' and s.input ? 'fetchFailed'
      and not exists(select from private.crm_submissions o where o.workspace_id=wid and o.channel=kind and o.account=acct and o.ref=ref_arg);
  end if;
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
