alter table public.meta_portfolios
  add column instagram_id text check(instagram_id ~ '^[0-9]{1,32}$'),
  add column instagram_name text check(length(instagram_name) between 1 and 240),
  add column facebook_comments jsonb not null default '[]',
  add column instagram_comments jsonb not null default '[]',
  add constraint meta_portfolio_comment_arrays check (
    jsonb_typeof(facebook_comments)='array' and jsonb_typeof(instagram_comments)='array'
  );
grant select(instagram_id,instagram_name,facebook_comments,instagram_comments)
  on public.meta_portfolios to authenticated;
alter table public.meta_daily_metrics
  add column instagram_id text check(instagram_id ~ '^[0-9]{1,32}$');

create table private.workspace_meta_credentials (
  workspace_id uuid primary key references public.workspaces on delete cascade,
  revision uuid not null default gen_random_uuid(),
  user_secret_id uuid not null,
  user_token_expires_at timestamptz,
  page_secret_id uuid
);
alter table private.workspace_meta_credentials enable row level security;
revoke all on private.workspace_meta_credentials from public,anon,authenticated;

create function private.delete_meta_vault_secrets() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  delete from vault.secrets where id in (old.user_secret_id,old.page_secret_id);
  return old;
end $$;
revoke all on function private.delete_meta_vault_secrets() from public,anon,authenticated;
create trigger delete_meta_vault_secrets after delete on private.workspace_meta_credentials
for each row execute function private.delete_meta_vault_secrets();

create function public.take_meta_oauth_budget(wid uuid) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  if private.oauth_client() is not null or coalesce(private.workspace_role(wid),'') not in ('owner','admin') then
    raise insufficient_privilege;
  end if;
  return private.consume_budget(auth.uid(),wid,'credential');
end $$;

create function public.take_meta_page_budget(wid uuid) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  if private.oauth_client() is not null or coalesce(private.workspace_role(wid),'') not in ('owner','admin') then
    raise insufficient_privilege;
  end if;
  return private.consume_budget(wid,wid,'credential');
end $$;

create function public.disconnect_meta_portfolio(wid uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
  if not public.take_meta_oauth_budget(wid) then raise sqlstate 'PT429' using message='Meta request limit reached'; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,744));
  delete from private.workspace_meta_credentials c where c.workspace_id=wid;
  delete from public.meta_portfolios p where p.workspace_id=wid and p.origin='graph';
end $$;

create function public.set_meta_graph_token(wid uuid, actor_id uuid, long_lived_token text, expires_at timestamptz)
returns void language plpgsql security definer set search_path='' as $$
declare saved private.workspace_meta_credentials;
begin
  perform 1 from public.workspaces w where w.id=wid for key share;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,744));
  perform 1 from public.workspace_members m where m.workspace_id=wid
    and m.user_id=actor_id and m.role in ('owner','admin') for share;
  if not found then raise insufficient_privilege; end if;
  if long_lived_token is null or length(long_lived_token) not between 8 and 8192
    or (expires_at is not null and expires_at<=now()) then raise check_violation; end if;
  select * into saved from private.workspace_meta_credentials c where c.workspace_id=wid;
  if saved.user_secret_id is null then
    saved.user_secret_id:=vault.create_secret(long_lived_token,null,'Jupiter Meta User token',null);
  else
    perform vault.update_secret(saved.user_secret_id,long_lived_token,null,null,null);
    delete from vault.secrets where id=saved.page_secret_id;
  end if;
  insert into private.workspace_meta_credentials as c(workspace_id,user_secret_id,user_token_expires_at)
    values(wid,saved.user_secret_id,expires_at)
    on conflict(workspace_id) do update set revision=excluded.revision,
      user_token_expires_at=excluded.user_token_expires_at,page_secret_id=null;
  update public.meta_portfolios p set status='ready',last_attempt=null,claim=null
    where p.workspace_id=wid and p.origin='graph';
end $$;

