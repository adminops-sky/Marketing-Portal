set local lock_timeout = '5s';

create table private.portal_notification_events (
  id bigint generated always as identity primary key,
  happened_at timestamptz not null default clock_timestamp(),
  workspace_id uuid references public.workspaces(id) on delete cascade,
  area text not null,
  action text not null,
  actor_id uuid,
  subject_id uuid,
  resource_id uuid,
  invitation_email text
);
create index portal_notification_recent on private.portal_notification_events(happened_at);
create index portal_notification_workspace on private.portal_notification_events(workspace_id,id desc);
create index portal_notification_recipient on private.portal_notification_events(subject_id,id desc) where subject_id is not null;
create index portal_notification_invitee on private.portal_notification_events(invitation_email,id desc) where invitation_email is not null;
create table private.portal_notification_reads (
  user_id uuid not null references auth.users(id) on delete cascade,
  event_id bigint not null references private.portal_notification_events(id) on delete cascade,
  primary key (user_id,event_id)
);
create index portal_notification_reads_event on private.portal_notification_reads(event_id);
alter table private.portal_notification_events enable row level security;
alter table private.portal_notification_reads enable row level security;
revoke all on private.portal_notification_events,private.portal_notification_reads from public,anon,authenticated,service_role;

create function private.capture_portal_notification() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  row_data jsonb;
  event_area text:=tg_argv[0];
  event_action text:=case tg_op when 'INSERT' then 'created' when 'DELETE' then 'removed' else 'updated' end;
  wid uuid;
  subject uuid;
  item uuid;
  invitee text;
begin
  if tg_op='UPDATE' and old is not distinct from new then return null; end if;
  row_data:=case when tg_op='DELETE' then to_jsonb(old) else to_jsonb(new) end;
  wid:=(row_data->>'workspace_id')::uuid;
  item:=(row_data->>'id')::uuid;

  case event_area
    when 'task' then
      subject:=(row_data->>'assignee')::uuid;
      if tg_op='UPDATE' and old.assignee is distinct from new.assignee then event_action:='assigned';
      elsif tg_op='UPDATE' and old.status is distinct from new.status then event_action:='status';
      end if;
    when 'time' then
      if tg_op='DELETE' or row_data->>'state'<>'stopped' then return null; end if;
      subject:=(row_data->>'user_id')::uuid;
      if tg_op='UPDATE' and old.review_status is distinct from new.review_status then
        event_action:=new.review_status;
      elsif tg_op='INSERT' or old.state is distinct from new.state then event_action:='submitted';
      else return null;
      end if;
    when 'collection' then
      if row_data->>'finished_at' is null or (tg_op='UPDATE' and old.finished_at is not null) then return null; end if;
      event_action:=case when row_data->>'state'='succeeded' then 'completed' else 'finished' end;
      subject:=(row_data->>'requested_by')::uuid;
    when 'invitation' then
      invitee:=lower(row_data->>'email');
      if tg_op='UPDATE' then
        if old.consumed_at is not null or new.consumed_at is null then return null; end if;
        event_action:='accepted';
        invitee:=null;
      end if;
    when 'account' then
      subject:=(row_data->>'user_id')::uuid;
      if tg_op='UPDATE' and old.approved_at is not distinct from new.approved_at then return null; end if;
      event_action:=case when row_data->>'approved_at' is null then 'requested' else 'approved' end;
    when 'workspace' then
      wid:=item;
    when 'staff' then
      subject:=(row_data->>'user_id')::uuid;
    when 'permissions' then
      subject:=(row_data->>'user_id')::uuid;
    when 'report_draft' then
      select r.workspace_id into wid from public.reports r where r.id=(row_data->>'report_id')::uuid;
      subject:=(row_data->>'requested_by')::uuid;
    else null;
  end case;

  if (wid is null and event_area<>'account')
    or (wid is not null and not exists(select 1 from public.workspaces w where w.id=wid)) then return null; end if;

  insert into private.portal_notification_events(workspace_id,area,action,actor_id,subject_id,resource_id,invitation_email)
  values(wid,event_area,event_action,auth.uid(),subject,item,invitee);
  return null;
end $$;
revoke all on function private.capture_portal_notification() from public,anon,authenticated,service_role;

