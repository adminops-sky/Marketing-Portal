set local lock_timeout = '5s';

create table public.google_report_settings (
  workspace_id uuid primary key references public.workspaces(id) on delete cascade,
  enabled boolean not null default false
);

create table private.google_grants (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  source text not null check (source in ('ads','ga4','search_console','tag_manager')),
  status text not null check (status in ('connected','disconnected','permission')),
  ciphertext text check (length(ciphertext) between 32 and 12000),
  revision uuid not null default gen_random_uuid(),
  updated_at timestamptz not null default clock_timestamp(),
  primary key (workspace_id,source),
  check ((status='connected') = (ciphertext is not null))
);

create table public.google_report_mappings (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  client_id uuid not null,
  source text not null check (source in ('ads','ga4','search_console','tag_manager')),
  resource_id text not null check (length(resource_id) between 1 and 2048),
  resource_name text not null check (length(resource_name) between 1 and 2048),
  manager_id text check (manager_id is null or (manager_id ~ '^[0-9]{10}$' and source='ads')),
  timezone text check (length(timezone) between 1 and 100),
  currency text check (currency ~ '^[A-Z]{3}$'),
  history_days integer not null check (history_days between 7 and 365),
  refresh_hours integer not null check (refresh_hours between 1 and 168),
  priorities text not null check (length(priorities)<=1000),
  sync_enabled boolean not null default true,
  status text not null check (status in ('pending','unverified','ready','permission','delayed','failed','disconnected')),
  checked_revision uuid,
  last_success_at timestamptz,
  failure_count integer not null default 0,
  next_due_at timestamptz not null default clock_timestamp(),
  lease uuid,
  lease_until timestamptz,
  unique (workspace_id,client_id,source),
  foreign key (workspace_id,client_id) references public.time_accounts(workspace_id,id) on delete cascade
);
create index google_report_mappings_due on public.google_report_mappings(next_due_at,id) where sync_enabled;
create index google_report_mappings_source on public.google_report_mappings(workspace_id,source);

create table private.google_sync_runs (
  id uuid primary key,
  mapping_id uuid not null references public.google_report_mappings(id) on delete cascade,
  grant_revision uuid not null,
  started_at timestamptz not null default clock_timestamp(),
  finished_at timestamptz,
  report_date date,
  status text not null default 'running' check (status in ('running','ready','idle','delayed','failed','permission','interrupted')),
  detail_limited boolean
);
create index google_sync_runs_mapping on private.google_sync_runs(mapping_id,started_at desc);

create table public.google_report_days (
  mapping_id uuid not null references public.google_report_mappings(id) on delete cascade,
  report_date date not null,
  metrics jsonb not null check (jsonb_typeof(metrics)='object'),
  detail_limited boolean not null,
  synced_at timestamptz not null,
  primary key(mapping_id,report_date)
);

create table public.google_report_daily_rows (
  mapping_id uuid not null,
  report_date date not null,
  grain text not null check (grain in ('campaign','ad_group','detail')),
  dimension_key bytea not null,
  dimensions jsonb not null check (jsonb_typeof(dimensions)='array'),
  metrics jsonb not null check (jsonb_typeof(metrics)='object'),
  primary key(mapping_id,report_date,grain,dimension_key),
  foreign key(mapping_id,report_date) references public.google_report_days(mapping_id,report_date) on delete cascade
);

create table public.google_tag_snapshots (
  mapping_id uuid primary key references public.google_report_mappings(id) on delete cascade,
  observed_at timestamptz not null,
  live_version jsonb,
  previous_version jsonb,
  latest_saved_version jsonb
);

alter table public.google_report_settings enable row level security;
alter table public.google_report_mappings enable row level security;
alter table public.google_report_days enable row level security;
alter table public.google_report_daily_rows enable row level security;
alter table public.google_tag_snapshots enable row level security;
alter table private.google_grants enable row level security;
alter table private.google_sync_runs enable row level security;

revoke all on private.google_grants,private.google_sync_runs from public,anon,authenticated,service_role;
revoke all on public.google_report_settings,public.google_report_mappings,public.google_report_days,
  public.google_report_daily_rows,public.google_tag_snapshots from public,anon,authenticated,service_role;

grant select on public.google_report_settings,public.google_report_days,public.google_report_daily_rows,
  public.google_tag_snapshots to authenticated;
