set local lock_timeout = '5s';

-- Give each audience's seek its own index path. Apply the visibility check and
-- local limit before merging the branches into the global descending cursor.
create function private.portal_notification_candidates(
  viewer uuid,verified_email text,approved boolean,platform boolean,max_id bigint,
  only_unread boolean,max_items integer
) returns setof private.portal_notification_events language sql stable set search_path='' as $$
  with memberships as materialized (
    select m.workspace_id from public.workspace_members m where m.user_id=viewer
  )
  select * from (
    select workspace_batch.*
    from memberships membership
    cross join lateral (
      select e.* from private.portal_notification_events e
      where e.workspace_id=membership.workspace_id and e.id<=coalesce(max_id,9223372036854775807)
        and e.happened_at>=statement_timestamp()-interval '30 days'
        and case when (e.topic_labels is null or cardinality(e.topic_labels)>0) and
          (not only_unread or not exists(select 1 from private.portal_notification_reads r
            where r.user_id=viewer and r.event_id=e.id))
          then private.portal_notification_visible(e,viewer,verified_email,approved,platform) else false end
      order by e.id desc limit max_items
    ) workspace_batch

    union all

    (select e.* from private.portal_notification_events e
      where e.area='account' and (e.subject_id=viewer or platform)
        and e.id<=coalesce(max_id,9223372036854775807)
        and e.happened_at>=statement_timestamp()-interval '30 days'
        and not exists(select 1 from memberships m where m.workspace_id=e.workspace_id)
        and case when not only_unread or not exists(select 1 from private.portal_notification_reads r
          where r.user_id=viewer and r.event_id=e.id)
          then private.portal_notification_visible(e,viewer,verified_email,approved,platform) else false end
      order by e.id desc limit max_items)

    union all

    (select e.* from private.portal_notification_events e
      where e.invitation_email=verified_email and e.area<>'account'
        and e.id<=coalesce(max_id,9223372036854775807)
        and e.happened_at>=statement_timestamp()-interval '30 days'
        and not exists(select 1 from memberships m where m.workspace_id=e.workspace_id)
        and case when (e.topic_labels is null or cardinality(e.topic_labels)>0) and
          (not only_unread or not exists(select 1 from private.portal_notification_reads r
            where r.user_id=viewer and r.event_id=e.id))
          then private.portal_notification_visible(e,viewer,verified_email,approved,platform) else false end
      order by e.id desc limit max_items)
  ) candidates
  order by candidates.id desc limit max_items
$$;
revoke all on function private.portal_notification_candidates(uuid,text,boolean,boolean,bigint,boolean,integer)
  from public,anon,authenticated,service_role;

create or replace function private.portal_notification_inbox(include_items boolean,before_event bigint)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  viewer uuid:=auth.uid();
  verified_email text;
  approved boolean;
  platform boolean;
  unread integer;
  items jsonb:='[]';
  max_item_id bigint:=case when before_event>1 then before_event-1 when before_event is not null then 0 end;
begin
  if viewer is null or private.oauth_client() is not null then raise insufficient_privilege; end if;
  select lower(u.email) into verified_email from auth.users u where u.id=viewer and u.email_confirmed_at is not null;
  approved:=private.current_account_is_approved() is true;
  platform:=approved and private.is_platform_admin() is true;
  select count(*) into unread
  from private.portal_notification_candidates(viewer,verified_email,approved,platform,null,true,100);

  if include_items then
    select coalesce(jsonb_agg(jsonb_build_object('id',e.id::text,'when',e.happened_at,'workspace',e.workspace_id,
      'workspaceName',w.name,'area',e.area,'action',e.action,'read',r.event_id is not null,'task',t.title,
      'topics',e.topic_labels,
      'invited',(e.invitation_email is not null and e.invitation_email=verified_email) is true,
      'personal',e.subject_id=viewer is true,
      'staffView',case when e.area in ('staff','permissions','invitation') then exists(
        select 1 from public.workspace_members m where m.workspace_id=e.workspace_id and m.user_id=viewer
          and m.role in ('owner','admin') and private.can_use_workspace_feature(e.workspace_id,'staff')) else false end)
      order by e.id desc),'[]'::jsonb)
    into items
    from private.portal_notification_candidates(viewer,verified_email,approved,platform,max_item_id,false,21) e
    left join public.workspaces w on w.id=e.workspace_id
    left join private.portal_notification_reads r on r.user_id=viewer and r.event_id=e.id
    left join public.tasks t on e.area='task' and t.workspace_id=e.workspace_id and t.id=e.resource_id;
  end if;
  return jsonb_build_object('unread',unread,'items',items);
end $$;

create or replace function private.mark_portal_notification_read(target bigint,through_event bigint)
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

  if target is not null then
    insert into private.portal_notification_reads(user_id,event_id)
      select viewer,e.id from private.portal_notification_events e
      where e.id=target and e.happened_at>=statement_timestamp()-interval '30 days'
        and (e.topic_labels is null or cardinality(e.topic_labels)>0)
        and private.portal_notification_visible(e,viewer,verified_email,approved,platform)
      on conflict do nothing;
  else
    insert into private.portal_notification_reads(user_id,event_id)
      select viewer,e.id
      from private.portal_notification_candidates(viewer,verified_email,approved,platform,through_event,true,null) e
      on conflict do nothing;
  end if;
end $$;