create trigger notify_workspace_task after insert or update of assignee,status,title,due_on,priority,review_rating,review_note or delete
on public.tasks for each row execute function private.capture_portal_notification('task');
create trigger notify_workspace_project after insert or update or delete on public.projects
for each row execute function private.capture_portal_notification('project');
create trigger notify_workspace_campaign after insert or update of name,status,starts_on,ends_on,objective or delete on public.campaigns
for each row execute function private.capture_portal_notification('campaign');
create trigger notify_workspace_source after insert or update of name,eligibility,schedule_saved_at or delete on public.sources
for each row execute function private.capture_portal_notification('source');
create trigger notify_workspace_signal_review after update of review_status on public.signals
for each row when (old.review_status is distinct from new.review_status)
execute function private.capture_portal_notification('signal');
create trigger notify_workspace_collection after insert or update of finished_at on public.sync_runs
for each row execute function private.capture_portal_notification('collection');
create trigger notify_workspace_report after insert or update or delete on public.reports
for each row execute function private.capture_portal_notification('report');
create trigger notify_workspace_report_draft after insert or update of state on public.report_drafts
for each row execute function private.capture_portal_notification('report_draft');
create trigger notify_workspace_file after insert or update of object_name,object_revision or delete on public.workspace_assets
for each row execute function private.capture_portal_notification('file');
create trigger notify_workspace_client after insert or update of name,account_group,archived_at or delete on public.time_accounts
for each row execute function private.capture_portal_notification('client');
create trigger notify_workspace_time after insert or update of state,review_status on public.time_entries
for each row execute function private.capture_portal_notification('time');
create trigger notify_workspace_invitation after insert or update of consumed_at on private.workspace_invites
for each row execute function private.capture_portal_notification('invitation');
create trigger notify_workspace_staff after insert or update of role,department_code,access_level,custom_role_id or delete on public.workspace_members
for each row execute function private.capture_portal_notification('staff');
create trigger notify_workspace_reporting after insert or update of reports_to,monthly_hours on private.workspace_staff_settings
for each row execute function private.capture_portal_notification('permissions');
create trigger notify_workspace_permissions after insert or update or delete on private.workspace_member_section_levels
for each row execute function private.capture_portal_notification('permissions');
create trigger notify_workspace_keyword_rules after insert or update or delete on private.workspace_signal_keywords
for each row execute function private.capture_portal_notification('segmentation');
create trigger notify_workspace_sentiments after insert or update or delete on private.workspace_signal_sentiments
for each row execute function private.capture_portal_notification('segmentation');
create trigger notify_workspace_post_categories after insert or update or delete on private.competitor_classifications
for each row execute function private.capture_portal_notification('segmentation');
create trigger notify_workspace_provider after insert or update or delete on private.workspace_provider_credentials
for each row execute function private.capture_portal_notification('integration');
create trigger notify_workspace_created after insert or update of name on public.workspaces
for each row execute function private.capture_portal_notification('workspace');
create trigger notify_portal_account after insert or update of approved_at on private.account_approvals
for each row execute function private.capture_portal_notification('account');

-- Resolve audiences at read time so a former role or membership cannot reveal an old notification.
create function private.portal_notification_visible(event private.portal_notification_events, viewer uuid, verified_email text,
  approved boolean, platform boolean)
returns boolean language plpgsql stable set search_path='' as $$
declare
  role_name text;
  feature_name text;
