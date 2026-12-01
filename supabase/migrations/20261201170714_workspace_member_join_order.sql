alter table public.workspace_members add column joined_at timestamptz;

-- Older memberships may predate staff auditing. Use the latest eligible invite
-- acceptance when available, with account and workspace creation as lower bounds.
with staff_additions as (
  select workspace_id,subject_id,max(happened_at) as joined_at
  from private.user_events
  where event_group='staff' and event_code='staff_added'
  group by workspace_id,subject_id
), accepted_invites as (
  select workspace_id,email,max(consumed_at) as joined_at
  from private.workspace_invites
  where consumed_at is not null
  group by workspace_id,email
), join_dates as (
  select m.workspace_id,m.user_id,coalesce(
    added.joined_at,greatest(invite.joined_at,u.created_at,w.created_at)
  ) as joined_at
  from public.workspace_members m
  join auth.users u on u.id=m.user_id
  join public.workspaces w on w.id=m.workspace_id
  left join staff_additions added on added.workspace_id=m.workspace_id and added.subject_id=m.user_id
  left join accepted_invites invite on invite.workspace_id=m.workspace_id and invite.email=lower(u.email)
)
update public.workspace_members m set joined_at=d.joined_at
from join_dates d where m.workspace_id=d.workspace_id and m.user_id=d.user_id;

alter table public.workspace_members
  alter column joined_at set default now(),
  alter column joined_at set not null;

create function private.staff_roster(wid uuid)
returns table(member_id uuid,email text,member_role text,department_code text,display_name text,job_title text,
  avatar_revision text,joined_at timestamptz)
language plpgsql stable security definer set search_path='' as $$
begin
  if coalesce(private.personnel_role(wid),'') not in ('owner','admin') then raise insufficient_privilege; end if;
  return query
    select m.user_id,u.email::text,m.role,m.department_code,
      coalesce(nullif(m.display_name,''),left(u.raw_user_meta_data->>'display_name',80),''),
      coalesce(nullif(m.job_title,''),left(u.raw_user_meta_data->>'job_title',100),''),
      case when u.raw_user_meta_data->>'avatar_revision' ~ '^[a-fA-F0-9-]{36}$'
        then u.raw_user_meta_data->>'avatar_revision' end,
      m.joined_at
    from public.workspace_members m join auth.users u on u.id=m.user_id
    where m.workspace_id=wid;
end $$;

create or replace function private.staff_directory(wid uuid)
returns table(member_id uuid,email text,member_role text,department_code text,display_name text,job_title text,avatar_revision text)
language sql stable security definer set search_path='' as $$
  select r.member_id,r.email,r.member_role,r.department_code,r.display_name,r.job_title,r.avatar_revision
  from private.staff_roster(wid) r
$$;

create function public.staff_roster(wid uuid)
returns table(member_id uuid,email text,member_role text,department_code text,display_name text,job_title text,
  avatar_revision text,joined_at timestamptz)
language sql stable security invoker set search_path='' as $$
  select * from private.staff_roster(wid)
$$;

revoke all on function private.staff_roster(uuid),public.staff_roster(uuid) from public,anon,authenticated,service_role;
grant execute on function private.staff_roster(uuid),public.staff_roster(uuid) to authenticated;

notify pgrst,'reload schema';
