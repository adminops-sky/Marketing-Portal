alter table public.workspace_assets add column object_revision uuid;

-- Keep the public file ID stable across uploads. A replacement is uploaded under its own ID.
create table private.workspace_asset_uploads (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  asset_id uuid not null,
  actor_id uuid not null references auth.users(id) on delete cascade,
  object_name text not null check (length(object_name) between 1 and 180),
  file_format text not null check (file_format in ('jpg','png','webp','pdf')),
  byte_size integer not null check (byte_size between 1 and 3145728),
  created_at timestamptz not null default now()
);
create index workspace_asset_uploads_stale on private.workspace_asset_uploads(workspace_id,created_at);
create index workspace_asset_uploads_actor on private.workspace_asset_uploads(actor_id);

-- An object is eligible for removal only after PostgreSQL commits its replacement or deletion.
create table private.workspace_asset_cleanup (
  workspace_id uuid not null,
  object_id uuid not null,
  queued_at timestamptz not null default now(),
  primary key (workspace_id,object_id)
);
revoke all on private.workspace_asset_uploads,private.workspace_asset_cleanup
  from public,anon,authenticated,service_role;

create function private.queue_replaced_workspace_asset()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if (tg_op='DELETE' and old.state='ready')
    or (tg_op='UPDATE' and (old.object_revision is distinct from new.object_revision
      or (old.state='pending' and new.state='failed'))) then
    insert into private.workspace_asset_cleanup(workspace_id,object_id)
      values(old.workspace_id,coalesce(old.object_revision,old.id)) on conflict do nothing;
  end if;
  return null;
end $$;
revoke all on function private.queue_replaced_workspace_asset() from public,anon,authenticated,service_role;
create trigger queue_replaced_workspace_asset after update or delete on public.workspace_assets
  for each row execute function private.queue_replaced_workspace_asset();

create function private.queue_abandoned_workspace_upload()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if not exists(select 1 from public.workspace_assets a where a.workspace_id=old.workspace_id
      and a.id=old.asset_id and a.state='ready' and a.object_revision=old.id) then
    insert into private.workspace_asset_cleanup(workspace_id,object_id)
      values(old.workspace_id,old.id) on conflict do nothing;
  end if;
  return null;
end $$;
revoke all on function private.queue_abandoned_workspace_upload() from public,anon,authenticated,service_role;
create trigger queue_abandoned_workspace_upload after delete on private.workspace_asset_uploads
  for each row execute function private.queue_abandoned_workspace_upload();

create function private.reserve_workspace_asset_replacement(wid uuid,asset uuid,expected_revision uuid,
  asset_name text,asset_format text,asset_bytes integer)
returns uuid language plpgsql security definer set search_path='' as $$
declare current_revision uuid; reserved uuid;
begin
  if not private.can_edit_workspace_feature(wid,'assets')
    or coalesce(private.workspace_role(wid),'viewer') not in ('owner','admin','manager','lead')
    then raise insufficient_privilege; end if;
  select coalesce(a.object_revision,a.id) into current_revision
    from public.workspace_assets a where a.workspace_id=wid and a.id=asset and a.state='ready';
  if not found then raise no_data_found; end if;
  if current_revision is distinct from expected_revision then raise serialization_failure; end if;
  if not private.consume_budget((select auth.uid()),wid,'upload') then raise sqlstate 'PT429'; end if;
  insert into private.workspace_asset_uploads(workspace_id,asset_id,actor_id,object_name,file_format,byte_size)
    values(wid,asset,(select auth.uid()),asset_name,asset_format,asset_bytes) returning id into reserved;
  return reserved;
end $$;