create function public.get_meta_graph_token(wid uuid,actor_id uuid)
returns table(user_token text,revision uuid,expires_at timestamptz)
language sql stable security definer set search_path='' as $$
  select v.decrypted_secret,c.revision,c.user_token_expires_at
  from private.workspace_meta_credentials c join vault.decrypted_secrets v on v.id=c.user_secret_id
  where c.workspace_id=wid and exists(select 1 from public.workspace_members m
    where m.workspace_id=wid and m.user_id=actor_id and m.role in ('owner','admin'))
$$;

create function public.select_meta_page(wid uuid,actor_id uuid,authorization_revision uuid,
  selected_id text,selected_name text,selected_token text,selected_ig_id text,selected_ig_name text)
returns void language plpgsql security definer set search_path='' as $$
declare saved private.workspace_meta_credentials;
begin
  perform 1 from public.workspaces w where w.id=wid for key share;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,744));
  perform 1 from public.workspace_members m where m.workspace_id=wid
    and m.user_id=actor_id and m.role in ('owner','admin') for share;
  if not found then raise insufficient_privilege; end if;
  if selected_token is null or length(selected_token) not between 8 and 8192 then raise check_violation; end if;
  select * into saved from private.workspace_meta_credentials c
    where c.workspace_id=wid and c.revision=authorization_revision
      and (c.user_token_expires_at is null or c.user_token_expires_at>now());
  if saved.workspace_id is null then raise sqlstate 'PT409' using message='Meta authorization changed'; end if;
  if saved.page_secret_id is null then
    saved.page_secret_id:=vault.create_secret(selected_token,null,'Jupiter Meta Page token',null);
  else
    perform vault.update_secret(saved.page_secret_id,selected_token,null,null,null);
  end if;
  update private.workspace_meta_credentials c set page_secret_id=saved.page_secret_id where c.workspace_id=wid;
  insert into public.meta_portfolios as p(workspace_id,page_id,page_name,instagram_id,instagram_name)
    values(wid,selected_id,selected_name,selected_ig_id,selected_ig_name)
    on conflict(workspace_id) do update set page_id=excluded.page_id,page_name=excluded.page_name,
      origin='graph',instagram_id=excluded.instagram_id,instagram_name=excluded.instagram_name,
      last_attempt=null,claim=null,status='ready',
      facebook_comments=case when p.origin='graph' and p.page_id=excluded.page_id then p.facebook_comments else '[]'::jsonb end,
      instagram_comments=case when p.origin='graph' and p.page_id=excluded.page_id and p.instagram_id=excluded.instagram_id
        then p.instagram_comments else '[]'::jsonb end;
end $$;

create or replace function public.claim_meta_refresh(wid uuid) returns table(page_id text,claim uuid)
language sql security definer set search_path='' as $$
  update public.meta_portfolios m set claim=gen_random_uuid(),last_attempt=now(),status='refreshing'
  where m.workspace_id=wid and m.origin='graph' and (m.last_attempt is null or m.last_attempt<now()-interval '5 minutes')
    and exists(select 1 from private.workspace_meta_credentials c where c.workspace_id=wid and c.page_secret_id is not null)
  returning m.page_id,m.claim
$$;

create function public.get_meta_page_tokens(wid uuid,lease uuid)
returns table(page_token text,user_token text,instagram_id text,instagram_name text)
language sql stable security definer set search_path='' as $$
  select page.decrypted_secret,
    case when c.user_token_expires_at is null or c.user_token_expires_at>now() then account.decrypted_secret end,
    p.instagram_id,p.instagram_name
  from public.meta_portfolios p
  join private.workspace_meta_credentials c on c.workspace_id=p.workspace_id
  join vault.decrypted_secrets page on page.id=c.page_secret_id
  join vault.decrypted_secrets account on account.id=c.user_secret_id
  where p.workspace_id=wid and p.claim=lease and p.origin='graph'
$$;

