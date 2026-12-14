set local lock_timeout = '5s';

create or replace function private.google_claim_due_sync(batch_size integer, target_mapping uuid)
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
      and m.sync_enabled and (target_mapping is not null or m.status<>'permission')
      and (m.next_due_at<=clock_timestamp() or (target_mapping is not null and m.status='permission')) and (m.lease_until is null or m.lease_until<=clock_timestamp())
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
