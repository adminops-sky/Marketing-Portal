set local lock_timeout = '5s';

create table private.platform_user_log_removals (
  viewer_id uuid not null references auth.users(id) on delete cascade,
  event_id bigint not null references private.user_events(id) on delete cascade,
  primary key (viewer_id,event_id)
);
create index platform_user_log_removals_event_idx on private.platform_user_log_removals(event_id);
alter table private.platform_user_log_removals enable row level security;
revoke all on private.platform_user_log_removals from public,anon,authenticated,service_role;

-- NULL represents platform-wide access. An empty scope is denied.
create function private.platform_user_log_scope()
returns uuid[] language plpgsql stable security invoker set search_path='' as $$
declare scope uuid[];
begin
  if auth.uid() is null or private.oauth_client() is not null or private.current_account_is_approved() is not true
    then raise insufficient_privilege; end if;
  if private.is_platform_admin() then return null; end if;
  scope := private.workspace_admin_scope();
  if coalesce(cardinality(scope),0)=0 then raise insufficient_privilege; end if;
  return scope;
end $$;

create function private.platform_user_log_event_in_scope(wid uuid, subject uuid, event_at timestamptz, scope uuid[])
returns boolean language sql stable security invoker set search_path='' as $$
  select case
    when scope is null then true
    when wid is not null then wid=any(scope)
    else exists(
      select 1 from public.workspace_members m
      where m.user_id=subject and m.workspace_id=any(scope) and m.joined_at<=event_at
    ) and not exists(
      select 1 from public.workspace_members m where m.user_id=subject and not (m.workspace_id=any(scope))
    ) and not exists(select 1 from private.platform_administrators p where p.user_id=subject)
  end
$$;

create function private.platform_user_log_view(category text, person text, before_event bigint, removed boolean)
returns table(event_id bigint,happened_at timestamptz,event_code text,actor_email text,user_email text,same_user boolean,workspace_name text)
language plpgsql stable security definer set search_path='' as $$
declare viewer uuid := auth.uid(); scope uuid[] := private.platform_user_log_scope();
begin
  if category is null or category not in ('all','sign-in','account','staff','work') or length(coalesce(person,''))>254
    or (before_event is not null and before_event<1) then raise check_violation; end if;

  return query
  select e.id,e.happened_at,e.event_code,actor.email::text,subject.email::text,
    coalesce(e.actor_id=e.subject_id,false),w.name
  from private.user_events e
  left join auth.users actor on actor.id=e.actor_id
  left join auth.users subject on subject.id=e.subject_id
  left join public.workspaces w on w.id=e.workspace_id
  where e.happened_at > statement_timestamp() - interval '30 days'
    and (category='all' or e.event_group=category)
    and (before_event is null or e.id<before_event)
    and private.platform_user_log_event_in_scope(e.workspace_id,e.subject_id,e.happened_at,scope)
    and (removed is null or removed=exists(
      select 1 from private.platform_user_log_removals h where h.viewer_id=viewer and h.event_id=e.id))
    and (coalesce(person,'')='' or strpos(lower(coalesce(subject.email::text,'')),lower(person))>0
      or strpos(lower(coalesce(actor.email::text,'')),lower(person))>0)
  order by e.id desc limit 31;
end $$;

create function private.set_platform_user_log_visibility(target_event bigint, next_removed boolean)
returns bigint language plpgsql security definer set search_path='' as $$
declare
  viewer uuid := auth.uid();
  scope uuid[] := private.platform_user_log_scope();
  cutoff timestamptz := statement_timestamp() - interval '30 days';
  changed bigint;
begin
  if next_removed is null or (target_event is not null and target_event<1) then raise check_violation; end if;
  if target_event is null and not private.is_platform_admin() then raise insufficient_privilege; end if;
  if target_event is not null and not exists(
    select 1 from private.user_events e
    where e.id=target_event and e.happened_at>cutoff
      and private.platform_user_log_event_in_scope(e.workspace_id,e.subject_id,e.happened_at,scope)
  ) then raise insufficient_privilege; end if;
  if not private.consume_budget(viewer,'00000000-0000-0000-0000-000000000000','mutation') then raise sqlstate 'PT429'; end if;

  if next_removed then
    insert into private.platform_user_log_removals(viewer_id,event_id)
    select viewer,e.id
    from private.user_events e
    where e.happened_at>cutoff and (target_event is null or e.id=target_event)
      and private.platform_user_log_event_in_scope(e.workspace_id,e.subject_id,e.happened_at,scope)
    on conflict do nothing;
  else
    delete from private.platform_user_log_removals h using private.user_events e
    where h.viewer_id=viewer and e.id=h.event_id and e.happened_at>cutoff
      and (target_event is null or e.id=target_event)
      and private.platform_user_log_event_in_scope(e.workspace_id,e.subject_id,e.happened_at,scope);
  end if;

  get diagnostics changed = row_count;
  return changed;
end $$;

-- Keep the previous reader available while application releases roll forward or back.
create or replace function private.platform_user_events(category text, person text, before_event bigint)
returns table(event_id bigint,happened_at timestamptz,event_code text,actor_email text,user_email text,same_user boolean,workspace_name text)
language sql stable security definer set search_path='' as $$
  select * from private.platform_user_log_view(category,person,before_event,null)
$$;

create function public.platform_user_log_view(category text, person text, before_event bigint, removed boolean)
returns table(event_id bigint,happened_at timestamptz,event_code text,actor_email text,user_email text,same_user boolean,workspace_name text)
language sql stable security invoker set search_path='' as $$
  select * from private.platform_user_log_view(category,person,before_event,coalesce(removed,false))
$$;

create function public.set_platform_user_log_visibility(target_event bigint,next_removed boolean)
returns bigint language sql security invoker set search_path='' as $$
  select private.set_platform_user_log_visibility(target_event,next_removed)
$$;

revoke all on function private.platform_user_log_scope(),private.platform_user_log_event_in_scope(uuid,uuid,timestamptz,uuid[]),
  private.platform_user_log_view(text,text,bigint,boolean),public.platform_user_log_view(text,text,bigint,boolean),
  private.set_platform_user_log_visibility(bigint,boolean),public.set_platform_user_log_visibility(bigint,boolean),
  private.platform_user_events(text,text,bigint) from public,anon,authenticated,service_role;
grant execute on function private.platform_user_log_view(text,text,bigint,boolean),public.platform_user_log_view(text,text,bigint,boolean),
  private.set_platform_user_log_visibility(bigint,boolean),public.set_platform_user_log_visibility(bigint,boolean),
  private.platform_user_events(text,text,bigint) to authenticated;

notify pgrst,'reload schema';