create or replace function public.finish_meta_refresh(wid uuid,lease uuid,outcome text,fb bigint,ig bigint,media bigint)
returns void language plpgsql set search_path='' as $$
declare pid text; ig_id text;
begin
  if outcome not in ('current','partial','rate','access','unavailable') or outcome is null then raise check_violation; end if;
  update public.meta_portfolios m set status=outcome,claim=null where m.workspace_id=wid and m.claim=lease
    returning page_id,instagram_id into pid,ig_id;
  if pid is null or (fb is null and ig is null and media is null) or outcome not in ('current','partial') then return; end if;
  insert into public.meta_daily_metrics as metric(workspace_id,page_id,origin,day,collected_at,fb_followers,ig_followers,ig_media,instagram_id)
    values(wid,pid,'graph',(now() at time zone 'Africa/Cairo')::date,now(),fb,ig,media,ig_id)
    on conflict(workspace_id,page_id,origin,day) do update set collected_at=excluded.collected_at,
      fb_followers=coalesce(excluded.fb_followers,metric.fb_followers),
      ig_followers=coalesce(excluded.ig_followers,case when metric.instagram_id is not distinct from excluded.instagram_id then metric.ig_followers end),
      ig_media=coalesce(excluded.ig_media,case when metric.instagram_id is not distinct from excluded.instagram_id then metric.ig_media end),
      instagram_id=excluded.instagram_id;
end $$;

create function public.finish_meta_portfolio_refresh(wid uuid,lease uuid,outcome text,fb bigint,ig bigint,media bigint,
  fb_comments jsonb,ig_comments jsonb)
returns void language plpgsql set search_path='' as $$
begin
  if (fb_comments is not null and (jsonb_typeof(fb_comments)<>'array' or octet_length(fb_comments::text)>262144))
    or (ig_comments is not null and (jsonb_typeof(ig_comments)<>'array' or octet_length(ig_comments::text)>262144))
    then raise check_violation; end if;
  update public.meta_portfolios m set facebook_comments=coalesce(fb_comments,m.facebook_comments),
    instagram_comments=coalesce(ig_comments,m.instagram_comments)
    where m.workspace_id=wid and m.claim=lease;
  perform public.finish_meta_refresh(wid,lease,outcome,fb,ig,media);
end $$;

create function public.pending_meta_snapshots(batch_size integer) returns table(workspace_id uuid)
language sql stable security definer set search_path='' as $$
  select p.workspace_id from public.meta_portfolios p
  join private.workspace_meta_credentials c on c.workspace_id=p.workspace_id
  where p.origin='graph' and c.page_secret_id is not null
    and (p.last_attempt is null or p.last_attempt<now()-interval '5 minutes')
    and not exists(select 1 from public.meta_daily_metrics m where m.workspace_id=p.workspace_id
      and m.page_id=p.page_id and m.origin=p.origin and m.day=(now() at time zone 'Africa/Cairo')::date
      and m.instagram_id is not distinct from p.instagram_id)
  order by p.last_attempt asc nulls first,p.workspace_id
  limit greatest(1,least(20,batch_size))
$$;

revoke all on function public.take_meta_oauth_budget(uuid),public.take_meta_page_budget(uuid),
  public.disconnect_meta_portfolio(uuid) from public,anon;
grant execute on function public.take_meta_oauth_budget(uuid),public.take_meta_page_budget(uuid),
  public.disconnect_meta_portfolio(uuid) to authenticated;
revoke all on function public.set_meta_graph_token(uuid,uuid,text,timestamptz),
  public.get_meta_graph_token(uuid,uuid),public.get_meta_page_tokens(uuid,uuid),
  public.select_meta_page(uuid,uuid,uuid,text,text,text,text,text),
  public.finish_meta_portfolio_refresh(uuid,uuid,text,bigint,bigint,bigint,jsonb,jsonb),
  public.pending_meta_snapshots(integer) from public,anon,authenticated;
grant execute on function public.set_meta_graph_token(uuid,uuid,text,timestamptz),
  public.get_meta_graph_token(uuid,uuid),public.get_meta_page_tokens(uuid,uuid),
  public.select_meta_page(uuid,uuid,uuid,text,text,text,text,text),
  public.finish_meta_portfolio_refresh(uuid,uuid,text,bigint,bigint,bigint,jsonb,jsonb),
  public.pending_meta_snapshots(integer) to service_role;
