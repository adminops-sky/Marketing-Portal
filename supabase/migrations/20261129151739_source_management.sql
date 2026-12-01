create function private.update_listening_source(wid uuid, sid uuid, label text, target_reference text, purpose text, brand text)
returns void language plpgsql security definer set search_path='' as $$
declare item public.sources; review_again boolean;
begin
  if not private.can_edit_workspace_feature(wid,'listening')
    or coalesce(private.workspace_role(wid),'') not in ('owner','admin') then raise insufficient_privilege; end if;
  if label is null or target_reference is null or purpose is null or brand is null then raise check_violation; end if;
  if not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429'; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,17));

  select * into strict item from public.sources where workspace_id=wid and id=sid for update;
  review_again:=(item.reference,item.listening_purpose) is distinct from (target_reference,purpose);
  if target_reference is distinct from item.reference and (
    exists(select 1 from public.signals where source_id=sid)
    or exists(select 1 from public.sync_runs where source_id=sid)
  ) then raise sqlstate 'PT409' using message='Collected sources cannot change public references'; end if;
  if review_again and exists(select 1 from public.sync_runs where source_id=sid and state in ('queued','running')) then
    raise sqlstate 'PT409' using message='A collection run still uses this source';
  end if;

  update public.sources set name=trim(label), reference=target_reference, listening_purpose=purpose, brand_name=trim(brand),
    eligibility=case when review_again and eligibility<>'disabled' then 'review_required' else eligibility end,
    rights_note=case when review_again then null else rights_note end,
    scheduled_by=case when review_again then null else scheduled_by end,
    next_collection_at=case when review_again then null else next_collection_at end,
    continuation_available=case when review_again then false else continuation_available end
  where workspace_id=wid and id=sid;

  if review_again then delete from private.collection_checkpoints where source_id=sid; end if;
end $$;

create function private.delete_listening_source(wid uuid, sid uuid, confirmation text)
returns void language plpgsql security definer set search_path='' as $$
declare item public.sources;
begin
  if not private.can_manage_workspace_feature(wid,'listening')
    or coalesce(private.workspace_role(wid),'') not in ('owner','admin') then raise insufficient_privilege; end if;
  if not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429'; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,17));

  select * into strict item from public.sources where workspace_id=wid and id=sid for update;
  if item.name is distinct from confirmation then raise check_violation; end if;
  if exists(select 1 from public.signals where source_id=sid)
    or exists(select 1 from public.sync_runs where source_id=sid) then
    raise foreign_key_violation using message='Source has collected evidence or collection history';
  end if;
  delete from public.sources where workspace_id=wid and id=sid;
end $$;

create function public.update_listening_source(wid uuid, sid uuid, label text, target_reference text, purpose text, brand text)
returns void language sql security invoker set search_path='' as $$
  select private.update_listening_source(wid,sid,label,target_reference,purpose,brand)
$$;

create function public.delete_listening_source(wid uuid, sid uuid, confirmation text)
returns void language sql security invoker set search_path='' as $$
  select private.delete_listening_source(wid,sid,confirmation)
$$;

revoke all on function private.update_listening_source(uuid,uuid,text,text,text,text),private.delete_listening_source(uuid,uuid,text),
  public.update_listening_source(uuid,uuid,text,text,text,text),public.delete_listening_source(uuid,uuid,text)
  from public,anon,authenticated,service_role;
grant execute on function private.update_listening_source(uuid,uuid,text,text,text,text),private.delete_listening_source(uuid,uuid,text),
  public.update_listening_source(uuid,uuid,text,text,text,text),public.delete_listening_source(uuid,uuid,text) to authenticated;
