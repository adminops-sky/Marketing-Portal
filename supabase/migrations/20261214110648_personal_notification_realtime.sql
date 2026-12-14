set local lock_timeout = '5s';

-- One opaque row per viewer. Notification contents stay in the authorized inbox RPC.
create table public.portal_notification_wakeups (
  viewer uuid primary key references auth.users(id) on delete cascade,
  changed_at timestamptz not null
);
alter table public.portal_notification_wakeups enable row level security;
revoke all on public.portal_notification_wakeups from public,anon,authenticated,service_role;
grant select on public.portal_notification_wakeups to authenticated;
create policy require_approved_account on public.portal_notification_wakeups as restrictive for select to authenticated
  using ((select private.current_account_is_approved()));
create function private.notification_session_active()
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from auth.sessions s
    where s.id=(case when (auth.jwt()->>'session_id') ~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'
      then (auth.jwt()->>'session_id')::uuid end)
      and s.user_id=(select auth.uid()) and s.oauth_client_id is null
      and (s.not_after is null or s.not_after>statement_timestamp()))
$$;
revoke all on function private.notification_session_active() from public,anon,authenticated,service_role;
grant execute on function private.notification_session_active() to authenticated;
create policy personal_wakeups on public.portal_notification_wakeups for select to authenticated
  using (viewer=(select auth.uid()) and (select private.oauth_client()) is null and (select private.notification_session_active()));

create function private.wake_notification_recipients()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into public.portal_notification_wakeups(viewer,changed_at)
  select distinct r.user_id,statement_timestamp() from new_recipients r order by r.user_id
  on conflict(viewer) do update set changed_at=excluded.changed_at;
  return null;
end $$;
revoke all on function private.wake_notification_recipients() from public,anon,authenticated,service_role;
create trigger wake_notification_recipients after insert on private.portal_notification_recipients
  referencing new table as new_recipients for each statement execute function private.wake_notification_recipients();

do $$ begin
  if exists(select 1 from pg_publication where pubname='supabase_realtime') then
    alter publication supabase_realtime add table public.portal_notification_wakeups;
  end if;
end $$;
