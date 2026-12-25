set local lock_timeout='4s';

-- One verified Page per binding. Credentials are sealed on the application server.
create table private.crm_meta_pages (
  workspace_id uuid references public.workspaces on delete cascade,
  account text unique check(account ~ '^[1-9][0-9]{0,29}$'),
  forms text[] not null check(cardinality(forms) between 1 and 100),
  page text not null, dataset text check(dataset ~ '^[1-9][0-9]{0,29}$'), secret text,
  revision uuid not null default gen_random_uuid(), enabled_since timestamptz,
  primary key(workspace_id,account),
  check((dataset is null)=(secret is null) and (dataset is null)=(enabled_since is null))
);
create table private.crm_conversions (
  id uuid primary key default gen_random_uuid(), workspace_id uuid not null, account text not null,
  lead_id uuid not null, ref text not null, form text not null,
  event text not null, happened timestamptz not null default clock_timestamp(),
  attempts integer not null default 0, ready timestamptz not null default clock_timestamp(),
  lease uuid, state text not null default 'pending' check(state in ('pending','sent','failed')),
  unique(workspace_id,lead_id,event),
  foreign key(workspace_id,account) references private.crm_meta_pages on delete cascade,
  foreign key(workspace_id,lead_id) references public.crm_leads on delete cascade
);
create index crm_conversion_pending on private.crm_conversions(ready) where state='pending';
alter table private.crm_meta_pages enable row level security;
alter table private.crm_conversions enable row level security;
revoke all on private.crm_meta_pages,private.crm_conversions from public,anon,authenticated,service_role;

create function private.crm_meta_status(wid uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if private.crm_context(wid)->>'administrator' is distinct from 'true' then raise insufficient_privilege; end if;
  return jsonb_build_object('demo',exists(select from private.workspace_demos where workspace_id=wid),
    'pages',coalesce((select jsonb_agg(jsonb_build_object(
      'account',p.account,'forms',p.forms,'dataset',p.dataset,'revision',p.revision,
      'sent',q.sent,'pending',q.pending,'failed',q.failed) order by p.account)
    from private.crm_meta_pages p cross join lateral (
      select count(*) filter(where state='sent') sent,
        count(*) filter(where state='pending' and happened>now()-interval '7 days') pending,
        count(*) filter(where state='failed' or (state='pending' and happened<=now()-interval '7 days')) failed
      from private.crm_conversions c where c.workspace_id=wid and c.account=p.account
    ) q where p.workspace_id=wid),'[]'));
end $$;
create function public.crm_meta_status(wid uuid) returns jsonb language sql security invoker set search_path='' as $$
  select private.crm_meta_status(wid)
$$;

-- Only the server can register a Page after authenticating its token against Graph.
create function public.crm_meta_manage(wid uuid,actor uuid,cmd jsonb) returns boolean
language plpgsql security definer set search_path='' as $$
declare
  acct text:=cmd->>'account'; dest text:=cmd->>'dataset'; previous private.crm_meta_pages;
  allowed text[]; operation text:=cmd->>'kind';
begin
  perform pg_advisory_xact_lock(hashtextextended(wid::text,42));
  perform pg_advisory_xact_lock_shared(hashtextextended(wid::text,310));
  if private.crm_for_member(wid,actor)->>'administrator' is distinct from 'true' then raise insufficient_privilege; end if;
  select * into previous from private.crm_meta_pages where account=acct for update;
  if (previous.workspace_id is not null and previous.workspace_id<>wid)
    or previous.revision::text is distinct from cmd->>'revision' then return false; end if;
  if operation='remove' and previous.account is not null then
    delete from private.crm_meta_pages where workspace_id=wid and account=acct;
    update private.crm_channels set mode='off',changed_by=actor,changed_at=now()
      where workspace_id=wid and channel='fb_form' and account=acct;
  elsif operation='save' then
    if exists(select from private.workspace_demos where workspace_id=wid) then raise insufficient_privilege; end if;
    allowed:=array(select jsonb_array_elements_text(cmd->'forms'));
    if exists(select from unnest(allowed) f where f is null or f !~ '^[1-9][0-9]{0,29}$') then raise check_violation; end if;
    insert into private.crm_meta_pages as p(workspace_id,account,forms,page,dataset,secret,enabled_since)
    values(wid,acct,allowed,coalesce(cmd->>'page',previous.page),dest,
      case when dest is not null then coalesce(cmd->>'secret',case when dest=previous.dataset then previous.secret end) end,
      case when dest=previous.dataset then previous.enabled_since when dest is not null then clock_timestamp() end)
    on conflict(workspace_id,account) do update set forms=excluded.forms,page=excluded.page,
      dataset=excluded.dataset,secret=excluded.secret,enabled_since=excluded.enabled_since,revision=excluded.revision;
    -- A different destination cannot inherit consent to receive existing events.
    delete from private.crm_conversions where workspace_id=wid and account=acct
      and (dest is distinct from previous.dataset or not form=any(allowed));
    if previous.account is null then
      insert into private.crm_channels(workspace_id,channel,account,mode,changed_by) values(wid,'fb_form',acct,'off',actor)
        on conflict(workspace_id,channel,account) do update set mode='off',changed_by=actor,changed_at=now();
    end if;
  else raise check_violation;
  end if;
  insert into private.crm_history(workspace_id,actor,kind,subject,after_value)
    values(wid,actor,'workflow','Facebook Lead Ads',to_jsonb('Page '||acct||case when operation='remove' then ' disconnected'
      when dest is null then ' saved without conversion sharing' else ' saved with conversion sharing' end));
  return true;
exception when unique_violation then return false;
end $$;

create function public.crm_meta_bindings(accounts text[]) returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('wid',p.workspace_id,'account',p.account,'page',p.page,'forms',p.forms)),'[]')
    from private.crm_meta_pages p where p.account=any(accounts)
