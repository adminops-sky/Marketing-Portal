-- Adds daily counts to the user log page, from the same rows the page already
-- filters and scopes. The signature, grants and existing keys do not change.
set local lock_timeout='4s';

create or replace function private.platform_user_log_page(category text,person text,before_event bigint,removed boolean,
  from_day date,to_day date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  viewer uuid:=auth.uid();
  scope uuid[]:=private.platform_user_log_scope();
  today date:=(statement_timestamp() at time zone 'Africa/Cairo')::date;
  start_at timestamptz:=greatest(statement_timestamp()-interval '30 days',from_day::timestamp at time zone 'Africa/Cairo');
  end_at timestamptz:=(to_day+1)::timestamp at time zone 'Africa/Cairo';
begin
  if category is null or category not in ('all','sign-in','account','staff','work')
    or length(coalesce(person,''))>254 or before_event<1 or removed is null
    or from_day>today or to_day>today or to_day<today-30 or from_day<today-30 or from_day>to_day
    then raise check_violation; end if;
  return (
    with visible as materialized (
      select e.id as event_id,e.happened_at,e.event_code,actor.email::text as actor_email,
        subject.email::text as user_email,coalesce(e.actor_id=e.subject_id,false) as same_user,w.name as workspace_name,
        e.event_group
      from private.user_events e
      left join auth.users actor on actor.id=e.actor_id
      left join auth.users subject on subject.id=e.subject_id
      left join public.workspaces w on w.id=e.workspace_id
      where e.happened_at>=start_at and (end_at is null or e.happened_at<end_at)
        and (category='all' or e.event_group=category)
        and private.platform_user_log_event_in_scope(e.workspace_id,e.subject_id,e.happened_at,scope)
        and removed=exists(select 1 from private.platform_user_log_removals h where h.viewer_id=viewer and h.event_id=e.id)
        and (coalesce(person,'')='' or strpos(lower(coalesce(subject.email::text,'')),lower(person))>0
          or strpos(lower(coalesce(actor.email::text,'')),lower(person))>0)
    ), page as (
      select v.* from visible v where before_event is null or
        (v.happened_at,v.event_id)<(select x.happened_at,x.event_id from visible x where x.event_id=before_event)
      order by v.happened_at desc,v.event_id desc limit 31
    ), days as (
      select (v.happened_at at time zone 'Africa/Cairo')::date as day,v.event_group as kind,count(*) as events
      from visible v group by 1,2
    )
    select jsonb_build_object('total',(select count(*) from visible),'items',
      coalesce((select jsonb_agg(to_jsonb(page)-'event_group' order by happened_at desc,event_id desc) from page),'[]'::jsonb),
      'days',coalesce((select jsonb_agg(to_jsonb(days) order by day,kind) from days),'[]'::jsonb))
  );
end $$;

notify pgrst,'reload schema';
