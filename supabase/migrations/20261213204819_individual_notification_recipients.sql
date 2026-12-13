set local lock_timeout='5s';

alter table private.portal_notification_events add column recipient_scoped boolean not null default false;
alter table private.portal_notification_events alter column recipient_scoped set default true;

create table private.portal_notification_recipients (
  event_id bigint not null references private.portal_notification_events(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  primary key(event_id,user_id)
);
create index portal_notification_recipient_history on private.portal_notification_recipients(user_id,event_id desc);
alter table private.portal_notification_recipients enable row level security;
revoke all on private.portal_notification_recipients from public,anon,authenticated,service_role;

create function private.capture_notification_recipients()
returns trigger language plpgsql security definer set search_path='' as $$
declare feature text;
begin
  feature:=case new.area
    when 'task' then 'tasks' when 'project' then 'projects' when 'campaign' then 'campaigns'
    when 'source' then 'listening' when 'signal' then 'listening' when 'collection' then 'listening'
    when 'report' then 'reports' when 'report_draft' then 'reports' when 'file' then 'assets'
    when 'time' then 'time' when 'client' then 'accounts' when 'segmentation' then 'listening'
    when 'integration' then 'integrations' when 'staff' then 'staff'
    when 'permissions' then 'staff' when 'invitation' then 'staff' end;

  insert into private.portal_notification_recipients(event_id,user_id)
  select new.id,eligible.id from (
    select u.id from auth.users u
    where u.id=new.subject_id and new.invitation_email is null and (new.area<>'time' or new.action<>'submitted' or new.detail_code in ('target','shortfall'))
    union
    select t.created_by from public.tasks t
    where new.area='task' and new.action not in ('assigned','created','removed')
      and t.workspace_id=new.workspace_id and t.id=new.resource_id
    union
    select m.user_id from public.workspace_members m
    where m.workspace_id=new.workspace_id and m.joined_at<=new.happened_at
      and private.account_is_approved(m.user_id)
      and (feature is null or private.workspace_feature_for(new.workspace_id,m.user_id,feature))
      and case
        when new.area='time' then new.action='submitted' and coalesce(new.detail_code,'') not in ('target','shortfall') and exists(
          select 1 from public.workspace_members author
          where author.workspace_id=m.workspace_id and author.user_id=new.subject_id
            and ((m.role in ('owner','md') and author.role='head')
              or (m.role='head' and m.department_code=author.department_code and author.role in ('member','analyst','lead','manager')))
        )
        when new.area in ('workspace','invitation','staff','permissions') then m.role in ('owner','admin')
        when new.area in ('account','task') or (new.area='report' and new.action='assigned') then false
        when new.area='integration' and new.detail_code in ('google_failed','google_recovered') then m.role in ('owner','admin')
        else true
      end
    union
    select a.user_id from private.platform_administrators a
    where a.granted_at<=new.happened_at and private.account_is_approved(a.user_id)
      and case when new.area='account' then new.action='requested'
        when new.area='time' then new.action='submitted' and coalesce(new.detail_code,'') not in ('target','shortfall')
        when new.area='task' or (new.area='report' and new.action='assigned') then false
        else new.workspace_id is not null end
  ) eligible where eligible.id is distinct from new.actor_id
  on conflict do nothing;
  return null;
end $$;
revoke all on function private.capture_notification_recipients() from public,anon,authenticated,service_role;
create trigger capture_notification_recipients after insert on private.portal_notification_events
  for each row when(new.recipient_scoped) execute function private.capture_notification_recipients();

create or replace function private.portal_notification_visible(event private.portal_notification_events, viewer uuid, verified_email text,
  approved boolean, platform boolean)
returns boolean language plpgsql stable set search_path='' as $$
declare
  role_name text;
  feature_name text;
begin
  if exists(select 1 from private.inbox_preferences p where p.viewer=portal_notification_visible.viewer and event.area=any(p.muted)) then return false; end if;
  if event.actor_id=viewer or exists(select 1 from auth.users u where u.id=viewer and
    (u.deleted_at is not null or u.banned_until>statement_timestamp())) then return false; end if;

  if not (event.area='invitation' and event.invitation_email is not null and event.invitation_email=coalesce(verified_email,'')) then
    if event.recipient_scoped then
      if not exists(select 1 from private.portal_notification_recipients r where r.event_id=event.id and r.user_id=viewer)
        then return false; end if;
    elsif event.subject_id is distinct from viewer and not exists(
      select 1 from public.workspace_members m where m.workspace_id=event.workspace_id
        and m.user_id=viewer and m.joined_at<=event.happened_at
    ) and not (platform and exists(
      select 1 from private.platform_administrators a where a.user_id=viewer and a.granted_at<=event.happened_at
    )) then return false;
    end if;
  end if;

  if event.area='account' then
    return (platform or event.subject_id=viewer) is true;
  end if;
  if event.area='invitation' and event.invitation_email=verified_email and exists(
    select 1 from private.workspace_invites i where i.workspace_id=event.workspace_id and lower(i.email)=verified_email
      and i.consumed_at is null and i.expires_at>statement_timestamp()
  ) then return true; end if;
  if not approved then return false; end if;

  select m.role into role_name from public.workspace_members m where m.workspace_id=event.workspace_id and m.user_id=viewer;
  if platform and event.workspace_id is not null then role_name:='owner'; end if;
  if role_name is null then return false; end if;
  if event.area='workspace' then return role_name in ('owner','admin'); end if;
  if event.area in ('staff','permissions') and event.subject_id=viewer then return true; end if;
  if event.area in ('invitation','staff','permissions') then
    return role_name in ('owner','admin') and private.can_use_workspace_feature(event.workspace_id,'staff') is true;
  end if;

  feature_name:=case event.area
    when 'task' then 'tasks' when 'project' then 'projects' when 'campaign' then 'campaigns'
    when 'source' then 'listening' when 'signal' then 'listening' when 'collection' then 'listening'
    when 'report' then 'reports' when 'report_draft' then 'reports' when 'file' then 'assets'
    when 'time' then 'time' when 'client' then 'accounts' when 'segmentation' then 'listening'
    when 'integration' then 'integrations' end;
  if feature_name is null or private.can_use_workspace_feature(event.workspace_id,feature_name) is not true then return false; end if;

  if event.area='time' and event.detail_code in ('target','shortfall') then
    return (event.subject_id=viewer or private.can_plan_hours(event.workspace_id,event.subject_id)) is true;
  end if;
  if event.area='integration' and event.detail_code in ('google_failed','google_recovered') then
    return role_name in ('owner','admin');
  end if;
  if event.area='report' and event.action='assigned' then
    return event.subject_id=viewer and exists(
      select 1 from private.report_review_assignments a where a.report_id=event.resource_id
        and a.workspace_id=event.workspace_id and a.reviewer=viewer and a.notification_event_id=event.id
    ) and private.can_review_saved_report(event.workspace_id,event.resource_id)
      and private.report_draft_update_allowed(event.workspace_id,viewer);
  end if;
  if event.area='task' then
    return exists(
      select 1 from public.tasks t where t.workspace_id=event.workspace_id and t.id=event.resource_id
        and (t.assignee=viewer or t.created_by=viewer
          or platform or (role_name in ('owner','admin','md','head','manager','lead')
            and t.assignee in (select private.workspace_reporting_members(event.workspace_id))))
        and (private.can_see_task(event.workspace_id,t.assignee,t.created_by)
          or private.can_read_report_assignment(event.workspace_id,t.assignee))
    ) or (event.action='removed' and event.subject_id=viewer) is true;
  end if;
  if event.area='time' then
    return (event.subject_id=viewer or (role_name in ('owner','md','head')
      and event.subject_id in (select private.workspace_reporting_members(event.workspace_id)))) is true;
  end if;
  if event.area='collection' then
    return (event.subject_id=viewer or role_name in ('owner','admin','md','head','manager','analyst')) is true;
  end if;
  if event.area='client' then
    return private.can_manage_time_accounts(event.workspace_id) is true or exists(
      select 1 from public.time_account_assignments a where a.workspace_id=event.workspace_id
        and a.account_id=event.resource_id and a.user_id=viewer);
  end if;
  if event.area='report_draft' then
    return (event.subject_id=viewer or role_name in ('owner','admin','md','manager','analyst')) is true;
  end if;
  if event.area in ('integration','segmentation') then return role_name in ('owner','admin','manager','analyst'); end if;
  return true;
end $$;