grant select(id,workspace_id,client_id,source,resource_id,resource_name,manager_id,timezone,currency,
  history_days,refresh_hours,priorities,sync_enabled,status,last_success_at)
  on public.google_report_mappings to authenticated;

create policy google_report_settings_read on public.google_report_settings for select to authenticated
  using (private.oauth_client() is null and private.workspace_role(workspace_id) is not null);

create policy google_report_mappings_read on public.google_report_mappings for select to authenticated
  using (
    private.oauth_client() is null and private.workspace_role(workspace_id) is not null
    and (
      (private.workspace_role(workspace_id) in ('owner','admin') and private.can_manage_workspace_feature(workspace_id,'integrations'))
      or exists (select 1 from public.google_report_settings s where s.workspace_id=google_report_mappings.workspace_id and s.enabled)
    )
    and exists (select 1 from public.time_accounts a where a.workspace_id=google_report_mappings.workspace_id
      and a.id=google_report_mappings.client_id and a.archived_at is null)
  );

create policy google_report_days_read on public.google_report_days for select to authenticated using (
  exists(select 1 from public.google_report_mappings m join public.google_report_settings s using(workspace_id)
    where m.id=mapping_id and s.enabled)
);
create policy google_report_daily_rows_read on public.google_report_daily_rows for select to authenticated using (
  exists(select 1 from public.google_report_mappings m join public.google_report_settings s using(workspace_id)
    where m.id=mapping_id and s.enabled)
);
create policy google_tag_snapshots_read on public.google_tag_snapshots for select to authenticated using (
  exists(select 1 from public.google_report_mappings m join public.google_report_settings s using(workspace_id)
    where m.id=mapping_id and s.enabled)
);

create function private.google_admin_for(wid uuid, actor uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select private.account_is_approved(actor) and
    (private.is_platform_admin_actor(actor) or exists (
      select 1 from public.workspace_members where workspace_id=wid and user_id=actor and role in ('owner','admin')
    )) and private.workspace_feature_for(wid,actor,'integrations') and private.member_section_level(wid,actor,'integrations')='full'
$$;
revoke all on function private.google_admin_for(uuid,uuid) from public,anon,authenticated,service_role;

create function public.google_set_enabled(wid uuid, requested boolean)
returns void language plpgsql security definer set search_path='' as $$
begin
  if private.oauth_client() is not null or not coalesce(private.google_admin_for(wid,auth.uid()),false)
    then raise insufficient_privilege; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,92714));
  if not coalesce(private.google_admin_for(wid,auth.uid()),false) then raise insufficient_privilege; end if;
  if not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429'; end if;
  insert into public.google_report_settings as s(workspace_id,enabled) values (wid,requested)
    on conflict(workspace_id) do update set enabled=excluded.enabled where s.enabled is distinct from excluded.enabled;
  if found then
    update public.google_report_mappings set next_due_at=clock_timestamp(),lease=null,lease_until=null where workspace_id=wid;
    update private.google_sync_runs r set status='interrupted',finished_at=clock_timestamp()
      from public.google_report_mappings m where m.workspace_id=wid and m.id=r.mapping_id and r.status='running';
  end if;
end
$$;

create function public.google_grant_statuses(wid uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if private.oauth_client() is not null or not coalesce(private.google_admin_for(wid,auth.uid()),false)
    then raise insufficient_privilege; end if;
  return coalesce((select jsonb_object_agg(g.source,g.status) from private.google_grants g where g.workspace_id=wid),'{}'::jsonb);
end
$$;

create function public.google_read_grant(wid uuid, source_name text)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('ciphertext',g.ciphertext,'revision',g.revision)
  from private.google_grants g join public.google_report_settings s using(workspace_id)
  where g.workspace_id=wid and g.source=source_name and g.status='connected' and s.enabled
$$;

create function public.google_write_grant(wid uuid, actor uuid, source_name text, encrypted text, initiated_at timestamptz)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(wid::text,92714));
  if not coalesce(private.google_admin_for(wid,actor),false) then raise insufficient_privilege; end if;
  if encrypted is not null then
    if not exists(select 1 from public.google_report_settings where workspace_id=wid and enabled)
      then raise insufficient_privilege; end if;
    if initiated_at is null or exists(select 1 from private.google_grants
      where workspace_id=wid and source=source_name and updated_at>initiated_at) then raise sqlstate 'PT409'; end if;
  end if;
  if not private.consume_budget(actor,wid,'credential') then raise sqlstate 'PT429'; end if;
  insert into private.google_grants (workspace_id,source,status,ciphertext)
  values(wid,source_name,case when encrypted is null then 'disconnected' else 'connected' end,encrypted)
  on conflict(workspace_id,source) do update set
    status=excluded.status,ciphertext=excluded.ciphertext,revision=gen_random_uuid(),updated_at=clock_timestamp();
  update public.google_report_mappings set status=case when encrypted is null then 'disconnected' else 'unverified' end,
    checked_revision=null,lease=null,lease_until=null,failure_count=0,next_due_at=clock_timestamp()
    where workspace_id=wid and source=source_name;
  update private.google_sync_runs r set status='interrupted',finished_at=clock_timestamp()
    from public.google_report_mappings m where m.workspace_id=wid and m.source=source_name and m.id=r.mapping_id and r.status='running';
