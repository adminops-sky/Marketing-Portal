set local lock_timeout = '5s';
alter table public.sources
  drop constraint sources_provider_check,
  add constraint sources_provider_check check (provider in ('scrapecreators','creatorcrawl','fixture'));
grant insert (provider) on public.sources to authenticated;
alter policy source_create on public.sources with check (
  private.can_open_listening(workspace_id)
  and private.workspace_role(workspace_id) in ('owner','admin','manager','analyst')
  and provider in ('scrapecreators','creatorcrawl')
);

alter table private.workspace_provider_credentials
  drop constraint workspace_provider_credentials_provider_check,
  drop constraint workspace_provider_credentials_check,
  add constraint workspace_provider_credentials_provider_check check (provider in ('scrapecreators','creatorcrawl','meta')),
  add constraint workspace_provider_credentials_app_id_check check (
    (provider='meta' and app_id is not null and app_id ~ '^[0-9]{5,32}$')
    or (provider in ('scrapecreators','creatorcrawl') and app_id is null)
  );

alter table private.collection_leases
  add column provider text not null default 'scrapecreators' check (provider in ('scrapecreators','creatorcrawl')),
  add column retry_after_at timestamptz,
  drop constraint collection_leases_pkey,
  add primary key (workspace_id,provider);

create or replace function public.save_workspace_credential(wid uuid, provider_name text, app_identifier text, secret_value text)
returns void language plpgsql security definer set search_path='' as $$
declare existing uuid;
begin
  if coalesce(private.workspace_role(wid),'viewer') not in ('owner','admin') then raise insufficient_privilege; end if;
  if provider_name is null or provider_name not in ('scrapecreators','creatorcrawl','meta')
    or secret_value is null or length(trim(secret_value)) not between 8 and 2048
    or (provider_name='meta' and (app_identifier is null or app_identifier !~ '^[0-9]{5,32}$'))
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

create or replace function public.remove_workspace_credential(wid uuid,provider_name text)
returns void language plpgsql security definer set search_path='' as $$
declare existing uuid;
begin
  if coalesce(private.workspace_role(wid),'viewer') not in ('owner','admin') then raise insufficient_privilege; end if;
  if not private.consume_budget(auth.uid(),wid,'credential') then raise sqlstate 'PT429' using message='Credential request limit reached'; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text||provider_name,43));
  delete from private.workspace_provider_credentials c where c.workspace_id=wid and c.provider=provider_name
    returning c.secret_id into existing;
  delete from private.collection_leases l where l.workspace_id=wid and l.provider=provider_name;
  if existing is not null then delete from vault.secrets where id=existing; end if;
end $$;

create function public.worker_collection_provider_key(wid uuid,provider_name text)
returns text language sql stable security definer set search_path='' as $$
  select v.decrypted_secret from private.workspace_provider_credentials c
  join vault.decrypted_secrets v on v.id=c.secret_id
  where c.workspace_id=wid and c.provider=provider_name and c.provider in ('scrapecreators','creatorcrawl')
$$;

create or replace function public.worker_scrapecreators_key(wid uuid)
returns text language sql stable security definer set search_path='' as $$
  select public.worker_collection_provider_key(wid,'scrapecreators')
$$;

create function private.extend_collection_lease(wid uuid, provider_name text)
returns void language sql set search_path='' as $$
  insert into private.collection_leases(workspace_id,provider,expires_at)
  values(wid,provider_name,now()+interval '90 seconds')
  on conflict(workspace_id,provider) do update set expires_at=excluded.expires_at;
$$;

create or replace function public.renew_collection_lease(wid uuid)
returns void language sql security definer set search_path='' as $$
  select private.extend_collection_lease(wid,'scrapecreators')
$$;

create function public.renew_collection_provider_lease(wid uuid,provider_name text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if provider_name is null or provider_name not in ('scrapecreators','creatorcrawl') then raise check_violation; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text||provider_name,43));
  if exists (select 1 from private.workspace_provider_credentials c where c.workspace_id=wid and c.provider=provider_name) then
    perform private.extend_collection_lease(wid,provider_name);
  end if;
end $$;

create function private.has_collection_lease(wid uuid, provider_name text)
returns boolean language sql stable set search_path='' as $$
  select exists (
    select 1 from private.collection_leases l
    where l.workspace_id=wid and l.provider=provider_name and l.expires_at>now()
      and (l.retry_after_at is null or l.retry_after_at<=now())
  )
$$;

