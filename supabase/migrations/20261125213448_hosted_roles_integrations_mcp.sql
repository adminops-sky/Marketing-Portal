-- Store user-facing roles independently of the permission groups reused by older policies.
alter table public.workspace_members drop constraint workspace_members_role_check;
alter table public.workspace_members add constraint workspace_members_role_check
  check (role in ('owner','admin','md','head','manager','lead','member','analyst','viewer'));
alter table private.workspace_invites drop constraint workspace_invites_member_role_check;
alter table private.workspace_invites add constraint workspace_invites_member_role_check
  check (member_role in ('admin','md','head','manager','lead','member','analyst','viewer'));

create function private.oauth_client()
returns text language sql stable set search_path='' as $$
  select nullif((select auth.jwt())->>'client_id','')
$$;
revoke all on function private.oauth_client() from public;
grant execute on function private.oauth_client() to authenticated;

create or replace function private.workspace_role(wid uuid)
returns text language sql stable security definer set search_path='' as $$
  select case role when 'head' then 'manager' when 'md' then 'viewer' else role end
  from public.workspace_members
  where workspace_id=wid and user_id=(select auth.uid()) and private.oauth_client() is null
$$;

create or replace function private.in_org(oid uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select private.oauth_client() is null and exists(
    select 1 from public.organization_members where organization_id=oid and user_id=(select auth.uid())
  )
$$;

-- OAuth sessions are dedicated to the bounded MCP read functions.
alter function public.create_workspace(text) rename to create_workspace_for_user;
alter function public.redeem_workspace_invite(text) rename to redeem_workspace_invite_for_user;
revoke execute on function public.create_workspace_for_user(text),public.redeem_workspace_invite_for_user(text) from authenticated,anon,public;

create function public.create_workspace(workspace_name text)
returns uuid language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null or private.oauth_client() is not null then raise insufficient_privilege; end if;
  return public.create_workspace_for_user(workspace_name);
end $$;

create function public.redeem_workspace_invite(invite_code text)
returns uuid language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null or private.oauth_client() is not null then raise insufficient_privilege; end if;
  return public.redeem_workspace_invite_for_user(invite_code);
end $$;

-- A shared database budget works across processes and cannot be reset by switching hosts.
create table private.api_rate_buckets (
  actor uuid not null,
  workspace_id uuid not null,
  operation text not null,
  window_start timestamptz not null,
  requests integer not null,
  primary key(actor,workspace_id,operation,window_start)
);
create index api_rate_buckets_expiry on private.api_rate_buckets(window_start);

create function private.consume_budget(actor_id uuid,wid uuid,operation_name text)
returns boolean language plpgsql security definer set search_path='' as $$
declare max_requests integer; bucket timestamptz; incremented integer;
begin
  max_requests:=case operation_name
    when 'mutation' then 60 when 'credential' then 8 when 'upload' then 8
    when 'download' then 60 when 'export' then 10 when 'queue' then 12 when 'mcp' then 60
  end;
  if max_requests is null or actor_id is null then return false; end if;
  bucket:=date_trunc('minute',statement_timestamp());
  insert into private.api_rate_buckets as b (actor,workspace_id,operation,window_start,requests)
    values(actor_id,wid,operation_name,bucket,1)
    on conflict(actor,workspace_id,operation,window_start)
      do update set requests=b.requests+1 where b.requests<max_requests
    returning requests into incremented;
  return incremented is not null;
end $$;
revoke all on function private.consume_budget(uuid,uuid,text) from public,anon,authenticated;

create function public.take_workspace_budget(wid uuid, operation_name text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if private.workspace_role(wid) is null or operation_name not in ('mutation','upload','download','export') then
    raise insufficient_privilege;
  end if;
  return private.consume_budget(auth.uid(),wid,operation_name);
end $$;

create function private.limit_enqueue()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is not null and not private.consume_budget(auth.uid(),new.workspace_id,'queue') then
    raise sqlstate 'PT429' using message='Collection request limit reached';
  end if;
  return new;
end $$;
revoke execute on function private.limit_enqueue() from public;
create trigger sync_runs_budget before insert on public.sync_runs for each row execute function private.limit_enqueue();

create table private.workspace_provider_credentials (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  provider text not null check(provider in ('scrapecreators','meta')),
  app_id text,
  secret_id uuid not null,
  updated_at timestamptz not null default now(),
  primary key(workspace_id,provider),
  check((provider='meta' and app_id ~ '^[0-9]{5,32}$') or (provider='scrapecreators' and app_id is null))
);

create function public.integration_settings(wid uuid)
returns table(provider text,app_id text,updated_at timestamptz)
language sql stable security definer set search_path='' as $$
  select c.provider,c.app_id,c.updated_at from private.workspace_provider_credentials c
  where c.workspace_id=wid and private.workspace_role(wid) in ('owner','admin')
$$;

create function public.save_workspace_credential(wid uuid, provider_name text, app_identifier text, secret_value text)
returns void language plpgsql security definer set search_path='' as $$
declare existing uuid;
begin
  if coalesce(private.workspace_role(wid),'viewer') not in ('owner','admin') then raise insufficient_privilege; end if;
  if provider_name not in ('scrapecreators','meta') or secret_value is null or length(trim(secret_value)) not between 8 and 2048 or
    (provider_name='meta' and (app_identifier is null or app_identifier !~ '^[0-9]{5,32}$'))
  then raise check_violation using message='Invalid provider credential'; end if;
  if not private.consume_budget(auth.uid(),wid,'credential') then raise sqlstate 'PT429' using message='Credential request limit reached'; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text||provider_name,43));
  select c.secret_id into existing from private.workspace_provider_credentials c
  where c.workspace_id=wid and c.provider=provider_name;
  if existing is null then
    existing:=vault.create_secret(trim(secret_value),null,'Jupiter workspace provider credential',null);
  else
    perform vault.update_secret(existing,trim(secret_value),null,null,null);
  end if;
  insert into private.workspace_provider_credentials(workspace_id,provider,app_id,secret_id)
    values(wid,provider_name,case when provider_name='meta' then app_identifier end,existing)
    on conflict(workspace_id,provider) do update set app_id=excluded.app_id,updated_at=now();
