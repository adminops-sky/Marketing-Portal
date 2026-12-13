begin;
set local lock_timeout='5s';

create table private.inbox_preferences (
  viewer uuid primary key references auth.users(id) on delete cascade,
  muted text[] not null
);
alter table private.inbox_preferences enable row level security;
revoke all on private.inbox_preferences from public,anon,authenticated,service_role;

create function public.notification_preferences(muted_areas text[])
returns text[] language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null or private.oauth_client() is not null then raise insufficient_privilege; end if;
  if muted_areas is not null then
    if cardinality(muted_areas)>18 or not (muted_areas <@ array['workspace','task','project','campaign','source',
      'signal','collection','report','report_draft','file','time','client','invitation','staff','segmentation','integration'])
      then raise invalid_parameter_value; end if;
    insert into private.inbox_preferences values(auth.uid(),muted_areas)
      on conflict(viewer) do update set muted=excluded.muted;
  end if;
  return coalesce((select muted from private.inbox_preferences where viewer=auth.uid()),'{}');
end $$;
revoke all on function public.notification_preferences(text[]) from public,anon,service_role;
grant execute on function public.notification_preferences(text[]) to authenticated;

-- Keep the existing topic mappings, with a more specific message for the inbox.
alter table private.portal_notification_events add column detail_code text,add column event_day date;
create unique index inbox_scheduled_reminder on private.portal_notification_events
  (workspace_id,resource_id,subject_id,detail_code,event_day) where detail_code in ('due','overdue','shortfall');

create function private.describe_task_event() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.action='status' and new.detail_code is null then
    select status into new.detail_code from public.tasks where id=new.resource_id and workspace_id=new.workspace_id
      and status in ('review','approved','changes');
  elsif new.action='created' and new.subject_id is not null then new.detail_code:='assigned';
  end if;
  return new;
end $$;
create trigger inbox_task_detail before insert on private.portal_notification_events
  for each row when (new.area='task') execute function private.describe_task_event();

create function private.notify_weekly_target() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if tg_op='UPDATE' and (old.hours,old.working_days) is not distinct from (new.hours,new.working_days) then return null; end if;
  insert into private.portal_notification_events(workspace_id,area,action,actor_id,subject_id,detail_code,event_day)
    values(new.workspace_id,'time','submitted',new.assigned_by,new.user_id,'target',new.week_start);
  return null;
end $$;
create trigger inbox_target after insert or update on private.weekly_hour_targets
  for each row execute function private.notify_weekly_target();

create function private.notify_google_sync() returns trigger language plpgsql security definer set search_path='' as $$
declare failures text[]:=array['permission','failed','delayed'];
begin
  if (new.status=any(failures) and not old.status=any(failures))
    or (new.status='ready' and old.status=any(failures)) then
    insert into private.portal_notification_events(workspace_id,area,action,resource_id,detail_code)
      values(new.workspace_id,'integration','updated',new.id,
        case when new.status='ready' then 'google_recovered' else 'google_failed' end);
  end if;
  return null;
end $$;
create trigger inbox_google after update of status on public.google_report_mappings
  for each row execute function private.notify_google_sync();

create function private.inbox_reminders()
returns void language plpgsql security definer set search_path='' as $$
declare today date:=(statement_timestamp() at time zone 'Africa/Cairo')::date;
  last_week date:=today-extract(dow from today)::int-7;
begin
  insert into private.portal_notification_events(workspace_id,area,action,subject_id,resource_id,detail_code,event_day)
    select t.workspace_id,'task','status',t.assignee,t.id,case when t.due_on=today then 'due' else 'overdue' end,t.due_on
    from public.tasks t where t.assignee is not null and t.due_on between today-1 and today
      and t.status not in ('cancelled','approved','done')
    on conflict do nothing;

  insert into private.portal_notification_events(workspace_id,area,action,subject_id,resource_id,detail_code,event_day)
    select t.workspace_id,'time','submitted',t.user_id,t.user_id,'shortfall',last_week
    from private.weekly_hour_targets t where t.week_start=last_week and t.hours*3600>coalesce((
      select sum(e.elapsed_seconds) from public.time_entries e where e.workspace_id=t.workspace_id and e.user_id=t.user_id
      and e.state='stopped' and e.started_at>=last_week::timestamp at time zone 'Africa/Cairo'
      and e.started_at<(last_week+7)::timestamp at time zone 'Africa/Cairo'),0)
    on conflict do nothing;
