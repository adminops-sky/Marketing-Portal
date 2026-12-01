create function public.collection_provider_status(wid uuid)
returns table(provider text,configured boolean,schedule_ready boolean,retry_at timestamptz)
language sql stable security definer set search_path='' as $$
  select options.name,c.secret_id is not null,
    c.secret_id is not null and private.has_collection_lease(wid,options.name),
    case when l.retry_after_at>now() then l.retry_after_at end
  from (values ('scrapecreators'),('creatorcrawl')) options(name)
  left join private.workspace_provider_credentials c on c.workspace_id=wid and c.provider=options.name
  left join private.collection_leases l on l.workspace_id=wid and l.provider=options.name
  where private.can_use_workspace_feature(wid,'listening')
$$;

create function public.queue_web_collection(wid uuid,sid uuid,parent_id uuid,use_checkpoint boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare src public.sources; pending public.sync_runs; rid uuid;
begin
  if not private.can_edit_workspace_feature(wid,'listening') or not private.can_open_listening(wid)
    or coalesce(private.workspace_role(wid),'') not in ('owner','admin') then raise insufficient_privilege; end if;
  if use_checkpoint is null or (parent_id is not null and use_checkpoint) then raise check_violation; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,17));
  select * into src from public.sources s
    where s.workspace_id=wid and (s.id=sid or (sid is null and parent_id is not null and s.id=(
      select p.source_id from public.signals p where p.id=parent_id and p.workspace_id=wid
    ))) and s.provider in ('scrapecreators','creatorcrawl') and s.eligibility='approved' for update;
  if not found then raise check_violation; end if;
  if parent_id is not null and not exists (select 1 from public.signals p
    where p.workspace_id=wid and p.source_id=src.id and p.id=parent_id and p.evidence_kind='post'
      and p.url is not null and p.dismissed_at is null) then raise check_violation; end if;
  if not exists(select 1 from private.workspace_provider_credentials c where c.workspace_id=wid and c.provider=src.provider)
    then raise object_not_in_prerequisite_state; end if;
  if exists(select 1 from private.collection_leases l where l.workspace_id=wid and l.provider=src.provider
    and l.retry_after_at>now()) then raise sqlstate 'P1005'; end if;
  if not private.has_monthly_collection_budget(wid,src.time_account_id,false)
    then raise sqlstate 'P1004'; end if;

  update public.sync_runs r set state='failed',finished_at=now()
  where r.workspace_id=wid and r.source_id=src.id and (
    (r.state='running' and r.started_at<now()-interval '3 minutes')
    or (r.state='queued' and r.created_at<now()-interval '1 hour')
  );
  select * into pending from public.sync_runs r where r.source_id=src.id and r.state in ('queued','running');
  if found then
    if pending.parent_signal_id is not distinct from parent_id and pending.resume_collection=use_checkpoint then
      if pending.state='queued' then
        update public.sync_runs r set scheduled=false,requested_by=auth.uid() where r.id=pending.id;
      end if;
      return pending.id;
    end if;
    raise sqlstate 'P1003';
  end if;
  if use_checkpoint and not exists(select 1 from private.collection_checkpoints c where c.source_id=src.id)
    then raise check_violation; end if;
  if not private.has_collection_budget(wid,src.provider,true) then raise sqlstate 'P1001'; end if;
  insert into public.sync_runs(workspace_id,project_id,source_id,parent_signal_id,requested_by,resume_collection)
    values(wid,src.project_id,src.id,parent_id,auth.uid(),use_checkpoint) returning id into rid;
  return rid;
end $$;

create function public.claim_web_collection_page(wid uuid,target_id uuid)
returns table(run_id uuid,platform text,reference text,resuming boolean,cursor_value text,
  parent_signal_id uuid,parent_url text,provider text,api_key text)
language plpgsql security definer set search_path='' as $$
declare provider_name text; credential text;
begin
  perform pg_advisory_xact_lock(hashtextextended(wid::text,17));
  select s.provider into provider_name
  from public.sync_runs r join public.sources s on s.id=r.source_id
  where r.workspace_id=wid and r.id=target_id and r.state='queued'
    and not r.scheduled and private.workspace_feature_write_for(wid,r.requested_by,'listening');
  if not found then return; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text||provider_name,43));
  credential:=public.worker_collection_provider_key(wid,provider_name);
  if credential is null or exists(select 1 from private.collection_leases l
    where l.workspace_id=wid and l.provider=provider_name and l.retry_after_at>now()) then return; end if;

  -- Store provider backoff for on-demand requests without advertising a live scheduler.
  insert into private.collection_leases(workspace_id,provider,expires_at)
    values(wid,provider_name,now()) on conflict do nothing;
  return query
    select n.run_id,n.platform,n.reference,r.resume_collection,
      case when r.resume_collection then c.cursor_value end,r.parent_signal_id,p.url,provider_name,credential
    from private.claim_budgeted_collection(wid,provider_name,false,true,target_id) n
    join public.sync_runs r on r.id=n.run_id
    left join public.signals p on p.id=r.parent_signal_id and p.source_id=r.source_id
    left join private.collection_checkpoints c on c.source_id=r.source_id;
end $$;

revoke all on function public.collection_provider_status(uuid),public.queue_web_collection(uuid,uuid,uuid,boolean),
  public.claim_web_collection_page(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.collection_provider_status(uuid),public.queue_web_collection(uuid,uuid,uuid,boolean) to authenticated;
grant execute on function public.claim_web_collection_page(uuid,uuid) to service_role;
