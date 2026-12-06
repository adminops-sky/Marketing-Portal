set local lock_timeout = '5s';

alter table private.user_events drop constraint user_events_event_group_check;
alter table private.user_events add constraint user_events_event_group_check
  check (event_group in ('sign-in','account','staff','work'));
create index user_events_happened_at_idx on private.user_events(happened_at);

create function private.capture_profile_photo_event()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into private.user_events(event_group,event_code,actor_id,subject_id)
  values ('account',case
    when new.raw_user_meta_data->>'avatar_revision' is null then 'photo_removed'
    when old.raw_user_meta_data->>'avatar_revision' is null then 'photo_added'
    else 'photo_replaced' end,auth.uid(),new.id);
  return null;
end $$;
revoke all on function private.capture_profile_photo_event() from public,anon,authenticated,service_role;
create trigger log_profile_photo after update of raw_user_meta_data on auth.users
for each row when ((old.raw_user_meta_data->>'avatar_revision') is distinct from (new.raw_user_meta_data->>'avatar_revision'))
execute function private.capture_profile_photo_event();

-- Keep event metadata only. User-entered text and listening content stay in their source tables.
create function private.capture_workspace_activity()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  wid uuid;
  subject uuid := actor;
  event_action text;
begin
  if actor is null then return null; end if;
  if tg_op='UPDATE' and old is not distinct from new then return null; end if;
  if tg_op='DELETE' then wid := old.workspace_id; else wid := new.workspace_id; end if;
  if tg_nargs=2 then
    if tg_op='DELETE' then subject := old.user_id; else subject := new.user_id; end if;
  end if;
  event_action := case tg_op when 'INSERT' then 'created' when 'UPDATE' then 'updated' else 'deleted' end;
  insert into private.user_events(event_group,event_code,actor_id,subject_id,workspace_id)
    values ('work',tg_argv[0] || '_' || event_action,actor,subject,wid);
  return null;
end $$;
revoke all on function private.capture_workspace_activity() from public,anon,authenticated,service_role;

create trigger log_workspace_project after insert or update or delete on public.projects
for each row execute function private.capture_workspace_activity('project');
create trigger log_workspace_task after insert or update or delete on public.tasks
for each row execute function private.capture_workspace_activity('task');
create trigger log_workspace_time after insert or update or delete on public.time_entries
for each row execute function private.capture_workspace_activity('time_entry','user_id');
create trigger log_workspace_client after insert or update or delete on public.time_accounts
for each row execute function private.capture_workspace_activity('client_account');
create trigger log_workspace_campaign after insert or update or delete on public.campaigns
for each row execute function private.capture_workspace_activity('campaign');
create trigger log_workspace_source after insert or update or delete on public.sources
for each row execute function private.capture_workspace_activity('listening_source');
create trigger log_workspace_signal_review after update of review_status on public.signals
for each row when (old.review_status is distinct from new.review_status)
execute function private.capture_workspace_activity('signal_review');
create trigger log_workspace_report after insert or update or delete on public.reports
for each row execute function private.capture_workspace_activity('report');
create trigger log_workspace_keywords after insert or update or delete on private.workspace_signal_keywords
for each row execute function private.capture_workspace_activity('segmentation');
create trigger log_workspace_section_level after insert or update or delete on private.workspace_member_section_levels
for each row execute function private.capture_workspace_activity('section_permissions','user_id');

create function private.prune_user_events()
returns void language sql security definer set search_path='' as $$
  delete from private.user_events where happened_at <= statement_timestamp() - interval '30 days'
$$;
revoke all on function private.prune_user_events() from public,anon,authenticated,service_role;

-- Hosted Supabase installs pg_cron in the hosted collection migration.
do $$
begin
  if exists (select 1 from pg_extension where extname='pg_cron') then
    perform cron.schedule('jupiter-user-event-retention','* * * * *','select private.prune_user_events()');
  end if;
end $$;

create or replace function private.platform_user_events(category text, person text, before_event bigint)
returns table(event_id bigint,happened_at timestamptz,event_code text,actor_email text,user_email text,same_user boolean,workspace_name text)
language plpgsql stable security definer set search_path='' as $$
declare global_access boolean:=private.is_platform_admin(); scope uuid[];
begin
  if not global_access then
    scope:=private.workspace_admin_scope();
    if cardinality(scope)=0 then raise insufficient_privilege; end if;
  end if;
  if category is null or category not in ('all','sign-in','account','staff','work') or length(coalesce(person,''))>254
    or (before_event is not null and before_event<1) then raise check_violation; end if;

  return query
  with scoped_people as (
    select m.user_id,min(m.joined_at) as joined_at
    from public.workspace_members m
    where m.workspace_id=any(scope) and not exists(
      select 1 from public.workspace_members outside_scope
      where outside_scope.user_id=m.user_id and not (outside_scope.workspace_id=any(scope))
    ) and not exists(select 1 from private.platform_administrators p where p.user_id=m.user_id)
    group by m.user_id
  )
  select e.id,e.happened_at,e.event_code,actor.email::text,subject.email::text,
    coalesce(e.actor_id=e.subject_id,false),w.name
  from private.user_events e
  left join auth.users actor on actor.id=e.actor_id
  left join auth.users subject on subject.id=e.subject_id
  left join public.workspaces w on w.id=e.workspace_id
  where (global_access or e.workspace_id=any(scope) or (
      e.workspace_id is null and exists(
        select 1 from scoped_people p where p.user_id=e.subject_id and p.joined_at<=e.happened_at
      )
    ))
    and e.happened_at > statement_timestamp() - interval '30 days'
    and (category='all' or e.event_group=category)
    and (before_event is null or e.id<before_event)
    and (coalesce(person,'')='' or strpos(lower(coalesce(subject.email::text,'')),lower(person))>0
      or strpos(lower(coalesce(actor.email::text,'')),lower(person))>0)
  order by e.id desc limit 31;
end $$;

notify pgrst,'reload schema';
