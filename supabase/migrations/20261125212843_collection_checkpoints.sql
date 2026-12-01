alter table public.sources add column continuation_available boolean not null default false;
alter table public.sync_runs add column resume_collection boolean not null default false;

create table private.collection_checkpoints (
  source_id uuid primary key references public.sources(id) on delete cascade,
  cursor_value text not null check (length(cursor_value) between 1 and 4096),
  updated_at timestamptz not null default now()
);

create table private.collection_leases (
  workspace_id uuid primary key references public.workspaces(id) on delete cascade,
  expires_at timestamptz not null
);
create function public.renew_collection_lease(wid uuid)
returns void language sql security definer set search_path='' as $$
  insert into private.collection_leases(workspace_id,expires_at) values(wid,now()+interval '90 seconds')
    on conflict(workspace_id) do update set expires_at=excluded.expires_at;
$$;

create function public.collection_ready(wid uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select private.workspace_role(wid) is not null and exists (
    select 1 from private.collection_leases where workspace_id=wid and expires_at>now()
  )
$$;

create function public.queue_source_page(wid uuid, sid uuid, use_checkpoint boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare src public.sources; rid uuid;
begin
  if coalesce(private.workspace_role(wid),'viewer') not in ('owner','admin') then raise insufficient_privilege; end if;
  if not exists(select 1 from private.collection_leases where workspace_id=wid and expires_at>now()) then
    raise object_not_in_prerequisite_state using message='No active collector';
  end if;
  select * into src from public.sources where workspace_id=wid and id=sid and provider='scrapecreators' and eligibility='approved' for update;
  if not found then raise check_violation; end if;
  if use_checkpoint and not exists(select 1 from private.collection_checkpoints where source_id=sid) then raise check_violation; end if;
  select id into rid from public.sync_runs where source_id=sid and state in ('queued','running');
  if found then return rid; end if;
  insert into public.sync_runs(workspace_id,project_id,source_id,requested_by,resume_collection)
    values(wid,src.project_id,sid,auth.uid(),use_checkpoint) returning id into rid;
  return rid;
end $$;

create function public.claim_collection_page(wid uuid)
returns table(run_id uuid,platform text,reference text,resuming boolean,cursor_value text)
language plpgsql security definer set search_path='' as $$
begin
  if not exists(select 1 from private.collection_leases where workspace_id=wid and expires_at>now()) then return; end if;
  return query select claimed.run_id,claimed.platform,claimed.reference,j.resume_collection,
    case when j.resume_collection then c.cursor_value end
  from public.claim_collection(wid) claimed
  join public.sync_runs j on j.id=claimed.run_id
  left join private.collection_checkpoints c on c.source_id=j.source_id;
end $$;

create function public.finish_collection_page(rid uuid, result text, charged integer, evidence jsonb, continuation text)
returns integer language plpgsql security definer set search_path='' as $$
declare run public.sync_runs; saved int;
begin
  select * into run from public.sync_runs where id=rid and state='running' for update;
  if not found then raise no_data_found; end if;
  perform 1 from public.sources where id=run.source_id for no key update;
  perform 1 from public.workspace_members where workspace_id=run.workspace_id and user_id=run.requested_by for share;
  saved := public.finish_collection(rid,result,charged,evidence);
  if exists(select 1 from public.sync_runs where id=rid and state in ('complete','partial')) then
    if continuation is null then
      delete from private.collection_checkpoints where source_id=run.source_id;
    else
      insert into private.collection_checkpoints(source_id,cursor_value) values (run.source_id,continuation)
        on conflict(source_id) do update set cursor_value=excluded.cursor_value,updated_at=now();
    end if;
    update public.sources set continuation_available=continuation is not null where id=run.source_id;
  end if;
  return saved;
end $$;

revoke execute on function public.queue_source(uuid,uuid) from authenticated;
revoke execute on function public.renew_collection_lease(uuid),public.collection_ready(uuid),public.queue_source_page(uuid,uuid,boolean),public.claim_collection_page(uuid),
public.finish_collection_page(uuid,text,integer,jsonb,text) from public,anon,authenticated;
grant execute on function public.collection_ready(uuid),public.queue_source_page(uuid,uuid,boolean) to authenticated;
grant execute on function public.renew_collection_lease(uuid),public.claim_collection_page(uuid), public.finish_collection_page(uuid,text,integer,jsonb,text) to service_role;