begin
  if event.actor_id=viewer then return false; end if;
  if event.area='account' then
    return (platform or event.subject_id=viewer) is true;
  end if;
  if event.area='invitation' and event.invitation_email=verified_email and exists(
    select 1 from private.workspace_invites i where i.workspace_id=event.workspace_id and lower(i.email)=verified_email
      and i.consumed_at is null and i.expires_at>statement_timestamp()
  ) then return true; end if;
  if not approved then return false; end if;

  select m.role into role_name from public.workspace_members m where m.workspace_id=event.workspace_id and m.user_id=viewer;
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

  if event.area='task' then
    return exists(
      select 1 from public.tasks t where t.workspace_id=event.workspace_id and t.id=event.resource_id
        and (t.assignee=viewer or t.created_by=viewer
          or (role_name in ('owner','admin','md','head','manager','lead')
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
revoke all on function private.portal_notification_visible(private.portal_notification_events,uuid,text,boolean,boolean)
from public,anon,authenticated,service_role;

create function private.portal_notification_candidates(viewer uuid)
returns setof private.portal_notification_events language sql stable set search_path='' as $$
  select e.* from private.portal_notification_events e
  where e.happened_at >= statement_timestamp()-interval '30 days'
    and (e.workspace_id in (select m.workspace_id from public.workspace_members m where m.user_id=viewer)
      or (e.area='account' and (e.subject_id=viewer or private.is_platform_admin()))
      or e.invitation_email=(select lower(u.email) from auth.users u where u.id=viewer and u.email_confirmed_at is not null))
$$;
revoke all on function private.portal_notification_candidates(uuid) from public,anon,authenticated,service_role;

create function private.portal_notification_inbox(include_items boolean,before_event bigint)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  viewer uuid:=auth.uid();
  verified_email text;
  approved boolean;
  platform boolean;
  unread integer;
  items jsonb:='[]';
begin
  if viewer is null or private.oauth_client() is not null then raise insufficient_privilege; end if;
  select lower(u.email) into verified_email from auth.users u where u.id=viewer and u.email_confirmed_at is not null;
  approved:=private.current_account_is_approved() is true;
  platform:=approved and private.is_platform_admin() is true;
  select count(*) into unread from (
    select 1 from private.portal_notification_candidates(viewer) e where
      not exists(select 1 from private.portal_notification_reads r where r.user_id=viewer and r.event_id=e.id)
      and private.portal_notification_visible(e,viewer,verified_email,approved,platform)
    order by e.id desc limit 100
  ) pending;

  if include_items then
    select coalesce(jsonb_agg(jsonb_build_object('id',e.id::text,'when',e.happened_at,'workspace',e.workspace_id,
      'workspaceName',w.name,'area',e.area,'action',e.action,'read',r.event_id is not null,'task',t.title,
      'invited',(e.invitation_email is not null and e.invitation_email=verified_email) is true,
      'personal',e.subject_id=viewer is true,
      'staffView',case when e.area in ('staff','permissions','invitation') then exists(
        select 1 from public.workspace_members m where m.workspace_id=e.workspace_id and m.user_id=viewer
          and m.role in ('owner','admin') and private.can_use_workspace_feature(e.workspace_id,'staff')) else false end)
      order by e.id desc),'[]'::jsonb)
    into items
    from (select candidate.* from private.portal_notification_candidates(viewer) candidate
      where (before_event is null or candidate.id<before_event)
        and private.portal_notification_visible(candidate,viewer,verified_email,approved,platform)
      order by candidate.id desc limit 21) e
    left join public.workspaces w on w.id=e.workspace_id
    left join private.portal_notification_reads r on r.user_id=viewer and r.event_id=e.id
    left join public.tasks t on e.area='task' and t.workspace_id=e.workspace_id and t.id=e.resource_id;
  end if;
  return jsonb_build_object('unread',unread,'items',items);
end $$;

create function private.mark_portal_notification_read(target bigint,through_event bigint)
returns void language plpgsql security definer set search_path='' as $$
declare
  viewer uuid:=auth.uid();
  verified_email text;
  approved boolean;
  platform boolean;
begin
  if viewer is null or private.oauth_client() is not null then raise insufficient_privilege; end if;
  if (target is null)=(through_event is null) then raise invalid_parameter_value; end if;
  select lower(u.email) into verified_email from auth.users u where u.id=viewer and u.email_confirmed_at is not null;
  approved:=private.current_account_is_approved() is true;
  platform:=approved and private.is_platform_admin() is true;
  insert into private.portal_notification_reads(user_id,event_id)
    select viewer,e.id from private.portal_notification_candidates(viewer) e
    where (e.id=target or e.id<=through_event)
      and not exists(select 1 from private.portal_notification_reads r where r.user_id=viewer and r.event_id=e.id)
      and private.portal_notification_visible(e,viewer,verified_email,approved,platform)
    on conflict do nothing;
end $$;

create function public.portal_notification_inbox(include_items boolean,before_event bigint)
returns jsonb language sql stable security invoker set search_path='' as $$
  select private.portal_notification_inbox(include_items,before_event)
$$;
create function public.mark_portal_notification_read(target bigint,through_event bigint)
returns void language sql security invoker set search_path='' as $$
  select private.mark_portal_notification_read(target,through_event)
$$;
revoke all on function private.portal_notification_inbox(boolean,bigint),public.portal_notification_inbox(boolean,bigint),
  private.mark_portal_notification_read(bigint,bigint),public.mark_portal_notification_read(bigint,bigint)
from public,anon,authenticated,service_role;
grant execute on function private.portal_notification_inbox(boolean,bigint),public.portal_notification_inbox(boolean,bigint),
  private.mark_portal_notification_read(bigint,bigint),public.mark_portal_notification_read(bigint,bigint) to authenticated;

create function private.prune_portal_notifications() returns void
language sql security definer set search_path='' as $$
  delete from private.portal_notification_events where happened_at<statement_timestamp()-interval '30 days'
$$;
revoke all on function private.prune_portal_notifications() from public,anon,authenticated,service_role;
do $schedule$
begin
  if exists(select 1 from pg_extension where extname='pg_cron') then
    perform cron.schedule('jupiter-notification-retention','23 2 * * *','select private.prune_portal_notifications()');
  end if;
end $schedule$;

notify pgrst,'reload schema';
