-- A submission's review check already requires current Time access and the
-- authenticated reviewer relationship. Skip the duplicate feature lookup.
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
    -- Legacy membership proves neither an administrator role nor eligibility at event time.
    -- Keep directly addressed history. Never manufacture recipients from today's permissions.
    elsif event.subject_id is distinct from viewer then return false;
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

  if event.area='time' and event.action='submitted' and coalesce(event.detail_code,'') not in ('target','shortfall') then
    return private.can_review_time(event.workspace_id,event.subject_id) is true;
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
    return event.subject_id=viewer;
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
