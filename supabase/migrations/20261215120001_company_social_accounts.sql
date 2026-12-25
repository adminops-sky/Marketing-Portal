-- Owned social analytics. No relationship to listening sources, signals or classifiers.
-- One workspace per real provider identity. Demo observations never get credentials or jobs.
create table private.social_accounts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces on delete cascade,
  provider text not null check (provider in ('facebook','instagram','tiktok','meta_ads')),
  external_id text not null check (length(external_id) between 1 and 256),
  display_name text not null check (length(display_name) between 1 and 240),
  demo boolean not null default false,
  status text not null default 'ready' check (status in
    ('ready','current','partial','access','rate','unavailable','refreshing','paused','disconnected')),
  last_success_at timestamptz,
  capabilities text[] not null default '{}',
  sponsor uuid,
  secret_id uuid unique,
  due_at timestamptz default now(),
  claim uuid,
  failures int not null default 0,
  check ((demo and secret_id is null and sponsor is null) or
         (not demo and secret_id is not null and sponsor is not null))
);
create unique index social_identity on private.social_accounts(provider,external_id) where not demo;
create index social_by_workspace on private.social_accounts(workspace_id,provider);
create index social_due on private.social_accounts(due_at) where not demo and due_at is not null;

create table private.social_snapshots (
  account_id uuid not null references private.social_accounts on delete cascade,
  day date not null,
  observed_at timestamptz not null,
  metrics jsonb not null check (jsonb_typeof(metrics)='object'),
  content jsonb not null default '[]' check (jsonb_typeof(content)='array' and jsonb_array_length(content)<=100),
  primary key(account_id,day)
);
create table private.tiktok_offers (
  workspace_id uuid not null references public.workspaces on delete cascade,
  actor_id uuid not null references auth.users on delete cascade,
  id uuid not null unique default gen_random_uuid(),
  external_id text not null,
  display_name text not null,
  secret_id uuid not null unique,
  expires_at timestamptz not null default now()+interval '10 minutes',
  primary key(workspace_id,actor_id)
);
alter table private.social_accounts enable row level security;
alter table private.social_snapshots enable row level security;
alter table private.tiktok_offers enable row level security;
revoke all on private.social_accounts,private.social_snapshots,private.tiktok_offers from public,anon,authenticated,service_role;

create function private.delete_social_secret() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_op='DELETE' or new.secret_id is distinct from old.secret_id then
    delete from vault.secrets where id=old.secret_id;
  end if;
  return null;
end $$;
create trigger cleanup_social after delete or update of secret_id on private.social_accounts
  for each row execute function private.delete_social_secret();
create trigger cleanup_tiktok after delete or update of secret_id on private.tiktok_offers
  for each row execute function private.delete_social_secret();

create function private.social_operator(wid uuid,actor uuid) returns boolean
language sql stable set search_path='' as $$
  select coalesce(private.oauth_client() is null and private.account_is_approved(actor)
    and private.workspace_feature_for(wid,actor,'portfolio')
    and private.member_section_level(wid,actor,'portfolio')='full'
    and (private.is_platform_admin_actor(actor) or exists (
      select from public.workspace_members m where m.workspace_id=wid and m.user_id=actor and m.role in ('owner','admin')
    )),false)
$$;
revoke all on function private.social_operator(uuid,uuid),private.delete_social_secret() from public,anon,authenticated,service_role;

create function public.social_accounts(wid uuid)
returns table(id uuid,provider text,display_name text,status text,last_success_at timestamptz,capabilities text[],demo boolean)
language sql stable security definer set search_path='' as $$
  select a.id,a.provider,a.display_name,a.status,a.last_success_at,a.capabilities,a.demo
  from private.social_accounts a where a.workspace_id=wid and private.current_account_is_approved()
    and private.oauth_client() is null and private.can_use_workspace_feature(wid,'portfolio')
  union all
  select t.id,'tiktok',t.display_name,'confirm',null,'{}'::text[],false
  from private.tiktok_offers t where t.workspace_id=wid and t.actor_id=auth.uid()
    and t.expires_at>now() and private.social_operator(wid,auth.uid())
  order by provider,display_name,id