end $$;
revoke all on function private.inbox_reminders(),private.notify_google_sync(),private.notify_weekly_target(),
  private.describe_task_event() from public,anon,authenticated,service_role;
do $$ begin
  if exists(select 1 from pg_extension where extname='pg_cron') then
    perform cron.schedule('portal-inbox-reminders','0 6 * * *','select private.inbox_reminders()');
  end if;
end $$;

create or replace function private.portal_notification_visible(event private.portal_notification_events, viewer uuid, verified_email text,
  approved boolean, platform boolean)
returns boolean language plpgsql stable set search_path='' as $$
declare
  role_name text;
  feature_name text;
begin
  if exists(select 1 from private.inbox_preferences p where p.viewer=portal_notification_visible.viewer and event.area=any(p.muted)) then return false; end if;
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

create or replace function private.portal_notification_feed(mode text,before_event bigint,read_filter text,area_filter text,
  start_at timestamptz,end_at timestamptz)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  viewer uuid:=auth.uid();
  verified_email text;
  approved boolean;
  platform boolean;
  unread bigint;
  newest_unread bigint;
  items jsonb:='[]';
  max_item_id bigint:=case when before_event is not null then before_event-1 end;
begin
  if viewer is null or private.oauth_client() is not null then raise insufficient_privilege; end if;
  if mode is null or mode not in ('count','bell','history') or before_event<1
    or read_filter is null or read_filter not in ('all','unread','read')
    or (start_at is not null and end_at is not null and start_at>=end_at) then raise invalid_parameter_value; end if;
  select lower(u.email) into verified_email from auth.users u where u.id=viewer and u.email_confirmed_at is not null;
  approved:=private.current_account_is_approved() is true;
  platform:=approved and private.is_platform_admin() is true;

  select count(*),max(e.id) into unread,newest_unread
    from private.portal_notification_feed_candidates(viewer,verified_email,approved,platform,null,'unread',null,null,null,null) e;

  if mode<>'count' then
    select coalesce(jsonb_agg(jsonb_build_object('id',e.id::text,'when',e.happened_at,'workspace',e.workspace_id,
      'workspaceName',w.name,'area',e.area,'action',coalesce(e.detail_code,e.action),
      'taskId',t.id,'eventDay',e.event_day,'read',r.event_id is not null,'task',t.title,
      'report',case when e.area='report' and e.action='assigned' then e.resource_id end,
      'topics',e.topic_labels,
      'invited',(e.invitation_email is not null and e.invitation_email=verified_email) is true,
      'personal',e.subject_id=viewer is true,
      'staffView',case when e.area in ('staff','permissions','invitation') then platform or exists(
        select 1 from public.workspace_members m where m.workspace_id=e.workspace_id and m.user_id=viewer
          and m.role in ('owner','admin') and private.can_use_workspace_feature(e.workspace_id,'staff')) else false end)
      order by e.id desc),'[]'::jsonb)
    into items
    from private.portal_notification_feed_candidates(viewer,verified_email,approved,platform,max_item_id,
      case when mode='bell' then 'unread' else read_filter end,case when mode='bell' then 10 else 26 end,
      area_filter,start_at,end_at) e
    left join public.workspaces w on w.id=e.workspace_id
    left join private.portal_notification_reads r on r.user_id=viewer and r.event_id=e.id
    left join public.tasks t on e.area='task' and t.workspace_id=e.workspace_id and t.id=e.resource_id;
  end if;
  return jsonb_build_object('unread',unread,'latestUnread',newest_unread::text,'items',items);
end $$;
commit;
