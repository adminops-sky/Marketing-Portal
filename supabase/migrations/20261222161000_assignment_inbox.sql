set local lock_timeout='5s';

-- Task creation and assignment can be the same event. Preserve either mapping
-- without generating a second event, wakeup or delivery.
create or replace function private.snapshot_portal_notification_topics() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.area='account' or new.workspace_id is null then return new; end if;
  if not exists(select 1 from private.portal_notification_topic_settings s
    where s.workspace_id=new.workspace_id and s.enabled) then return new; end if;

  -- Null retains unconfigured routing. An empty array records a suppressed event for previews.
  select coalesce(array_agg(t.name order by lower(t.name),t.id),array[]::text[]) into new.topic_labels
  from private.portal_notification_topics t
  where t.workspace_id=new.workspace_id and t.archived_at is null and t.enabled
    and ((new.area||':'||new.action)=any(t.mappings)
      or (new.area='task' and new.detail_code='assigned' and 'task:assigned'=any(t.mappings)));
  return new;
end $$;

create or replace function private.portal_notification_topic_catalog()
returns table(area text,label text,actions text[]) language sql immutable set search_path='' as $$
  values
    ('crm','CRM leads',array['assigned','approval','qualification','approved','returned','meeting','followup']),
    ('workspace','Workspace',array['created','updated']),
    ('task','Task',array['created','updated','removed','assigned','status']),
    ('project','Project',array['created','updated','removed']),
    ('campaign','Campaign',array['created','updated','removed']),
    ('source','Listening source',array['created','updated','removed']),
    ('signal','Signal review',array['updated']),
    ('collection','Collection run',array['completed','finished']),
    ('report','Report',array['created','updated','removed','assigned']),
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

insert into private.portal_notification_topics(workspace_id,name,mappings,default_key)
select s.workspace_id,c.label,array(select c.area||':'||a from unnest(c.actions) a),c.area
from private.portal_notification_topic_settings s cross join private.portal_notification_topic_catalog() c
where c.area='crm' on conflict do nothing;

create or replace function public.notification_preferences(muted_areas text[])
returns text[] language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null or private.oauth_client() is not null then raise insufficient_privilege; end if;
  if muted_areas is not null then
    if cardinality(muted_areas)>18 or not (muted_areas <@ array['crm','workspace','task','project','campaign','source',
      'signal','collection','report','report_draft','file','time','client','invitation','staff','segmentation','integration'])
      then raise invalid_parameter_value; end if;
    insert into private.inbox_preferences values(auth.uid(),muted_areas)
      on conflict(viewer) do update set muted=excluded.muted;
  end if;
  return coalesce((select muted from private.inbox_preferences where viewer=auth.uid()),'{}');
end $$;

create or replace function private.describe_task_event() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.action='status' and new.detail_code is null then
    select status into new.detail_code from public.tasks where id=new.resource_id and workspace_id=new.workspace_id
      and status in ('review','approved','changes');
  elsif new.action='created' and new.subject_id is not null then new.detail_code:='assigned';
  end if;
  if new.action='assigned' or new.detail_code='assigned' then
    select t.due_on into new.event_day from public.tasks t where t.workspace_id=new.workspace_id and t.id=new.resource_id;
  end if;
  return new;
end $$;

-- Restrict review requests to the assignee's eligible reporting supervisor
-- in addition to the existing task participants. CRM events are individually addressed.
create or replace function private.capture_notification_recipients()
returns trigger language plpgsql security definer set search_path='' as $$
declare feature text;
begin
  if new.area='crm' then
    if new.subject_id is not null and new.subject_id is distinct from new.actor_id then
      insert into private.portal_notification_recipients values(new.id,new.subject_id);
    end if;
    return null;
  end if;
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
        when new.area='task' and new.detail_code='review' then exists(
          select from private.workspace_staff_settings s join public.workspace_members a
            on a.workspace_id=s.workspace_id and a.user_id=s.user_id
          where s.workspace_id=new.workspace_id and s.user_id=new.subject_id and s.reports_to=m.user_id
            and private.lower_task_role(m.role,a.role)
            and (m.role in ('owner','admin','md') or m.department_code=a.department_code))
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

-- Staff alerts already own CRM external delivery. Keep this projection in-app.
create or replace function private.queue_notification_deliveries()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into private.portal_notification_deliveries(event_id,viewer,channel,destination)
  select r.event_id,r.user_id,d.channel,d.destination
  from new_recipients r join private.portal_notification_events e on e.id=r.event_id
  join private.portal_notification_channels p on p.viewer=r.user_id
  cross join lateral (
    select 'email',r.user_id where p.email_enabled
    union all
    select 'push',device.id from private.portal_push_devices device where p.push_enabled and device.viewer=r.user_id
  ) d(channel,destination)
  where e.area not in ('account','permissions','invitation','crm')
    and coalesce(cardinality(e.topic_labels),1)>0
    and e.happened_at>statement_timestamp()-interval '6 hours'
    and not exists(select 1 from private.inbox_preferences m where m.viewer=r.user_id and e.area=any(m.muted))
  on conflict do nothing;
  return null;
end $$;


