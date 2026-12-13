begin;
-- Service-only equality check. Never return a stored secret or its digest to the portal.
create function public.google_worker_configured(expected_origin text,secret_digest text)
returns boolean language plpgsql stable security definer set search_path='' as $$
begin
  if to_regclass('vault.decrypted_secrets') is null then return false; end if;
  return expected_origin ~ '^https://[a-zA-Z0-9.-]+$'
    and exists(select 1 from vault.decrypted_secrets where name='jupiter_google_worker_origin'
      and decrypted_secret=expected_origin)
    and exists(select 1 from vault.decrypted_secrets where name='jupiter_google_sync_secret'
      and length(decrypted_secret)>=32 and encode(sha256(convert_to(decrypted_secret,'UTF8')),'hex')=secret_digest);
end $$;
revoke all on function public.google_worker_configured(text,text) from public,anon,authenticated;
grant execute on function public.google_worker_configured(text,text) to service_role;
commit;