$$;

-- A successfully fetched Facebook submission is the only source of lead_id.
-- Website, CSV, seeded data and historical imports never establish this link.
create function private.crm_meta_submission() returns trigger language plpgsql set search_path='' as $$
begin
  insert into private.crm_conversions(workspace_id,account,lead_id,ref,form,event)
  select new.workspace_id,new.account,r.lead_id,new.ref,old.input->>'form','Lead'
  from private.crm_meta_pages p
  join private.crm_receipts r on r.workspace_id=p.workspace_id and r.source='facebook' and r.account=p.account
    and r.record_type='lead' and r.ref=new.ref
  join private.crm_journeys j on j.workspace_id=p.workspace_id and j.lead_id=r.lead_id
  join private.crm_people u on u.workspace_id=p.workspace_id and u.id=j.person_id
  where p.workspace_id=new.workspace_id and p.account=new.account and new.arrived>=p.enabled_since
    and old.input->>'form'=any(p.forms) and not j.historical and not u.opt_out
  on conflict do nothing;
  return new;
end $$;
create trigger crm_meta_captured after update of state on private.crm_submissions
  for each row when (new.channel='fb_form' and new.state='inserted' and old.state='review' and new.ref ~ '^[0-9]{1,30}$')
  execute function private.crm_meta_submission();

create function private.crm_meta_milestone() returns trigger language plpgsql set search_path='' as $$
begin
  insert into private.crm_conversions(workspace_id,account,lead_id,ref,form,event,happened)
  select c.workspace_id,c.account,c.lead_id,c.ref,c.form,
    case new.kind when 'qualified' then 'QualifiedLead' when 'won' then 'ConvertedLead'
      when 'lost' then 'Lost' else 'AcceptedHandoff' end,new.occurred_at
  from private.crm_conversions c
  join private.crm_journeys j using(workspace_id,lead_id)
  join private.crm_people u on u.workspace_id=c.workspace_id and u.id=j.person_id
  where c.workspace_id=new.workspace_id and c.lead_id=new.lead_id and c.event='Lead' and not j.historical and not u.opt_out
  on conflict do nothing;
  return new;
end $$;
create trigger crm_meta_milestone after insert on private.crm_activity
  for each row when (new.kind in ('qualified','won','lost','accept','handoff')) execute function private.crm_meta_milestone();

create function public.claim_crm_conversion() returns jsonb language plpgsql security definer set search_path='' as $$
declare candidate record; ticket uuid:=gen_random_uuid();
begin
  select c.*,p.dataset,p.secret into candidate from private.crm_conversions c
    join private.crm_meta_pages p using(workspace_id,account)
    join private.crm_channels ch using(workspace_id,account)
    join private.crm_journeys j using(workspace_id,lead_id)
    join private.crm_people u on u.workspace_id=c.workspace_id and u.id=j.person_id
    where c.state='pending' and c.ready<=clock_timestamp() and c.happened>clock_timestamp()-interval '7 days'
      and c.happened<=clock_timestamp() and p.dataset is not null and c.form=any(p.forms)
      and ch.channel='fb_form' and ch.mode<>'off' and not j.historical and not u.opt_out
      and not exists(select from private.workspace_demos d where d.workspace_id=c.workspace_id)
    order by c.ready,c.id limit 1 for update of c skip locked;
  if not found then return null; end if;
  update private.crm_conversions set attempts=attempts+1,lease=ticket,ready=clock_timestamp()+interval '2 minutes'
    where id=candidate.id;
  return jsonb_build_object('id',candidate.id,'lease',ticket,'wid',candidate.workspace_id,'account',candidate.account,
    'dataset',candidate.dataset,'secret',candidate.secret,'ref',candidate.ref,'event',candidate.event,
    'time',floor(extract(epoch from candidate.happened)));
end $$;
create function public.complete_crm_conversion(job uuid,lease uuid,result text) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  if result not in ('retry','sent','failed') or result is null then raise check_violation; end if;
  update private.crm_conversions c set lease=null,
    state=case when result='retry' and c.attempts<5 then 'pending' when result='retry' then 'failed' else result end,
    ready=clock_timestamp()+make_interval(mins=>least(c.attempts,5)*5)
    where c.id=job and c.lease=$2 and c.state='pending';
  return found;
end $$;

revoke all on function private.crm_meta_status(uuid), public.crm_meta_status(uuid),
  public.crm_meta_manage(uuid,uuid,jsonb),public.crm_meta_bindings(text[]),
  private.crm_meta_submission(),private.crm_meta_milestone(),public.claim_crm_conversion(),
  public.complete_crm_conversion(uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function private.crm_meta_status(uuid),public.crm_meta_status(uuid) to authenticated;
grant execute on function public.crm_meta_manage(uuid,uuid,jsonb),public.crm_meta_bindings(text[]),
  public.claim_crm_conversion(),public.complete_crm_conversion(uuid,uuid,text) to service_role;
