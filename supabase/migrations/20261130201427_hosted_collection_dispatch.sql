-- The standalone database test suite omits extensions available on the hosted stack.
do $$
begin
  if exists (select 1 from pg_available_extensions where name='pg_cron') then
    create extension if not exists pg_cron with schema pg_catalog;
  end if;
  if exists (select 1 from pg_available_extensions where name='pg_net') then
    create extension if not exists pg_net with schema extensions;
  end if;
end $$;

create table private.collection_dispatch (
  singleton boolean primary key default true check (singleton),
  project_url text not null,
  secret_id uuid not null,
  last_check_at timestamptz
);
revoke all on private.collection_dispatch from public,anon,authenticated,service_role;

create function public.authorize_collection_scheduler(candidate text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if candidate is null or length(candidate)<>64 then return false; end if;
  update private.collection_dispatch d set last_check_at=now()
    from vault.decrypted_secrets s
    where d.secret_id=s.id and s.decrypted_secret=candidate;
  if not found then return false; end if;
  -- Release reservations left behind by a terminated Edge execution or an expired queue entry.
  with expired as (
    select id from public.sync_runs
    where scheduled and (state='running' and started_at<now()-interval '3 minutes'
      or state='queued' and created_at<now()-interval '1 hour')
    limit 50 for update skip locked
  )
  update public.sync_runs r set state='failed',finished_at=now()
  from expired where r.id=expired.id;
  return true;
end $$;

create function private.dispatch_collection()
returns void language plpgsql security definer set search_path='' as $$
declare target text; credential text;
begin
  -- Keep an inexpensive heartbeat while idle. Due jobs are dispatched every minute.
  if extract(minute from now() at time zone 'UTC')::integer % 5 <> 0
    and not exists(select 1 from public.hosted_collection_workspaces()) then return; end if;
  select d.project_url,s.decrypted_secret into target,credential from private.collection_dispatch d
    join vault.decrypted_secrets s on s.id=d.secret_id;
  if found then
    perform net.http_post(url:=target||'/functions/v1/collection-scheduler',
      headers:=jsonb_build_object('Content-Type','application/json','x-collection-scheduler-secret',credential),
      body:='{}'::jsonb,timeout_milliseconds:=130000);
  end if;
end $$;

create function public.configure_hosted_collection(project_url text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if project_url is null or project_url !~ '^https://[a-z0-9]{20}[.]supabase[.]co$' then raise check_violation; end if;
  perform pg_advisory_xact_lock(hashtextextended('marketing-portal-collection',0));
  if not exists(select 1 from private.collection_dispatch) then
    insert into private.collection_dispatch(project_url,secret_id) values(project_url,
      vault.create_secret(
        replace(gen_random_uuid()::text||gen_random_uuid()::text,'-',''),
        null,'Marketing Portal scheduled collection dispatch',null
      ));
  else
    update private.collection_dispatch d set project_url=configure_hosted_collection.project_url,last_check_at=null
      where d.project_url is distinct from configure_hosted_collection.project_url;
  end if;
  perform cron.schedule('marketing-portal-collection','* * * * *','select private.dispatch_collection()');
end $$;

create or replace function public.collection_provider_status(wid uuid)
returns table(provider text,configured boolean,schedule_ready boolean,retry_at timestamptz)
language sql stable security definer set search_path='' as $$
  select options.name,c.secret_id is not null,
    c.secret_id is not null and (
      exists(select 1 from private.collection_dispatch d where d.last_check_at>now()-interval '12 minutes')
      or private.has_collection_lease(wid,options.name)
    ),
    case when l.retry_after_at>now() then l.retry_after_at end
  from (values ('scrapecreators'),('creatorcrawl')) options(name)
  left join private.workspace_provider_credentials c on c.workspace_id=wid and c.provider=options.name
  left join private.collection_leases l on l.workspace_id=wid and l.provider=options.name
  where private.can_use_workspace_feature(wid,'listening')
$$;

revoke all on function public.authorize_collection_scheduler(text),public.configure_hosted_collection(text),
  private.dispatch_collection() from public,anon,authenticated,service_role;
grant execute on function public.authorize_collection_scheduler(text) to service_role;