$$;
create function public.social_history(wid uuid,account uuid,first_day date,last_day date)
returns table(day date,observed_at timestamptz,metrics jsonb,content jsonb)
language sql stable security definer set search_path='' as $$
  with history as (
    select s.day,s.observed_at,s.metrics,s.content,row_number() over(order by s.day desc) as position
    from private.social_snapshots s join private.social_accounts a on a.id=s.account_id
    where a.workspace_id=wid and a.id=account and s.day between first_day and last_day
      and last_day-first_day between 0 and 179 and private.current_account_is_approved()
      and private.oauth_client() is null and private.can_use_workspace_feature(wid,'portfolio')
  )
  select h.day,h.observed_at,h.metrics,case when h.position=1 then h.content else '[]'::jsonb end
  from history h order by h.day desc
$$;

-- Check discovery status without reading a provider credential on normal page renders.
create function public.social_meta_status(wid uuid)
returns table(expires_at timestamptz)
language sql stable security definer set search_path='' as $$
  select c.user_token_expires_at from private.workspace_meta_credentials c
    where c.workspace_id=wid and not c.page_only and private.social_operator(wid,auth.uid())
$$;
create function public.offer_tiktok_account(wid uuid,actor_id uuid,external_key text,label text,credential jsonb)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform private.lock_meta_operator(wid,actor_id);
  if not private.social_operator(wid,actor_id) then raise insufficient_privilege; end if;
  if credential->>'open_id' is distinct from external_key or credential->>'access_token' is null
    or credential->>'refresh_token' is null then raise check_violation; end if;
  insert into private.tiktok_offers(workspace_id,actor_id,external_id,display_name,secret_id)
    values(wid,$2,external_key,label,vault.create_secret(credential::text,null,'TikTok pending grant',null))
    on conflict on constraint tiktok_offers_pkey do update set external_id=excluded.external_id,display_name=excluded.display_name,
      id=excluded.id,secret_id=excluded.secret_id,expires_at=excluded.expires_at;
end $$;

-- Serialize competing selections including the older direct Page-token path.
create function private.guard_legacy_social() returns trigger
language plpgsql set search_path='' as $$
begin
  if new.origin='graph' then
    perform pg_advisory_xact_lock(hashtextextended('facebook:'||new.page_id,746));
    if new.instagram_id is not null then perform pg_advisory_xact_lock(hashtextextended('instagram:'||new.instagram_id,746)); end if;
    if exists(select from private.social_accounts a where not a.demo and a.workspace_id<>new.workspace_id
        and ((a.provider='facebook' and a.external_id=new.page_id) or (a.provider='instagram' and a.external_id=new.instagram_id)))
      or exists(select from public.meta_portfolios p where p.origin='graph' and p.workspace_id<>new.workspace_id
        and (p.page_id=new.page_id or p.instagram_id=new.instagram_id)) then raise insufficient_privilege; end if;
  end if;
  return new;
end $$;
revoke all on function private.guard_legacy_social() from public,anon,authenticated,service_role;
create trigger guard_legacy_social before insert or update of page_id,instagram_id,origin on public.meta_portfolios
  for each row execute function private.guard_legacy_social();

-- Only server code can attest that an external ID came from current provider discovery.
create function public.social_connect(wid uuid,actor_id uuid,network text,external_key text,label text,revision_id uuid,page_token text)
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
      'expires_at',c.user_token_expires_at) into grant_data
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

