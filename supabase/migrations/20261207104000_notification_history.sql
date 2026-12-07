set local lock_timeout='5s';

alter table private.portal_notification_reads add column read_at timestamptz;
alter table private.portal_notification_reads alter column read_at set default statement_timestamp();

create or replace function private.portal_notification_topic_catalog()
returns table(area text,label text,actions text[]) language sql immutable set search_path='' as $$
  values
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

update private.portal_notification_topics
set mappings=array_append(mappings,'report:assigned')
where default_key='report' and revision=1 and archived_at is null and not ('report:assigned'=any(mappings));

create or replace function private.portal_notification_visible(event private.portal_notification_events, viewer uuid, verified_email text,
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

  if event.area='report' and event.action='assigned' then
    return event.subject_id=viewer and exists(
      select 1 from private.report_review_assignments a where a.report_id=event.resource_id
        and a.workspace_id=event.workspace_id and a.reviewer=viewer
    ) and private.can_review_saved_report(event.workspace_id,event.resource_id);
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
revoke all on function private.portal_notification_visible(private.portal_notification_events,uuid,text,boolean,boolean)
from public,anon,authenticated,service_role;

create function private.portal_notification_feed_candidates(
  viewer uuid,verified_email text,approved boolean,platform boolean,max_id bigint,
  read_filter text,max_items integer,area_filter text,start_at timestamptz,end_at timestamptz
) returns setof private.portal_notification_events language sql stable set search_path='' as $$
  with memberships as materialized (
    select m.workspace_id from public.workspace_members m where m.user_id=viewer and not platform
    union all
    select w.id from public.workspaces w where platform
  )
  select * from (
    select workspace_batch.*
    from memberships membership
    cross join lateral (
      select e.* from private.portal_notification_events e
      where e.workspace_id=membership.workspace_id and e.id<=coalesce(max_id,9223372036854775807)
        and e.happened_at>statement_timestamp()-interval '30 days'
        and (start_at is null or e.happened_at>=start_at) and (end_at is null or e.happened_at<end_at)
        and (area_filter is null or e.area=area_filter)
        and case when (e.topic_labels is null or cardinality(e.topic_labels)>0) and
          (read_filter='all' or (read_filter='read')=exists(select 1 from private.portal_notification_reads r
            where r.user_id=viewer and r.event_id=e.id))
          then private.portal_notification_visible(e,viewer,verified_email,approved,platform) else false end
      order by e.id desc limit max_items
    ) workspace_batch

    union all

    (select e.* from private.portal_notification_events e
      where e.area='account' and (e.subject_id=viewer or platform)
        and e.id<=coalesce(max_id,9223372036854775807)
        and e.happened_at>statement_timestamp()-interval '30 days'
        and (start_at is null or e.happened_at>=start_at) and (end_at is null or e.happened_at<end_at)
        and (area_filter is null or e.area=area_filter)
        and not exists(select 1 from memberships m where m.workspace_id=e.workspace_id)
        and case when read_filter='all' or (read_filter='read')=exists(select 1 from private.portal_notification_reads r
          where r.user_id=viewer and r.event_id=e.id)
          then private.portal_notification_visible(e,viewer,verified_email,approved,platform) else false end
      order by e.id desc limit max_items)

    union all

    (select e.* from private.portal_notification_events e
      where e.invitation_email=verified_email and e.area<>'account'
        and e.id<=coalesce(max_id,9223372036854775807)
        and e.happened_at>statement_timestamp()-interval '30 days'
        and (start_at is null or e.happened_at>=start_at) and (end_at is null or e.happened_at<end_at)
        and (area_filter is null or e.area=area_filter)
        and not exists(select 1 from memberships m where m.workspace_id=e.workspace_id)
        and case when (e.topic_labels is null or cardinality(e.topic_labels)>0) and
          (read_filter='all' or (read_filter='read')=exists(select 1 from private.portal_notification_reads r
            where r.user_id=viewer and r.event_id=e.id))
          then private.portal_notification_visible(e,viewer,verified_email,approved,platform) else false end
      order by e.id desc limit max_items)
  ) candidates
  order by candidates.id desc limit max_items
$$;
revoke all on function private.portal_notification_feed_candidates(uuid,text,boolean,boolean,bigint,text,integer,text,timestamptz,timestamptz)
  from public,anon,authenticated,service_role;

create function private.portal_notification_feed(mode text,before_event bigint,read_filter text,area_filter text,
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
      'workspaceName',w.name,'area',e.area,'action',e.action,'read',r.event_id is not null,'task',t.title,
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

create function public.portal_notification_feed(mode text,before_event bigint,read_filter text,area_filter text,
  start_at timestamptz,end_at timestamptz)
returns jsonb language sql stable security invoker set search_path='' as $$
  select private.portal_notification_feed(mode,before_event,read_filter,area_filter,start_at,end_at)
$$;

create function private.set_portal_notification_state(target bigint,through_event bigint,mark_read boolean)
returns void language plpgsql security definer set search_path='' as $$
declare viewer uuid:=auth.uid(); verified_email text; approved boolean; platform boolean;
begin
  if viewer is null or private.oauth_client() is not null then raise insufficient_privilege; end if;
  if (target is null)=(through_event is null) or mark_read is null or (through_event is not null and not mark_read)
    then raise invalid_parameter_value; end if;
  select lower(u.email) into verified_email from auth.users u where u.id=viewer and u.email_confirmed_at is not null;
  approved:=private.current_account_is_approved() is true;
  platform:=approved and private.is_platform_admin() is true;

  if target is not null then
    perform 1 from private.portal_notification_events e where e.id=target
      and e.happened_at>statement_timestamp()-interval '30 days'
      and (e.topic_labels is null or cardinality(e.topic_labels)>0)
      and private.portal_notification_visible(e,viewer,verified_email,approved,platform) for key share;
    if not found then raise no_data_found; end if;
    if mark_read then
      insert into private.portal_notification_reads(user_id,event_id) values(viewer,target) on conflict do nothing;
    else
      delete from private.portal_notification_reads r where r.user_id=viewer and r.event_id=target;
    end if;
  else
    insert into private.portal_notification_reads(user_id,event_id)
      select viewer,e.id from private.portal_notification_feed_candidates(viewer,verified_email,approved,platform,
        through_event,'unread',null,null,null,null) e on conflict do nothing;
  end if;
end $$;

create function public.set_portal_notification_state(target bigint,through_event bigint,mark_read boolean)
returns void language sql security invoker set search_path='' as $$
  select private.set_portal_notification_state(target,through_event,mark_read)
$$;

-- Keep the existing cron job and its grants. Read markers cascade from events.
create or replace function private.prune_portal_notifications() returns void
language sql security definer set search_path='' as $$
  delete from private.portal_notification_events where happened_at<=statement_timestamp()-interval '30 days'
$$;

revoke all on function private.portal_notification_feed(text,bigint,text,text,timestamptz,timestamptz),
  public.portal_notification_feed(text,bigint,text,text,timestamptz,timestamptz),
  private.set_portal_notification_state(bigint,bigint,boolean),public.set_portal_notification_state(bigint,bigint,boolean)
  from public,anon,authenticated,service_role;
grant execute on function private.portal_notification_feed(text,bigint,text,text,timestamptz,timestamptz),
  public.portal_notification_feed(text,bigint,text,text,timestamptz,timestamptz),
  private.set_portal_notification_state(bigint,bigint,boolean),public.set_portal_notification_state(bigint,bigint,boolean)
  to authenticated;
-- These RPCs verify the recipient themselves. Pending accounts still cannot query workspace tables.
create or replace function public.check_account_approval_request()
returns void language plpgsql stable security invoker set search_path='' as $$
begin
  if current_user<>'authenticated' then return; end if;
  if coalesce(current_setting('request.path',true),'') not in (
    '/rpc/my_account_approval','/rpc/can_accept_workspace_invite','/rpc/redeem_workspace_invite',
    '/rpc/portal_notification_feed','/rpc/set_portal_notification_state'
  ) and not private.current_account_is_approved() then
    raise insufficient_privilege using message='This account requires Super Admin approval';
  end if;
end $$;

notify pgrst,'reload schema';
