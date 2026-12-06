set local lock_timeout = '5s';

-- Supabase Cron dispatches to the app worker when an operator provides both
-- Vault values. No scheduled request leaves an unconfigured deployment.
create function private.dispatch_google_report_sync()
returns void language plpgsql security definer set search_path='' as $$
declare origin text; credential text;
begin
  if not exists (
    select 1 from public.google_report_mappings m
    join public.google_report_settings s on s.workspace_id=m.workspace_id and s.enabled
    join private.google_grants g on g.workspace_id=m.workspace_id and g.source=m.source and g.status='connected'
    join public.time_accounts a on a.workspace_id=m.workspace_id and a.id=m.client_id and a.archived_at is null
    where m.sync_enabled and m.next_due_at<=clock_timestamp() and (m.lease_until is null or m.lease_until<=clock_timestamp())
  ) then return; end if;
  select decrypted_secret into origin from vault.decrypted_secrets where name='jupiter_google_worker_origin';
  select decrypted_secret into credential from vault.decrypted_secrets where name='jupiter_google_sync_secret';
  if origin ~ '^https://[a-zA-Z0-9.-]+$' and char_length(credential)>=32 then
    perform net.http_post(url:=origin||'/api/internal/google/sync',
      headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||credential),
      body:='{}'::jsonb,timeout_milliseconds:=65000);
  end if;
end $$;
revoke all on function private.dispatch_google_report_sync() from public,anon,authenticated,service_role;

do $$
begin
  if exists(select 1 from pg_extension where extname='pg_cron')
    and exists(select 1 from pg_extension where extname='pg_net')
    and to_regclass('vault.decrypted_secrets') is not null then
    perform cron.schedule('jupiter-google-report-sync','* * * * *','select private.dispatch_google_report_sync()');
  end if;
end $$;
