set local lock_timeout = '5s';

create table private.portal_notification_topic_settings (
  workspace_id uuid primary key references public.workspaces(id) on delete cascade,
  enabled boolean not null default false
);

create table private.portal_notification_topics (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references private.portal_notification_topic_settings(workspace_id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  enabled boolean not null default true,
  mappings text[] not null check (cardinality(mappings) between 1 and 64),
  default_key text,
  revision integer not null default 1 check (revision > 0),
  archived_at timestamptz,
  unique(workspace_id,default_key)
);
create unique index portal_notification_topic_name on private.portal_notification_topics(workspace_id,lower(name))
  where archived_at is null;
alter table private.portal_notification_topic_settings enable row level security;
alter table private.portal_notification_topics enable row level security;
revoke all on private.portal_notification_topic_settings,private.portal_notification_topics
  from public,anon,authenticated,service_role;

alter table private.portal_notification_events add column topic_labels text[];

-- Each action has an existing event producer and an existing visibility and routing rule.
create function private.portal_notification_topic_catalog()
returns table(area text,label text,actions text[]) language sql immutable set search_path='' as $$
  values
    ('workspace','Workspace',array['created','updated']),
    ('task','Task',array['created','updated','removed','assigned','status']),
    ('project','Project',array['created','updated','removed']),
    ('campaign','Campaign',array['created','updated','removed']),
    ('source','Listening source',array['created','updated','removed']),
    ('signal','Signal review',array['updated']),
    ('collection','Collection run',array['completed','finished']),
    ('report','Report',array['created','updated','removed']),
    ('report_draft','Report draft',array['created','updated']),
    ('file','Workspace file',array['created','updated','removed']),
    ('time','Time entry',array['submitted','pending','approved','returned']),
    ('client','Client account',array['created','updated','removed']),
    ('invitation','Workspace invitation',array['created','accepted']),
    ('staff','Workspace membership',array['created','updated','removed']),
    ('permissions','Workspace permissions',array['created','updated','removed']),
    ('segmentation','Segmentation settings',array['created','updated','removed']),
    ('integration','Integration settings',array['created','updated','removed'])
$$;

create function private.portal_notification_manage_topics(wid uuid)
returns boolean language sql stable set search_path='' as $$
  select auth.uid() is not null and private.oauth_client() is null
    and private.current_account_is_approved() is true
    and private.workspace_role(wid) in ('owner','admin')
    and private.can_manage_workspace_feature(wid,'staff') is true
$$;

create function private.portal_notification_validate_mappings(selected text[])
returns void language plpgsql stable set search_path='' as $$
begin
  if selected is null or cardinality(selected) not between 1 and 64 or exists(
    select 1 from unnest(selected) as requested(mapping)
    where not exists(
      select 1 from private.portal_notification_topic_catalog() c
      cross join unnest(c.actions) as supported(action)
      where requested.mapping=c.area||':'||supported.action
    )
  ) then raise invalid_parameter_value using message='Select supported notification events.'; end if;
end $$;

create function private.snapshot_portal_notification_topics() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.area='account' or new.workspace_id is null then return new; end if;
  if not exists(select 1 from private.portal_notification_topic_settings s
    where s.workspace_id=new.workspace_id and s.enabled) then return new; end if;

  -- Null retains unconfigured routing. An empty array records a suppressed event for previews.
  select coalesce(array_agg(t.name order by lower(t.name),t.id),array[]::text[]) into new.topic_labels
  from private.portal_notification_topics t
  where t.workspace_id=new.workspace_id and t.archived_at is null and t.enabled
    and (new.area||':'||new.action)=any(t.mappings);
  return new;
end $$;
create trigger snapshot_portal_notification_topics before insert on private.portal_notification_events
  for each row execute function private.snapshot_portal_notification_topics();

create function private.portal_notification_topic_settings(wid uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if private.portal_notification_manage_topics(wid) is not true then raise insufficient_privilege; end if;
  return jsonb_build_object(
    'enabled',coalesce((select s.enabled from private.portal_notification_topic_settings s where s.workspace_id=wid),false),
    'catalog',(select jsonb_agg(to_jsonb(c) order by c.label) from private.portal_notification_topic_catalog() c),
    'topics',coalesce((
      select jsonb_agg(jsonb_build_object('id',t.id,'name',t.name,'enabled',t.enabled,
        'mappings',t.mappings,'defaultKey',t.default_key,'revision',t.revision)
        order by t.default_key is null,lower(t.name),t.id)
      from private.portal_notification_topics t where t.workspace_id=wid and t.archived_at is null
    ),'[]'::jsonb));
end $$;

create function private.change_portal_notification_topic(
  wid uuid,operation text,topic_id uuid,expected_revision integer,topic_name text,topic_enabled boolean,selected_mappings text[]
) returns uuid language plpgsql security definer set search_path='' as $$
declare
  changed_id uuid;
  clean_name text:=btrim(topic_name);
begin
  perform pg_advisory_xact_lock(hashtextextended(wid::text,1852));
  if private.portal_notification_manage_topics(wid) is not true then raise insufficient_privilege; end if;

  if operation='enable' then
    insert into private.portal_notification_topic_settings(workspace_id,enabled) values(wid,true)
      on conflict(workspace_id) do nothing;
    if found then
      insert into private.portal_notification_topics(workspace_id,name,mappings,default_key)
      select wid,c.label,array(select c.area||':'||action from unnest(c.actions) action),c.area
      from private.portal_notification_topic_catalog() c;
    else
      update private.portal_notification_topic_settings set enabled=true where workspace_id=wid;
    end if;
    return null;
  end if;
  if operation='pause' then
    update private.portal_notification_topic_settings set enabled=false where workspace_id=wid;
    return null;
  end if;
  if not exists(select 1 from private.portal_notification_topic_settings s where s.workspace_id=wid)
    then raise invalid_parameter_value using message='Enable notification topics first.'; end if;

  if operation='save' then
    if clean_name is null or char_length(clean_name) not between 1 and 80 or topic_enabled is null
      then raise invalid_parameter_value using message='Enter a topic name.'; end if;
    perform private.portal_notification_validate_mappings(selected_mappings);
    if topic_id is null then
      if (select count(*) from private.portal_notification_topics t
          where t.workspace_id=wid and t.archived_at is null)>=60
        then raise check_violation using message='This workspace already has 60 topics.'; end if;
      insert into private.portal_notification_topics(workspace_id,name,enabled,mappings)
      values(wid,clean_name,topic_enabled,array(select distinct unnest(selected_mappings)))
      returning id into changed_id;
    else
      update private.portal_notification_topics t set
        name=clean_name,enabled=topic_enabled,mappings=array(select distinct unnest(selected_mappings)),revision=t.revision+1
      where t.id=topic_id and t.workspace_id=wid and t.archived_at is null and t.revision=expected_revision
      returning t.id into changed_id;
    end if;
  elsif operation='archive' then
    update private.portal_notification_topics t set archived_at=statement_timestamp(),enabled=false,revision=t.revision+1
    where t.id=topic_id and t.workspace_id=wid and t.archived_at is null and t.revision=expected_revision
    returning t.id into changed_id;
  else
    raise invalid_parameter_value;
  end if;
  if changed_id is null then raise serialization_failure using message='This topic changed. Refresh and try again.'; end if;
  return changed_id;
end $$;

create function private.preview_portal_notification_topic(wid uuid,selected_mappings text[])
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  viewer uuid:=auth.uid();
  verified_email text;
  platform boolean:=private.is_platform_admin() is true;
begin
  if private.portal_notification_manage_topics(wid) is not true then raise insufficient_privilege; end if;
  perform private.portal_notification_validate_mappings(selected_mappings);
  select lower(u.email) into verified_email from auth.users u where u.id=viewer and u.email_confirmed_at is not null;

  return (select coalesce(jsonb_agg(jsonb_build_object(
    'id',e.id::text,'area',e.area,'action',e.action,'when',e.happened_at) order by e.id desc),'[]'::jsonb)
    from (
      select candidate.id,candidate.area,candidate.action,candidate.happened_at
      from private.portal_notification_events candidate
      where candidate.workspace_id=wid and candidate.happened_at>=statement_timestamp()-interval '30 days'
        and (candidate.area||':'||candidate.action)=any(selected_mappings)
        and private.portal_notification_visible(candidate,viewer,verified_email,true,platform)
      order by candidate.id desc limit 8
    ) e);
end $$;

create function public.portal_notification_topic_settings(wid uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
  select private.portal_notification_topic_settings(wid)
$$;
create function public.change_portal_notification_topic(
  wid uuid,operation text,topic_id uuid,expected_revision integer,topic_name text,topic_enabled boolean,selected_mappings text[]
) returns uuid language sql security invoker set search_path='' as $$
  select private.change_portal_notification_topic(wid,operation,topic_id,expected_revision,topic_name,topic_enabled,selected_mappings)
$$;
create function public.preview_portal_notification_topic(wid uuid,selected_mappings text[])
returns jsonb language sql stable security invoker set search_path='' as $$
  select private.preview_portal_notification_topic(wid,selected_mappings)
$$;

revoke all on function private.portal_notification_topic_catalog(),private.portal_notification_manage_topics(uuid),
  private.portal_notification_validate_mappings(text[]),private.snapshot_portal_notification_topics()
  from public,anon,authenticated,service_role;
revoke all on function private.portal_notification_topic_settings(uuid),public.portal_notification_topic_settings(uuid),
  private.change_portal_notification_topic(uuid,text,uuid,integer,text,boolean,text[]),
  public.change_portal_notification_topic(uuid,text,uuid,integer,text,boolean,text[]),
  private.preview_portal_notification_topic(uuid,text[]),public.preview_portal_notification_topic(uuid,text[])
  from public,anon,authenticated,service_role;
grant execute on function private.portal_notification_topic_settings(uuid),public.portal_notification_topic_settings(uuid),
  private.change_portal_notification_topic(uuid,text,uuid,integer,text,boolean,text[]),
  public.change_portal_notification_topic(uuid,text,uuid,integer,text,boolean,text[]),
  private.preview_portal_notification_topic(uuid,text[]),public.preview_portal_notification_topic(uuid,text[]) to authenticated;

notify pgrst,'reload schema';