create or replace function public.collection_ready(wid uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select private.workspace_role(wid) is not null and private.has_collection_lease(wid,'scrapecreators')
$$;

create function public.collection_ready_for_provider(wid uuid,provider_name text)
returns boolean language sql stable security definer set search_path='' as $$
  select private.can_open_listening(wid) and private.has_collection_lease(wid,provider_name)
    and exists (select 1 from private.workspace_provider_credentials c where c.workspace_id=wid and c.provider=provider_name)
$$;

create or replace function public.review_source(wid uuid, sid uuid, decision text, rights text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if coalesce(private.workspace_role(wid),'viewer') not in ('owner','admin') then raise insufficient_privilege; end if;
  update public.sources set eligibility=decision,rights_note=nullif(trim(rights),'')
  where workspace_id=wid and id=sid and provider in ('scrapecreators','creatorcrawl');
  if not found then raise no_data_found; end if;
end $$;

create or replace function public.queue_source_page(wid uuid, sid uuid, use_checkpoint boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare src public.sources; rid uuid;
begin
  if coalesce(private.workspace_role(wid),'viewer') not in ('owner','admin') then raise insufficient_privilege; end if;
  select * into src from public.sources
  where workspace_id=wid and id=sid and provider in ('scrapecreators','creatorcrawl') and eligibility='approved' for update;
  if not found then raise check_violation; end if;
  if not private.has_collection_lease(wid,src.provider) then
    raise object_not_in_prerequisite_state using message='No active collector';
  end if;
  if use_checkpoint and not exists(select 1 from private.collection_checkpoints where source_id=sid) then raise check_violation; end if;
  select id into rid from public.sync_runs where source_id=sid and state in ('queued','running');
  if found then return rid; end if;
  insert into public.sync_runs(workspace_id,project_id,source_id,requested_by,resume_collection)
    values(wid,src.project_id,sid,auth.uid(),use_checkpoint) returning id into rid;
  return rid;
end $$;

create function private.claim_collection_job(wid uuid, provider_name text, needs_lease boolean)
returns table(run_id uuid,platform text,reference text)
language plpgsql set search_path='' as $$
begin
  -- All providers draw from the same workspace budget and one running job slot.
  perform pg_advisory_xact_lock(hashtextextended(wid::text,17));
  if needs_lease and not private.has_collection_lease(wid,provider_name) then return; end if;
  update public.sync_runs set state='failed',finished_at=now()
    where workspace_id=wid and state='running' and started_at<now()-interval '3 minutes';
  update public.sync_runs j set state='failed',finished_at=now()
    where j.workspace_id=wid and j.state='queued' and not exists (
      select 1 from public.sources s join public.workspace_members m
        on m.workspace_id=s.workspace_id and m.user_id=j.requested_by and m.role in ('owner','admin')
      where s.id=j.source_id and s.eligibility='approved' and s.provider in ('scrapecreators','creatorcrawl'));
  if (select count(*) from public.sync_runs where workspace_id=wid
      and started_at >= (timezone('UTC',now())::date::timestamp at time zone 'UTC')) >= 20
    or exists(select 1 from public.sync_runs where workspace_id=wid and state='running') then return; end if;
  return query
    with next_job as (
      select j.id,s.platform,s.reference from public.sync_runs j
      join public.sources s on s.id=j.source_id
      join public.workspace_members m
        on m.workspace_id=s.workspace_id and m.user_id=j.requested_by and m.role in ('owner','admin')
      where j.workspace_id=wid and j.state='queued' and s.eligibility='approved' and s.provider=provider_name
      order by j.created_at,j.id limit 1 for update of j skip locked
    )
    update public.sync_runs j set state='running',started_at=now()
    from next_job n where j.id=n.id returning j.id,n.platform,n.reference;
end $$;

create or replace function public.claim_collection(wid uuid)
returns table(run_id uuid,platform text,reference text)
language sql security definer set search_path='' as $$
  select * from private.claim_collection_job(wid,'scrapecreators',false)
$$;

create function private.claim_collection_provider_page(wid uuid, provider_name text)
returns table(run_id uuid,platform text,reference text,resuming boolean,cursor_value text)
language sql set search_path='' as $$
  select claimed.run_id,claimed.platform,claimed.reference,j.resume_collection,
    case when j.resume_collection then c.cursor_value end
  from private.claim_collection_job(wid,provider_name,true) claimed
  join public.sync_runs j on j.id=claimed.run_id
  left join private.collection_checkpoints c on c.source_id=j.source_id;
$$;

create or replace function public.claim_collection_page(wid uuid)
returns table(run_id uuid,platform text,reference text,resuming boolean,cursor_value text)
language sql security definer set search_path='' as $$
  select * from private.claim_collection_provider_page(wid,'scrapecreators')
$$;

create function public.claim_collection_provider_page(wid uuid,provider_name text)
returns table(run_id uuid,platform text,reference text,resuming boolean,cursor_value text)
language plpgsql security definer set search_path='' as $$
begin
  if not exists (select 1 from private.workspace_provider_credentials c where c.workspace_id=wid and c.provider=provider_name) then return; end if;
  return query select * from private.claim_collection_provider_page(wid,provider_name);
end $$;

create function public.finish_rate_limited_collection_page(rid uuid, charged integer, retry_seconds integer)
returns integer language plpgsql security definer set search_path='' as $$
declare
  run_workspace uuid;
  run_provider text;
begin
  if retry_seconds is null or retry_seconds<1 then raise check_violation; end if;
  select r.workspace_id,s.provider into run_workspace,run_provider
  from public.sync_runs r join public.sources s on s.id=r.source_id where r.id=rid and r.state='running';
  if not found then raise no_data_found; end if;
  perform pg_advisory_xact_lock(hashtextextended(run_workspace::text,17));
  update private.collection_leases l
  set retry_after_at=greatest(l.retry_after_at,now()+make_interval(secs => retry_seconds))
  where l.workspace_id=run_workspace and l.provider=run_provider;
  return public.finish_collection_page(rid,'failed',charged,'[]'::jsonb,null);
end $$;

revoke execute on function private.extend_collection_lease(uuid,text),private.has_collection_lease(uuid,text),
  private.claim_collection_job(uuid,text,boolean),private.claim_collection_provider_page(uuid,text) from public,anon,authenticated;
revoke execute on function public.collection_ready_for_provider(uuid,text),public.renew_collection_provider_lease(uuid,text),
  public.claim_collection_provider_page(uuid,text),public.worker_collection_provider_key(uuid,text),
  public.finish_rate_limited_collection_page(uuid,integer,integer) from public,anon,authenticated;
grant execute on function public.collection_ready_for_provider(uuid,text) to authenticated;
grant execute on function public.renew_collection_provider_lease(uuid,text),public.claim_collection_provider_page(uuid,text),
  public.worker_collection_provider_key(uuid,text),public.finish_rate_limited_collection_page(uuid,integer,integer) to service_role;