end
$$;

create function public.google_mark_grant_permission(wid uuid,source_name text,expected_revision uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(wid::text,92714));
  update private.google_grants set status='permission',ciphertext=null,revision=gen_random_uuid(),updated_at=clock_timestamp()
    where workspace_id=wid and source=source_name and status='connected' and revision=expected_revision;
  if not found then return; end if;
  update public.google_report_mappings set status='permission',checked_revision=null,lease=null,lease_until=null
    where workspace_id=wid and source=source_name;
  update private.google_sync_runs r set status='permission',finished_at=clock_timestamp()
    from public.google_report_mappings m where m.workspace_id=wid and m.source=source_name and m.id=r.mapping_id and r.status='running';
end
$$;

create function public.google_save_mapping(wid uuid,actor uuid,client uuid,source_name text,resource text,resource_label text,
  manager text,source_timezone text,source_currency text,history integer,refresh integer,pilot_priorities text,verified_revision uuid)
returns void language plpgsql security definer set search_path='' as $$
declare previous public.google_report_mappings%rowtype; current_revision uuid; grant_status text;
begin
  perform pg_advisory_xact_lock(hashtextextended(wid::text,92714));
  if not coalesce(private.google_admin_for(wid,actor),false)
    or not coalesce(private.workspace_feature_for(wid,actor,'accounts'),false)
    or not exists(select 1 from public.time_accounts where workspace_id=wid and id=client and archived_at is null)
    then raise insufficient_privilege; end if;
  if not private.consume_budget(actor,wid,'mutation') then raise sqlstate 'PT429'; end if;
  select g.status,case when g.status='connected' and exists(
    select 1 from public.google_report_settings s where s.workspace_id=wid and s.enabled
  ) then g.revision end into grant_status,current_revision
    from private.google_grants g where workspace_id=wid and source=source_name;
  if verified_revision is distinct from current_revision then raise sqlstate 'PT409'; end if;
  select * into previous from public.google_report_mappings where workspace_id=wid and client_id=client and source=source_name for update;
  if previous.id is not null and (previous.resource_id is distinct from resource or previous.manager_id is distinct from manager
    or (verified_revision is not null and previous.last_success_at is not null
      and (previous.timezone is distinct from source_timezone or previous.currency is distinct from source_currency))) then
    delete from public.google_report_mappings where id=previous.id;
  end if;
  insert into public.google_report_mappings as m (workspace_id,client_id,source,resource_id,resource_name,manager_id,timezone,currency,
    history_days,refresh_hours,priorities,status,checked_revision,sync_enabled)
  values (wid,client,source_name,resource,resource_label,manager,source_timezone,source_currency,history,refresh,pilot_priorities,
    case when verified_revision is not null then 'pending' when grant_status='connected' then 'unverified'
      else coalesce(grant_status,'disconnected') end,
    verified_revision,coalesce(previous.sync_enabled,true))
  on conflict(workspace_id,client_id,source) do update set
    resource_name=case when verified_revision is null and m.last_success_at is not null then m.resource_name else excluded.resource_name end,
    timezone=coalesce(excluded.timezone,m.timezone),currency=coalesce(excluded.currency,m.currency),
    history_days=excluded.history_days,refresh_hours=excluded.refresh_hours,priorities=excluded.priorities,
    status=case when verified_revision is not null and m.status='ready' then m.status else excluded.status end,
    checked_revision=excluded.checked_revision,next_due_at=clock_timestamp(),failure_count=0,lease=null,lease_until=null;
  update private.google_sync_runs r set status='interrupted',finished_at=clock_timestamp()
    from public.google_report_mappings m where m.workspace_id=wid and m.client_id=client and m.source=source_name
      and m.id=r.mapping_id and r.status='running';