create function public.social_control(wid uuid,account uuid,command text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if not private.social_operator(wid,auth.uid()) then raise insufficient_privilege; end if;
  if command='cancel' then
    update private.social_accounts a set due_at=null,claim=null,status='paused'
      where a.id=account and a.workspace_id=wid and not a.demo and a.status<>'access';
  elsif command='refresh' then
    if not public.take_meta_page_budget(wid) then raise sqlstate 'PT429'; end if;
    update private.social_accounts a set due_at=now(),status='ready',failures=0,sponsor=auth.uid()
      where a.id=account and a.workspace_id=wid and not a.demo and a.claim is null and a.status<>'access'
        and (a.status<>'rate' or a.due_at<=now());
  else raise check_violation;
  end if;
  return found;
end $$;

create function public.social_disconnect(wid uuid,account uuid,actor_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
  perform pg_advisory_xact_lock(hashtextextended(wid::text,744));
  perform private.lock_meta_operator(wid,actor_id);
  if not private.social_operator(wid,actor_id) then raise insufficient_privilege; end if;
  select case when a.provider='tiktok' then v.decrypted_secret::jsonb else '{}'::jsonb end into result
    from private.social_accounts a join vault.decrypted_secrets v on v.id=a.secret_id
    where a.id=account and a.workspace_id=wid and not a.demo for update of a;
  if result is null then raise insufficient_privilege; end if;
  delete from private.social_accounts a where a.id=account and a.workspace_id=wid;
  return result;
end $$;

-- A mapping is also a durable recurring job. Expired leases can be reclaimed.
create function public.claim_social_jobs()
returns table(account uuid,lease uuid,provider text,external_id text,credential jsonb)
language plpgsql security definer set search_path='' as $$
begin
  delete from private.tiktok_offers t where t.expires_at<=now();
  return query with due as (
    select a.id, private.social_operator(a.workspace_id,a.sponsor) as allowed from private.social_accounts a
    where not a.demo and a.due_at<=now() order by a.due_at,a.id limit 4 for update skip locked
  ), claimed as (
    update private.social_accounts a set
      claim=case when due.allowed then gen_random_uuid() end,
      due_at=case when due.allowed then now()+interval '2 minutes' end,
      status=case when due.allowed then 'refreshing' else 'access' end
    from due where a.id=due.id returning a.*
  )
  select c.id,c.claim,c.provider,c.external_id,v.decrypted_secret::jsonb
  from claimed c join vault.decrypted_secrets v on v.id=c.secret_id where c.claim is not null;
end $$;

create function public.rotate_social_token(account uuid,lease uuid,credential jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
declare secret uuid;
begin
  select a.secret_id into secret from private.social_accounts a
    where a.id=account and a.claim=lease and a.due_at>now() and a.provider='tiktok'
      and a.external_id=credential->>'open_id' and private.social_operator(a.workspace_id,a.sponsor)
      and credential->>'refresh_token' is not null and credential->>'access_token' is not null for update;
  if not found then return false; end if;
  perform vault.update_secret(secret,credential::text,null,null,null);
  return true;
end $$;

create function public.finish_social_job(account uuid,lease uuid,outcome text,counts jsonb,posts jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  saved private.social_accounts;
  captured timestamptz:=statement_timestamp();
begin
  select * into saved from private.social_accounts a where a.id=account and a.claim=lease and a.due_at>now() for update;
  if not found then return false; end if;
  if not private.social_operator(saved.workspace_id,saved.sponsor) then outcome:='access'; end if;
  if outcome in ('current','partial') then
    insert into private.social_snapshots(account_id,day,observed_at,metrics,content)
      values (account,(captured at time zone 'Africa/Cairo')::date,captured,counts,posts)
      on conflict(account_id,day) do update set observed_at=excluded.observed_at,metrics=excluded.metrics,content=excluded.content;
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

-- Restrict legacy reads to the currently selected Page, including after disconnect.
create policy current_social_page on public.meta_daily_metrics as restrictive for select to authenticated
  using (exists(select from public.meta_portfolios p where p.workspace_id=meta_daily_metrics.workspace_id
    and p.page_id=meta_daily_metrics.page_id and p.origin=meta_daily_metrics.origin
    and p.instagram_id is not distinct from meta_daily_metrics.instagram_id));
create or replace function public.disconnect_meta_portfolio(wid uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
  if not private.social_operator(wid,auth.uid()) then raise insufficient_privilege; end if;
  if not public.take_meta_oauth_budget(wid) then raise sqlstate 'PT429'; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,744));
  delete from private.workspace_meta_credentials c where c.workspace_id=wid;
  delete from public.meta_portfolios p where p.workspace_id=wid and p.origin='graph';
  delete from private.social_accounts a where a.workspace_id=wid and a.provider<>'tiktok' and not a.demo;
end $$;

revoke all on function public.social_accounts(uuid), public.social_history(uuid,uuid,date,date),
  public.social_control(uuid,uuid,text),public.social_meta_status(uuid) from public,anon,authenticated,service_role;
grant execute on function public.social_accounts(uuid), public.social_history(uuid,uuid,date,date),
  public.social_control(uuid,uuid,text),public.social_meta_status(uuid) to authenticated;
revoke all on function public.social_connect(uuid,uuid,text,text,text,uuid,text),public.social_disconnect(uuid,uuid,uuid),
  public.offer_tiktok_account(uuid,uuid,text,text,jsonb),public.claim_social_jobs(),
  public.rotate_social_token(uuid,uuid,jsonb),public.finish_social_job(uuid,uuid,text,jsonb,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function public.social_connect(uuid,uuid,text,text,text,uuid,text),public.social_disconnect(uuid,uuid,uuid),
  public.offer_tiktok_account(uuid,uuid,text,text,jsonb),public.claim_social_jobs(),
  public.rotate_social_token(uuid,uuid,jsonb),public.finish_social_job(uuid,uuid,text,jsonb,jsonb) to service_role;

notify pgrst,'reload schema';
