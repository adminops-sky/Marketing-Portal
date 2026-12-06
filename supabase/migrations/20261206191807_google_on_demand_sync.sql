set local lock_timeout = '5s';

create function private.google_claim_due_sync(batch_size integer, target_mapping uuid)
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
    where (target_mapping is null or m.id=target_mapping)
      and m.sync_enabled and m.next_due_at<=clock_timestamp() and (m.lease_until is null or m.lease_until<=clock_timestamp())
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

revoke all on function private.google_claim_due_sync(integer,uuid) from public,anon,authenticated,service_role;

create or replace function public.google_claim_sync(batch_size integer)
returns jsonb language sql security definer set search_path='' as $$
  select private.google_claim_due_sync(batch_size,null)
$$;

create function public.google_claim_client_sync(wid uuid, actor uuid, client uuid, source_name text, mapping uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if not coalesce(private.google_admin_for(wid,actor),false)
    or not coalesce(private.workspace_feature_for(wid,actor,'accounts'),false)
    or not exists (
      select 1 from public.google_report_mappings m join public.time_accounts a
        on a.workspace_id=m.workspace_id and a.id=m.client_id
      where m.workspace_id=wid and m.client_id=client and m.source=source_name and m.id=mapping
        and a.archived_at is null
    ) then raise insufficient_privilege; end if;
  if not private.consume_budget(actor,wid,'queue') then raise sqlstate 'PT429'; end if;
  return private.google_claim_due_sync(1,mapping);
end
$$;
revoke all on function public.google_claim_client_sync(uuid,uuid,uuid,text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.google_claim_client_sync(uuid,uuid,uuid,text,uuid) to service_role;