alter table private.portal_notification_events add column crm_occurrence uuid;
create index inbox_latest_crm_request on private.portal_notification_events(workspace_id,resource_id,subject_id,action,id desc)
  where area='crm';

-- The same scope rule is evaluated at capture and at read. Do not use auth.uid()
-- as the prospective recipient when running inside the writer's transaction.
create function private.crm_inbox_eligible(wid uuid,lead uuid,recipient uuid,kind text)
returns boolean language sql stable set search_path='' as $$
  with viewer as materialized (select private.crm_for_member(wid,recipient) v)
  select exists(
    select from public.crm_leads l join private.crm_journeys j
      on j.workspace_id=l.workspace_id and j.lead_id=l.id cross join viewer
    where l.workspace_id=wid and l.id=lead and not j.historical
      and private.crm_visible(v,recipient,l.owner_id,l.team)
      and case kind
        when 'approval' then v->'permissions' ?& array['approve','assign'] and v->>'scope' in ('workspace','team')
          and exists(select from private.crm_assignment_reviews q where q.workspace_id=wid and q.lead_id=lead)
          and private.crm_routing_config(wid)->>'primary' in ('',recipient::text)
        when 'qualification' then v->'permissions' ? 'approve' and j.review='pending' and j.submitted_by<>recipient
        else l.owner_id=recipient end
  )
$$;
revoke all on function private.crm_inbox_eligible(uuid,uuid,uuid,text) from public,anon,authenticated,service_role;

create function private.capture_crm_inbox() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  kind text;
  owner_id uuid;
  scheduled date;
  occurrence uuid;
begin
  if tg_table_name='crm_routes' then
    if new.notified_at is null or (tg_op='UPDATE' and old.notified_at is not distinct from new.notified_at) then return null; end if;
    kind:='assigned';
  elsif tg_table_name='crm_assignment_reviews' then
    if tg_op='UPDATE' and old.id=new.id then return null; end if;
    kind:='approval';
    occurrence:=new.id;
  elsif tg_table_name='crm_journeys' then
    if new.review='pending' then kind:='qualification';
    elsif old.review='pending' and new.review='returned' then kind:='returned';
    elsif old.review='pending' and new.qualified_at is not null then kind:='approved';
    else return null; end if;
  else
    if new.state<>'scheduled' then return null; end if;
    kind:=new.kind;
    occurrence:=new.id;
    scheduled:=(new.due at time zone (private.crm_routing_config(new.workspace_id)->>'zone'))::date;
  end if;
  select l.owner_id into owner_id from public.crm_leads l where l.workspace_id=new.workspace_id and l.id=new.lead_id;
  insert into private.portal_notification_events(workspace_id,area,action,actor_id,subject_id,resource_id,event_day,crm_occurrence)
  select new.workspace_id,'crm',kind,auth.uid(),m.user_id,new.lead_id,scheduled,occurrence
  from public.workspace_members m
  where m.workspace_id=new.workspace_id and m.user_id is distinct from auth.uid()
    and (kind in ('approval','qualification') or m.user_id=owner_id)
    and private.crm_inbox_eligible(new.workspace_id,new.lead_id,m.user_id,kind)
  order by m.user_id;
  return null;
end $$;
revoke all on function private.capture_crm_inbox() from public,anon,authenticated,service_role;

create trigger inbox_crm_assignment after insert or update of notified_at on private.crm_routes
  for each row execute function private.capture_crm_inbox();
create trigger inbox_crm_assignment_review after insert or update of id on private.crm_assignment_reviews
  for each row execute function private.capture_crm_inbox();
create trigger inbox_crm_qualification after update of review on private.crm_journeys
  for each row when(old.review is distinct from new.review) execute function private.capture_crm_inbox();
create trigger inbox_crm_schedule after insert on private.crm_tasks
  for each row execute function private.capture_crm_inbox();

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
  if event.area='crm' then
    if event.subject_id is distinct from viewer then return false; end if;
    if event.action='approval' and not exists(select from private.crm_assignment_reviews q
      where q.workspace_id=event.workspace_id and q.id=event.crm_occurrence) then return false; end if;
    if event.action in ('meeting','followup') and not exists(select from private.crm_tasks t
      where t.workspace_id=event.workspace_id and t.id=event.crm_occurrence and t.state='scheduled')
      then return false; end if;
    if event.action in ('assigned','qualification') and exists(select from private.portal_notification_events newer
      where newer.area='crm' and newer.workspace_id=event.workspace_id and newer.resource_id=event.resource_id
        and newer.subject_id=viewer and newer.action=event.action and newer.id>event.id)
      then return false; end if;
    return private.crm_inbox_eligible(event.workspace_id,event.resource_id,viewer,event.action);
  end if;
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
      'leadId',l.id,'interest',l.interest,'reviewId',case when e.action='approval' then e.crm_occurrence end,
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
    left join public.crm_leads l on e.area='crm' and l.workspace_id=e.workspace_id and l.id=e.resource_id
    left join public.tasks t on e.area='task' and t.workspace_id=e.workspace_id and t.id=e.resource_id;
  end if;
  return jsonb_build_object('unread',unread,'latestUnread',newest_unread::text,'items',items);
end $$;