end $$;

create function public.remove_workspace_credential(wid uuid,provider_name text)
returns void language plpgsql security definer set search_path='' as $$
declare existing uuid;
begin
  if coalesce(private.workspace_role(wid),'viewer') not in ('owner','admin') then raise insufficient_privilege; end if;
  if not private.consume_budget(auth.uid(),wid,'credential') then raise sqlstate 'PT429' using message='Credential request limit reached'; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text||provider_name,43));
  delete from private.workspace_provider_credentials c where c.workspace_id=wid and c.provider=provider_name
    returning c.secret_id into existing;
  if existing is not null then delete from vault.secrets where id=existing; end if;
  if provider_name='scrapecreators' then delete from private.collection_leases where workspace_id=wid; end if;
end $$;

create function public.worker_scrapecreators_key(wid uuid)
returns text language sql stable security definer set search_path='' as $$
  select v.decrypted_secret from private.workspace_provider_credentials c
    join vault.decrypted_secrets v on v.id=c.secret_id
  where c.workspace_id=wid and c.provider='scrapecreators'
$$;
revoke execute on function public.worker_scrapecreators_key(uuid) from public,anon,authenticated;
grant execute on function public.worker_scrapecreators_key(uuid) to service_role;

create table public.workspace_assets (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  created_by uuid not null references auth.users(id),
  object_name text not null check(length(object_name) between 1 and 180),
  file_format text not null check(file_format in ('jpg','png','webp','pdf')),
  byte_size integer not null check(byte_size between 1 and 3145728),
  state text not null default 'pending' check(state in ('pending','ready','failed')),
  created_at timestamptz not null default now()
);
create index workspace_assets_recent on public.workspace_assets(workspace_id,created_at desc,id) where state='ready';
alter table public.workspace_assets enable row level security;
revoke all on public.workspace_assets from public,anon,authenticated;
grant select on public.workspace_assets to authenticated;
create policy read_ready_asset on public.workspace_assets for select to authenticated
  using(private.workspace_role(workspace_id) is not null and state='ready');

create function public.reserve_workspace_asset(wid uuid,asset_name text,asset_format text,asset_bytes integer)
returns uuid language plpgsql security definer set search_path='' as $$
declare reserved uuid;
begin
  if coalesce(private.workspace_role(wid),'viewer') not in ('owner','admin','manager','lead') then raise insufficient_privilege; end if;
  insert into public.workspace_assets(workspace_id,created_by,object_name,file_format,byte_size)
    values(wid,auth.uid(),asset_name,asset_format,asset_bytes) returning id into reserved;
  return reserved;
end $$;

create function public.finish_workspace_asset(wid uuid,asset uuid,uploaded boolean)
returns void language plpgsql security definer set search_path='' as $$
begin
  if coalesce(private.workspace_role(wid),'viewer') not in ('owner','admin','manager','lead') then raise insufficient_privilege; end if;
  update public.workspace_assets set state=case when uploaded then 'ready' else 'failed' end
    where workspace_id=wid and id=asset and state='pending' and created_by=auth.uid();
  if not found then raise no_data_found; end if;
end $$;

