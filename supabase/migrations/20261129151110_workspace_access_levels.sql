alter table public.workspace_members
  add column access_level text not null default 'full',
  add constraint workspace_members_access_level_check
    check (access_level in ('view','editor','full') and (role<>'owner' or access_level='full'));

create function private.workspace_feature_write_for(wid uuid, actor uuid, feature_name text)
returns boolean language sql stable security definer set search_path='' as $$
  select private.workspace_feature_for(wid,actor,feature_name) and exists (
    select 1 from public.workspace_members m
    where m.workspace_id=wid and m.user_id=actor and m.access_level<>'view'
  )
$$;

create function private.can_edit_workspace_feature(wid uuid, feature_name text)
returns boolean language sql stable security definer set search_path='' as $$
  select private.oauth_client() is null and private.workspace_feature_write_for(wid,(select auth.uid()),feature_name)
$$;

create function private.can_manage_workspace_feature(wid uuid, feature_name text)
returns boolean language sql stable security definer set search_path='' as $$
  select private.can_edit_workspace_feature(wid,feature_name) and exists (
    select 1 from public.workspace_members m
    where m.workspace_id=wid and m.user_id=(select auth.uid()) and m.access_level='full'
  )
$$;

create function private.enforce_workspace_access_level()
returns trigger language plpgsql security definer set search_path='' as $$
declare actor uuid:=(select auth.uid()); wid uuid; actor_level text;
begin
  if actor is not null then
    if tg_table_name='workspaces' then
      if tg_op<>'INSERT' then wid:=old.id; end if;
    elsif tg_table_name='report_drafts' then
      select r.workspace_id into wid from public.reports r
      where r.id=case when tg_op='INSERT' then new.report_id else old.report_id end;
    elsif tg_table_name='time_entry_notes' then
      select e.workspace_id into wid from public.time_entries e
      where e.id=case when tg_op='INSERT' then new.entry_id else old.entry_id end;
    elsif tg_op='INSERT' then
      wid:=new.workspace_id;
    else
      wid:=old.workspace_id;
    end if;

    select m.access_level into actor_level from public.workspace_members m
    where m.workspace_id=wid and m.user_id=actor;
    -- Existing policies authorize bootstrap, invite acceptance, and worker writes.
    if actor_level='view' or (actor_level='editor' and
      (tg_argv[0]='full' or (tg_op='DELETE' and tg_argv[0]<>'association'))) then
      raise insufficient_privilege using message='Workspace access level does not allow this change';
    end if;
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;

do $$
declare target record;
begin
  for target in select * from (values
    ('public.workspaces','full'),
    ('public.workspace_members','full'),
    ('public.workspace_departments','full'),
    ('public.projects','editor'),
    ('public.tasks','editor'),
    ('public.campaigns','editor'),
    ('public.reports','editor'),
    ('public.report_drafts','editor'),
    ('public.sources','editor'),
    ('public.signals','editor'),
    ('public.sync_runs','editor'),
    ('public.meta_portfolios','full'),
    ('public.time_accounts','editor'),
    ('public.time_account_groups','full'),
    ('public.time_account_assignments','association'),
    ('public.time_entries','editor'),
    ('public.time_entry_notes','editor'),
    ('public.workspace_assets','editor'),
    ('private.workspace_feature_overrides','full'),
    ('private.workspace_invites','full'),
    ('private.workspace_provider_credentials','full'),
    ('private.workspace_meta_credentials','full'),
    ('private.workspace_signal_keywords','full'),
    ('private.workspace_staff_settings','full'),
    ('private.collection_credit_limits','full')
  ) as coverage(relation_name,required_level)
  loop
    execute format('create trigger enforce_workspace_access_level before insert or update or delete on %s
      for each row execute function private.enforce_workspace_access_level(%L)',target.relation_name,target.required_level);
  end loop;
end $$;

create function public.set_workspace_access_level(wid uuid, member uuid, requested_level text)
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid:=(select auth.uid()); stopped_at timestamptz;
begin
  if not private.can_manage_workspace_feature(wid,'staff') or private.workspace_role(wid) is distinct from 'owner'
    or member is null or member=actor then raise insufficient_privilege; end if;
  if requested_level is null or requested_level not in ('view','editor','full') then raise check_violation; end if;

  perform pg_advisory_xact_lock(hashtextextended(wid::text,38));
  if requested_level='view' then
    perform pg_advisory_xact_lock(hashtextextended(member::text,5));
  end if;
  perform 1 from public.workspace_members m where m.workspace_id=wid and m.user_id in (actor,member)
    order by m.user_id for update;
  if private.workspace_role(wid) is distinct from 'owner' then raise insufficient_privilege; end if;
  if not private.consume_budget(actor,wid,'mutation') then raise sqlstate 'PT429'; end if;
  update public.workspace_members m set access_level=requested_level
    where m.workspace_id=wid and m.user_id=member and m.role<>'owner';
  if not found then raise insufficient_privilege; end if;

  if requested_level='view' then
    stopped_at:=clock_timestamp();
    update public.time_entries e set
      elapsed_seconds=e.elapsed_seconds + coalesce(greatest(0,floor(extract(epoch from stopped_at-e.resumed_at)))::integer,0),
      resumed_at=null,ended_at=greatest(stopped_at,e.started_at),state='stopped'
    where e.workspace_id=wid and e.user_id=member and e.state in ('running','paused');
  end if;
end $$;

revoke all on function private.workspace_feature_write_for(uuid,uuid,text),
  private.enforce_workspace_access_level() from public,anon,authenticated,service_role;
revoke all on function private.can_edit_workspace_feature(uuid,text),private.can_manage_workspace_feature(uuid,text),
  public.set_workspace_access_level(uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function private.can_edit_workspace_feature(uuid,text),private.can_manage_workspace_feature(uuid,text),
  public.set_workspace_access_level(uuid,uuid,text) to authenticated;