end
$$;

create function public.google_set_mapping_sync(wid uuid, mapping uuid, requested boolean)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(wid::text,92714));
  if private.oauth_client() is not null or not coalesce(private.google_admin_for(wid,auth.uid()),false)
    or not exists(select 1 from public.google_report_mappings m join public.time_accounts a
      on a.workspace_id=m.workspace_id and a.id=m.client_id
      where m.workspace_id=wid and m.id=mapping and a.archived_at is null
        and private.workspace_feature_for(wid,auth.uid(),'accounts'))
    then raise insufficient_privilege; end if;
  if not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429'; end if;
  update public.google_report_mappings set sync_enabled=requested,lease=null,lease_until=null,next_due_at=clock_timestamp()
    where id=mapping;
  update private.google_sync_runs set status='interrupted',finished_at=clock_timestamp()
    where mapping_id=mapping and status='running';
end
$$;

create function public.google_claim_sync(batch_size integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare claim record; token uuid; claims jsonb:='[]'::jsonb;
begin
  for claim in
    select m.id,m.workspace_id,m.source,m.resource_id,m.manager_id,m.resource_name,m.timezone,m.currency,m.checked_revision,
      m.failure_count,g.revision,g.ciphertext
    from public.google_report_mappings m
    join public.google_report_settings s on s.workspace_id=m.workspace_id and s.enabled
    join private.google_grants g on g.workspace_id=m.workspace_id and g.source=m.source and g.status='connected'
    join public.time_accounts a on a.workspace_id=m.workspace_id and a.id=m.client_id and a.archived_at is null
    where m.sync_enabled and m.next_due_at<=clock_timestamp() and (m.lease_until is null or m.lease_until<=clock_timestamp())
    order by m.next_due_at,m.id
    limit greatest(1,least(coalesce(batch_size,1),3))
    for update of m skip locked
  loop
    token:=gen_random_uuid();
    update private.google_sync_runs set status='interrupted',finished_at=clock_timestamp()
      where mapping_id=claim.id and status='running';
    update public.google_report_mappings set lease=token,lease_until=clock_timestamp()+interval '2 minutes' where id=claim.id;
    insert into private.google_sync_runs(id,mapping_id,grant_revision) values(token,claim.id,claim.revision);
    claims:=claims || jsonb_build_array(to_jsonb(claim) || jsonb_build_object('lease',token));
  end loop;
  return claims;
end
$$;

create function private.google_locked_claim(mapping uuid, token uuid)
returns public.google_report_mappings language plpgsql security definer set search_path='' as $$
declare current public.google_report_mappings%rowtype;
begin
  select m.* into current from public.google_report_mappings m
  join public.google_report_settings s on s.workspace_id=m.workspace_id and s.enabled
  join public.time_accounts a on a.workspace_id=m.workspace_id and a.id=m.client_id and a.archived_at is null
  join private.google_grants g on g.workspace_id=m.workspace_id and g.source=m.source and g.status='connected'
  join private.google_sync_runs r on r.id=token and r.grant_revision=g.revision and r.status='running'
  where m.id=mapping and m.lease=token and m.lease_until>clock_timestamp() and m.sync_enabled
  for update of m;
  return current;
end
$$;
revoke all on function private.google_locked_claim(uuid,uuid) from public,anon,authenticated,service_role;

create function public.google_prepare_sync(mapping uuid,token uuid,resource_label text,source_timezone text,source_currency text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare m public.google_report_mappings%rowtype; latest date; earliest date; selected date; revision uuid;
begin
  m:=private.google_locked_claim(mapping,token);
  if m.id is null then return jsonb_build_object('valid',false); end if;
  select r.grant_revision into revision from private.google_sync_runs r where r.id=token;
  if m.last_success_at is not null and (m.timezone is distinct from source_timezone or m.currency is distinct from source_currency) then
    delete from public.google_report_days where mapping_id=m.id;
    update public.google_report_mappings set last_success_at=null,status='pending' where id=m.id;
  end if;
  update public.google_report_mappings set resource_name=resource_label,timezone=source_timezone,currency=source_currency,
    checked_revision=revision where id=m.id;
  if m.source='tag_manager' then return jsonb_build_object('valid',true); end if;
  if source_timezone is null then raise check_violation; end if;
  latest:=(clock_timestamp() at time zone source_timezone)::date - case when m.source='search_console' then 3 else 1 end;
  earliest:=latest-(m.history_days-1);
  select d.report_date into selected from public.google_report_days d where d.mapping_id=m.id
    and d.report_date between greatest(earliest, latest - case m.source when 'ads' then 13 when 'ga4' then 2 else 6 end) and latest
    and d.synced_at <= clock_timestamp()-make_interval(hours=>m.refresh_hours)
    order by d.synced_at,d.report_date desc limit 1;
  if selected is null then
    select latest-offsets.day into selected from generate_series(0,m.history_days-1) offsets(day)
    where not exists(select 1 from public.google_report_days d where d.mapping_id=m.id and d.report_date=latest-offsets.day)
    order by offsets.day limit 1;
  end if;
  update private.google_sync_runs set report_date=selected where id=token;
  return jsonb_build_object('valid',true,'date',selected);
end
$$;

create function public.google_finish_sync(mapping uuid,token uuid,outcome text,bundle jsonb,retry_seconds integer)
returns boolean language plpgsql security definer set search_path='' as $$
declare m public.google_report_mappings%rowtype; day date; moment timestamptz:=clock_timestamp(); limited boolean; live jsonb;
begin
  m:=private.google_locked_claim(mapping,token);
  if m.id is null then return false; end if;
  select r.report_date into day from private.google_sync_runs r where r.id=token;
  if outcome='ready' then
    if m.source='tag_manager' then
      live:=nullif(bundle->'live','null'::jsonb);
      insert into public.google_tag_snapshots as s(mapping_id,observed_at,live_version,latest_saved_version)
      values(m.id,moment,live,nullif(bundle->'latestSaved','null'::jsonb))
      on conflict(mapping_id) do update set observed_at=excluded.observed_at,live_version=excluded.live_version,
        latest_saved_version=excluded.latest_saved_version,
        previous_version=case when s.live_version is not null and s.live_version->>'id' is distinct from excluded.live_version->>'id'
          then s.live_version else s.previous_version end;
    else
      if day is null or coalesce(jsonb_typeof(bundle->'totals'),'null')<>'object'
        or coalesce(jsonb_typeof(bundle->'rows'),'null')<>'array' or jsonb_array_length(bundle->'rows')>60000 then raise check_violation; end if;
      limited:=coalesce((bundle->>'detailLimited')::boolean,false);
      insert into public.google_report_days(mapping_id,report_date,metrics,detail_limited,synced_at)
      values(m.id,day,bundle->'totals',limited,moment)
      on conflict(mapping_id,report_date) do update set metrics=excluded.metrics,detail_limited=excluded.detail_limited,synced_at=excluded.synced_at;
      delete from public.google_report_daily_rows d where d.mapping_id=m.id and d.report_date=day;
      insert into public.google_report_daily_rows(mapping_id,report_date,grain,dimension_key,dimensions,metrics)
      select m.id,day,x.grain,sha256(convert_to(
        (select jsonb_agg(jsonb_build_array(d->>'key',d->>'id') order by n) from jsonb_array_elements(x.dimensions) with ordinality ids(d,n))::text,
        'UTF8')),x.dimensions,x.metrics
      from jsonb_to_recordset(bundle->'rows') x(grain text,dimensions jsonb,metrics jsonb)
      on conflict do nothing;
    end if;
    update public.google_report_mappings set status='ready',last_success_at=moment,failure_count=0,lease=null,lease_until=null,
      next_due_at=case when m.source='tag_manager' then moment+make_interval(hours=>m.refresh_hours) else moment end
      where id=m.id;
  elsif outcome='idle' then
    update public.google_report_mappings set lease=null,lease_until=null,next_due_at=moment+interval '1 hour'
      where id=m.id;
  elsif outcome in ('delayed','failed','permission') then
    update public.google_report_mappings set status=outcome,lease=null,lease_until=null,failure_count=least(failure_count+1,20),
      next_due_at=moment+make_interval(secs=>greatest(30,least(coalesce(retry_seconds,300),86400)))
      where id=m.id;
  else raise check_violation;
  end if;
  update private.google_sync_runs set finished_at=moment,status=outcome,detail_limited=limited where id=token;
  delete from private.google_sync_runs where mapping_id=m.id and started_at<moment-interval '30 days';
  return true;
end
$$;

create function public.google_report_rollup(mapping uuid,current_start date,current_end date,previous_start date)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare days jsonb; rows jsonb; more boolean; tags jsonb;
begin
  if current_start is null or current_end is null or previous_start is null
    or current_end-current_start not between 0 and 91 or current_start-previous_start<>current_end-current_start+1
    then raise check_violation; end if;
  if not exists(select 1 from public.google_report_mappings m join public.google_report_settings s using(workspace_id)
    where m.id=mapping and s.enabled) then return null; end if;
  select coalesce(jsonb_agg(jsonb_build_object('date',report_date,'metrics',metrics,'limited',detail_limited) order by report_date),'[]'::jsonb)
    into days from public.google_report_days where mapping_id=mapping and report_date between previous_start and current_end;
  with aggregated as (
    select d.grain,d.dimension_key,
      (array_agg(d.dimensions order by d.report_date desc))[1] as dimensions,
      jsonb_strip_nulls(jsonb_build_object(
        'spend',sum((d.metrics->>'spend')::numeric),'impressions',sum((d.metrics->>'impressions')::numeric),
        'clicks',sum((d.metrics->>'clicks')::numeric),'conversions',sum((d.metrics->>'conversions')::numeric),
        'sessions',sum((d.metrics->>'sessions')::numeric),'engagedSessions',sum((d.metrics->>'engagedSessions')::numeric),
        'keyEvents',sum((d.metrics->>'keyEvents')::numeric),'positionWeight',sum((d.metrics->>'positionWeight')::numeric)
      )) as metrics
    from public.google_report_daily_rows d
    where d.mapping_id=mapping and d.report_date between current_start and current_end
    group by d.grain,d.dimension_key
  ), ranked as (
    select a.*,row_number() over(partition by grain order by
      coalesce((metrics->>'spend')::numeric,(metrics->>'clicks')::numeric,(metrics->>'sessions')::numeric,0) desc,dimension_key) as row_number
    from aggregated a
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',encode(dimension_key,'hex'),'grain',grain,'dimensions',dimensions,'metrics',metrics)
    order by grain,row_number) filter (where row_number<=500),'[]'::jsonb),coalesce(bool_or(row_number>500),false)
  into rows,more from ranked where row_number<=501;
  select to_jsonb(t) into tags from public.google_tag_snapshots t where t.mapping_id=mapping;
  return jsonb_build_object('days',days,'rows',rows,'detailLimited',more,'tags',tags);
end
$$;

revoke all on function public.google_set_enabled(uuid,boolean),public.google_grant_statuses(uuid),
  public.google_set_mapping_sync(uuid,uuid,boolean),public.google_report_rollup(uuid,date,date,date)
  from public,anon,authenticated,service_role;
grant execute on function public.google_set_enabled(uuid,boolean),public.google_grant_statuses(uuid),
  public.google_set_mapping_sync(uuid,uuid,boolean),public.google_report_rollup(uuid,date,date,date) to authenticated;
revoke all on function public.google_read_grant(uuid,text),public.google_write_grant(uuid,uuid,text,text,timestamptz),
  public.google_mark_grant_permission(uuid,text,uuid),public.google_save_mapping(uuid,uuid,uuid,text,text,text,text,text,text,integer,integer,text,uuid),
  public.google_claim_sync(integer),public.google_prepare_sync(uuid,uuid,text,text,text),public.google_finish_sync(uuid,uuid,text,jsonb,integer)
  from public,anon,authenticated,service_role;
grant execute on function public.google_read_grant(uuid,text),public.google_write_grant(uuid,uuid,text,text,timestamptz),
  public.google_mark_grant_permission(uuid,text,uuid),public.google_save_mapping(uuid,uuid,uuid,text,text,text,text,text,text,integer,integer,text,uuid),
  public.google_claim_sync(integer),public.google_prepare_sync(uuid,uuid,text,text,text),public.google_finish_sync(uuid,uuid,text,jsonb,integer)
  to service_role;