create table private.agent_workspace_grants (
  user_id uuid not null references auth.users(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  oauth_client_id text not null check(length(oauth_client_id) between 1 and 220),
  resource_uri text not null check(length(resource_uri) between 10 and 300),
  expires_at timestamptz not null,
  primary key(user_id,workspace_id,oauth_client_id,resource_uri)
);

create function public.grant_agent_workspace(wid uuid,client_identifier text,resource text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if private.workspace_role(wid) is null then raise insufficient_privilege; end if;
  if resource !~ '^https?://[^/?#]+/api/mcp$' then raise check_violation; end if;
  if not private.consume_budget(auth.uid(),wid,'credential') then raise sqlstate 'PT429' using message='Connector authorization limit reached'; end if;
  insert into private.agent_workspace_grants values(auth.uid(),wid,client_identifier,resource,now()+interval '90 days')
    on conflict(user_id,workspace_id,oauth_client_id,resource_uri) do update set expires_at=excluded.expires_at;
end $$;

create function public.agent_workspace_grants(wid uuid)
returns table(oauth_client_id text,resource_uri text,expires_at timestamptz)
language sql stable security definer set search_path='' as $$
  select g.oauth_client_id,g.resource_uri,g.expires_at from private.agent_workspace_grants g
  where g.user_id=auth.uid() and g.workspace_id=wid and private.workspace_role(wid) is not null and g.expires_at>now()
  order by g.expires_at desc limit 20
$$;

create function public.revoke_agent_workspace(wid uuid,client_identifier text,resource text)
returns void language sql security definer set search_path='' as $$
  delete from private.agent_workspace_grants g where g.user_id=auth.uid() and g.workspace_id=wid
    and g.oauth_client_id=client_identifier and g.resource_uri=resource and private.oauth_client() is null
$$;

create function public.read_agent_workspace(resource text,wid uuid,section text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb; actor uuid := auth.uid(); client text := private.oauth_client();
begin
  if actor is null or client is null then raise insufficient_privilege; end if;
  if not private.consume_budget(actor,'00000000-0000-0000-0000-000000000000','mcp') then
    raise sqlstate 'PT429' using message='Connector request limit reached';
  end if;
  if section='workspaces' then
    select coalesce(jsonb_agg(to_jsonb(rows)),'[]'::jsonb) into result from (
      select w.id,w.name from public.workspaces w
      join private.agent_workspace_grants g on g.workspace_id=w.id
      join public.workspace_members m on m.workspace_id=w.id and m.user_id=actor
      where g.user_id=actor and g.oauth_client_id=client and g.resource_uri=resource and g.expires_at>now()
      order by w.name limit 30
    ) rows;
    return result;
  end if;
  if not exists (
    select 1 from private.agent_workspace_grants g join public.workspace_members m
      on m.workspace_id=g.workspace_id and m.user_id=g.user_id
    where g.workspace_id=wid and g.user_id=actor and g.oauth_client_id=client
      and g.resource_uri=resource and g.expires_at>now()
  ) then raise insufficient_privilege; end if;
  if section='overview' then
    return jsonb_build_object(
      'projects',(select count(*) from public.projects where workspace_id=wid),
      'open_tasks',(select count(*) from public.tasks where workspace_id=wid and status not in ('done','cancelled')),
      'collected_signals',(select count(*) from public.signals where workspace_id=wid),
      'unreviewed_signals',(select count(*) from public.signals where workspace_id=wid and review_status='pending')
    );
  elsif section='projects' then
    select coalesce(jsonb_agg(to_jsonb(rows)),'[]'::jsonb) into result from (
      select id,name,brand from public.projects where workspace_id=wid order by name,id limit 30
    ) rows;
    return result;
  end if;
  raise check_violation using message='Unsupported connector section';
end $$;

revoke execute on function public.create_workspace(text),public.redeem_workspace_invite(text),
public.integration_settings(uuid),public.save_workspace_credential(uuid,text,text,text),public.remove_workspace_credential(uuid,text),
public.take_workspace_budget(uuid,text),public.reserve_workspace_asset(uuid,text,text,integer),
public.finish_workspace_asset(uuid,uuid,boolean),public.grant_agent_workspace(uuid,text,text),
public.agent_workspace_grants(uuid), public.revoke_agent_workspace(uuid,text,text),public.read_agent_workspace(text,uuid,text)
from public,anon;
grant execute on function public.create_workspace(text),public.redeem_workspace_invite(text),
public.integration_settings(uuid),public.save_workspace_credential(uuid,text,text,text),public.remove_workspace_credential(uuid,text),
public.take_workspace_budget(uuid,text),public.reserve_workspace_asset(uuid,text,text,integer),
public.finish_workspace_asset(uuid,uuid,boolean),public.grant_agent_workspace(uuid,text,text),
public.agent_workspace_grants(uuid),public.revoke_agent_workspace(uuid,text,text),public.read_agent_workspace(text,uuid,text)
to authenticated;

create schema if not exists extensions;
create extension if not exists pg_trgm with schema extensions;
create index organization_members_user on public.organization_members(user_id,organization_id);
create index workspaces_organization on public.workspaces(organization_id);
create index projects_workspace_name on public.projects(workspace_id,name);
create index sources_workspace_name on public.sources(workspace_id,name);
create index signals_workspace_sentiment_recent on public.signals(workspace_id,sentiment,observed_at desc,id);
create index signals_workspace_source_recent on public.signals(workspace_id,source_id,observed_at desc,id);
create index signals_text_trgm on public.signals using gin(search_text extensions.gin_trgm_ops);
create index sync_runs_queued on public.sync_runs(workspace_id,created_at,id) where state='queued';
create index sync_runs_spend_window on public.sync_runs(workspace_id,started_at) where started_at is not null;