create function private.finish_workspace_asset_replacement(wid uuid,asset uuid,staged uuid,expected_revision uuid,
  uploaded boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare upload private.workspace_asset_uploads%rowtype; current_revision uuid;
begin
  if not private.can_edit_workspace_feature(wid,'assets')
    or coalesce(private.workspace_role(wid),'viewer') not in ('owner','admin','manager','lead')
    then raise insufficient_privilege; end if;
  select u.* into upload from private.workspace_asset_uploads u where u.workspace_id=wid and u.id=staged
    and u.asset_id=asset and u.actor_id=(select auth.uid()) for update;
  if not found then
    if uploaded is false then return null; end if;
    raise no_data_found;
  end if;
  if uploaded is false then
    delete from private.workspace_asset_uploads where id=upload.id;
    return staged;
  end if;
  if uploaded is null then raise check_violation; end if;
  select coalesce(a.object_revision,a.id) into current_revision
    from public.workspace_assets a where a.workspace_id=wid and a.id=asset and a.state='ready' for update;
  if not found then raise no_data_found; end if;
  if current_revision is distinct from expected_revision then raise serialization_failure; end if;
  update public.workspace_assets a set object_revision=staged,object_name=upload.object_name,
    file_format=upload.file_format,byte_size=upload.byte_size where a.workspace_id=wid and a.id=asset;
  delete from private.workspace_asset_uploads where id=upload.id;
  return current_revision;
end $$;

create function private.remove_workspace_asset(wid uuid,asset uuid,expected_revision uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare current_revision uuid;
begin
  if not private.can_manage_workspace_feature(wid,'assets')
    or coalesce(private.workspace_role(wid),'viewer') not in ('owner','admin','manager','lead')
    then raise insufficient_privilege; end if;
  select coalesce(a.object_revision,a.id) into current_revision
    from public.workspace_assets a where a.workspace_id=wid and a.id=asset and a.state='ready' for update;
  if not found then raise no_data_found; end if;
  if current_revision is distinct from expected_revision then raise serialization_failure; end if;
  if not private.consume_budget((select auth.uid()),wid,'mutation') then raise sqlstate 'PT429'; end if;
  delete from public.workspace_assets where workspace_id=wid and id=asset;
  return current_revision;
end $$;

create function public.reserve_workspace_asset_replacement(wid uuid,asset uuid,expected_revision uuid,
  asset_name text,asset_format text,asset_bytes integer)
returns uuid language sql security invoker set search_path='' as $$
  select private.reserve_workspace_asset_replacement(wid,asset,expected_revision,asset_name,asset_format,asset_bytes)
$$;

create function public.finish_workspace_asset_replacement(wid uuid,asset uuid,staged uuid,expected_revision uuid,
  uploaded boolean)
returns uuid language sql security invoker set search_path='' as $$
  select private.finish_workspace_asset_replacement(wid,asset,staged,expected_revision,uploaded)
$$;

create function public.remove_workspace_asset(wid uuid,asset uuid,expected_revision uuid)
returns uuid language sql security invoker set search_path='' as $$
  select private.remove_workspace_asset(wid,asset,expected_revision)
$$;

create function public.workspace_asset_cleanup(wid uuid,completed uuid[])
returns uuid[] language plpgsql security definer set search_path='' as $$
begin
  delete from private.workspace_asset_cleanup q where q.workspace_id=wid and q.object_id=any(completed);
  delete from private.workspace_asset_uploads u where u.workspace_id=wid and u.created_at<now()-interval '15 minutes';

  update public.workspace_assets set state='failed'
    where workspace_id=wid and state='pending' and created_at<now()-interval '15 minutes';

  return array(select q.object_id from private.workspace_asset_cleanup q where q.workspace_id=wid
    order by q.queued_at,q.object_id limit 12);
end $$;

revoke all on function public.reserve_workspace_asset_replacement(uuid,uuid,uuid,text,text,integer),
  public.finish_workspace_asset_replacement(uuid,uuid,uuid,uuid,boolean),
  public.remove_workspace_asset(uuid,uuid,uuid),public.workspace_asset_cleanup(uuid,uuid[]),
  private.reserve_workspace_asset_replacement(uuid,uuid,uuid,text,text,integer),
  private.finish_workspace_asset_replacement(uuid,uuid,uuid,uuid,boolean),
  private.remove_workspace_asset(uuid,uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.reserve_workspace_asset_replacement(uuid,uuid,uuid,text,text,integer),
  public.finish_workspace_asset_replacement(uuid,uuid,uuid,uuid,boolean),
  public.remove_workspace_asset(uuid,uuid,uuid),private.reserve_workspace_asset_replacement(uuid,uuid,uuid,text,text,integer),
  private.finish_workspace_asset_replacement(uuid,uuid,uuid,uuid,boolean),
  private.remove_workspace_asset(uuid,uuid,uuid) to authenticated;
grant execute on function public.workspace_asset_cleanup(uuid,uuid[]) to service_role;

create function private.delete_time_account(wid uuid,account uuid,confirmation text)
returns void language plpgsql security definer set search_path='' as $$
declare account_name text;
begin
  if not private.can_manage_workspace_feature(wid,'accounts') or not private.can_manage_time_accounts(wid)
    then raise insufficient_privilege; end if;
  select a.name into account_name from public.time_accounts a where a.workspace_id=wid and a.id=account for update;
  if not found then raise no_data_found; end if;
  if account_name is distinct from confirmation then raise check_violation; end if;
  if not private.consume_budget((select auth.uid()),wid,'mutation') then raise sqlstate 'PT429'; end if;
  delete from public.time_accounts where workspace_id=wid and id=account;
end $$;

create function private.delete_time_account_group(wid uuid,group_code text,confirmation text)
returns void language plpgsql security definer set search_path='' as $$
declare group_name text;
begin
  if not private.can_manage_workspace_feature(wid,'accounts')
    or private.workspace_role(wid) is distinct from 'owner' then raise insufficient_privilege; end if;
  select g.name into group_name from public.time_account_groups g where g.workspace_id=wid and g.code=group_code for update;
  if not found then raise no_data_found; end if;
  if group_name is distinct from confirmation then raise check_violation; end if;
  if not private.consume_budget((select auth.uid()),wid,'mutation') then raise sqlstate 'PT429'; end if;
  delete from public.time_account_groups where workspace_id=wid and code=group_code;
end $$;

create function public.delete_time_account(wid uuid,account uuid,confirmation text)
returns void language sql security invoker set search_path='' as $$
  select private.delete_time_account(wid,account,confirmation)
$$;

create function public.delete_time_account_group(wid uuid,group_code text,confirmation text)
returns void language sql security invoker set search_path='' as $$
  select private.delete_time_account_group(wid,group_code,confirmation)
$$;

revoke all on function public.delete_time_account(uuid,uuid,text),public.delete_time_account_group(uuid,text,text),
  private.delete_time_account(uuid,uuid,text),private.delete_time_account_group(uuid,text,text)
  from public,anon,authenticated,service_role;
grant execute on function public.delete_time_account(uuid,uuid,text),public.delete_time_account_group(uuid,text,text),
  private.delete_time_account(uuid,uuid,text),private.delete_time_account_group(uuid,text,text) to authenticated;
