create table public.meta_portfolios (
  workspace_id uuid primary key references public.workspaces on delete cascade,
  page_id text not null check (page_id ~ '^[0-9]{1,32}$'),
  page_name text not null check (length(page_name) between 1 and 240),
  origin text not null default 'graph' check(origin in ('graph','demo')),
  last_attempt timestamptz,
  claim uuid,
  status text not null default 'ready' check(status in ('ready','refreshing','current','partial','access','rate','unavailable'))
);
create table public.meta_daily_metrics (
  workspace_id uuid not null references public.workspaces on delete cascade,
  page_id text not null,
  origin text not null check(origin in ('demo','graph')),
  day date not null,
  collected_at timestamptz not null,
  fb_followers bigint check(fb_followers >= 0),
  ig_followers bigint check(ig_followers >= 0),
  ig_media bigint check(ig_media >= 0),
  primary key(workspace_id,page_id,origin,day)
);
alter table public.meta_portfolios enable row level security;
alter table public.meta_daily_metrics enable row level security;
revoke all on public.meta_portfolios,public.meta_daily_metrics from public,anon,authenticated;
grant select(workspace_id,page_id,page_name,origin,last_attempt,status) on public.meta_portfolios to authenticated;
grant select on public.meta_daily_metrics to authenticated;
grant select,insert,update,delete on public.meta_portfolios,public.meta_daily_metrics to service_role;
create policy portfolio_read on public.meta_portfolios for select to authenticated
using(private.can_read_listening_reports(workspace_id));
create policy portfolio_metrics_read on public.meta_daily_metrics for select to authenticated
using(private.can_read_listening_reports(workspace_id));

create function public.claim_meta_refresh(wid uuid) returns table(page_id text,claim uuid)
language sql set search_path='' as $$
  update public.meta_portfolios m set claim=gen_random_uuid(),last_attempt=now(),status='refreshing'
  where m.workspace_id=wid and m.origin='graph' and (m.last_attempt is null or m.last_attempt<now()-interval '5 minutes')
  returning m.page_id,m.claim
$$;
create function public.finish_meta_refresh(wid uuid,lease uuid,outcome text,fb bigint,ig bigint,media bigint)
returns void language plpgsql set search_path='' as $$
declare pid text;
begin
  if outcome not in ('current','partial','rate','access','unavailable') or outcome is null then raise check_violation; end if;
  update public.meta_portfolios m set status=outcome,claim=null where m.workspace_id=wid and m.claim=lease
    returning page_id into pid;
  if pid is null or outcome not in ('current','partial') then return; end if;
  insert into public.meta_daily_metrics(workspace_id,page_id,origin,day,collected_at,fb_followers,ig_followers,ig_media)
    values(wid,pid,'graph',(now() at time zone 'UTC')::date,now(),fb,ig,media)
    on conflict(workspace_id,page_id,origin,day) do update set collected_at=excluded.collected_at,
      fb_followers=excluded.fb_followers,ig_followers=excluded.ig_followers,ig_media=excluded.ig_media;
end $$;
revoke all on function public.claim_meta_refresh(uuid),public.finish_meta_refresh(uuid,uuid,text,bigint,bigint,bigint) from public,anon,authenticated;
grant execute on function public.claim_meta_refresh(uuid),public.finish_meta_refresh(uuid,uuid,text,bigint,bigint,bigint) to service_role;
