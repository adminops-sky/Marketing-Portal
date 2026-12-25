-- OAuth clients are installation-wide. Account grants remain workspace specific.
set local lock_timeout='5s';
create table private.social_apps (
  network text primary key check(network in ('meta','tiktok')),
  app_key text not null,
  secret_id uuid not null unique,
  revision uuid not null default gen_random_uuid(),
  changed_by uuid not null,
  changed_at timestamptz not null default statement_timestamp()
);
alter table private.social_apps enable row level security;
revoke all on private.social_apps from public,anon,authenticated,service_role;

create function public.save_social_app(actor uuid, network text, app_key text, app_secret text, expected uuid)
returns void language plpgsql security definer set search_path='' as $$
declare existing private.social_apps;
begin
  if private.is_platform_admin_actor(actor) is not true or private.account_is_approved(actor) is not true
    then raise insufficient_privilege; end if;
  if network is null or network not in ('meta','tiktok') or app_key is null or app_secret is null
    or (network='meta' and app_key !~ '^[0-9]{5,32}$')
    or (network='tiktok' and app_key !~ '^[A-Za-z0-9_-]{4,128}$')
    or length(app_secret) not between 8 and 512 or app_secret ~ '[^!-~]' then raise check_violation; end if;
  perform pg_advisory_xact_lock(hashtextextended('social-app:'||network,746));
  select * into existing from private.social_apps a where a.network=$2 for update;
  if existing.revision is distinct from expected then raise sqlstate 'PT409'; end if;
  if existing.secret_id is null then
    insert into private.social_apps(network,app_key,secret_id,changed_by)
      values($2,$3,vault.create_secret(app_secret,null,'Social OAuth client',null),actor);
  else
    if existing.app_key<>app_key and (
      exists(select from private.social_accounts a where not a.demo and (a.provider='tiktok')=(network='tiktok'))
      or (network='meta' and exists(select from private.workspace_meta_credentials))
      or (network='tiktok' and exists(select from private.tiktok_offers where expires_at>now()))
    ) then raise sqlstate 'PT422'; end if;
    perform vault.update_secret(existing.secret_id,app_secret,null,null,null);
    update private.social_apps a set app_key=$3,revision=gen_random_uuid(),changed_by=actor,changed_at=statement_timestamp()
      where a.network=$2;
  end if;
end $$;

create function public.read_social_apps()
returns table(network text,app_key text,app_secret text,revision uuid)
language sql stable security definer set search_path='' as $$
  select a.network,a.app_key,v.decrypted_secret,a.revision from private.social_apps a
    join vault.decrypted_secrets v on v.id=a.secret_id
$$;
revoke all on function public.read_social_apps(),public.save_social_app(uuid,text,text,text,uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.read_social_apps(),public.save_social_app(uuid,text,text,text,uuid) to service_role;

-- Only backfill actual observations when an operator has mapped the same identity.
-- Never infer an Instagram profile from a Page name, or copy another tenant's history.
create function private.import_graph_observations(target uuid)
returns void language sql set search_path='' as $$
  insert into private.social_snapshots(account_id,day,observed_at,metrics)
  select distinct on (a.id,m.day) a.id,m.day,m.collected_at,
    jsonb_strip_nulls(jsonb_build_object('source','meta_daily_metrics',
      'followers',case when a.provider='facebook' then m.fb_followers else m.ig_followers end,
      'posts',case when a.provider='instagram' then m.ig_media end))
  from private.social_accounts a join public.meta_daily_metrics m on m.workspace_id=a.workspace_id
  where a.id=target and not a.demo and m.origin='graph'
    and ((a.provider='facebook' and m.page_id=a.external_id and m.fb_followers is not null)
      or (a.provider='instagram' and m.instagram_id=a.external_id and (m.ig_followers is not null or m.ig_media is not null)))
  order by a.id,m.day,m.collected_at desc,m.page_id
  on conflict(account_id,day) do nothing
$$;
create function private.backfill_social_account() returns trigger language plpgsql set search_path='' as $$
begin
  perform private.import_graph_observations(new.id);
  return new;
end $$;
revoke all on function private.backfill_social_account(),private.import_graph_observations(uuid)
  from public,anon,authenticated,service_role;
create trigger import_graph_observations after insert or update of secret_id on private.social_accounts
  for each row when (not new.demo and new.provider in ('facebook','instagram'))
  execute function private.backfill_social_account();
do $$ begin
  perform private.import_graph_observations(id) from private.social_accounts
    where not demo and provider in ('facebook','instagram');
end $$;
