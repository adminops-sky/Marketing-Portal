set local lock_timeout='5s';

create function private.platform_user_log_page(category text,person text,before_event bigint,removed boolean,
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
        subject.email::text as user_email,coalesce(e.actor_id=e.subject_id,false) as same_user,w.name as workspace_name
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
    )
    select jsonb_build_object('total',(select count(*) from visible),'items',
      coalesce((select jsonb_agg(to_jsonb(page) order by happened_at desc,event_id desc) from page),'[]'::jsonb))
  );
end $$;

create function public.platform_user_log_page(category text,person text,before_event bigint,removed boolean,from_day date,to_day date)
returns jsonb language sql stable security invoker set search_path='' as $$
  select private.platform_user_log_page(category,person,before_event,removed,from_day,to_day)
$$;

create or replace function private.set_platform_user_log_visibility(target_event bigint, next_removed boolean)
returns bigint language plpgsql security definer set search_path='' as $$
declare
  viewer uuid := auth.uid();
  scope uuid[] := private.platform_user_log_scope();
  cutoff timestamptz := statement_timestamp() - interval '30 days';
  changed bigint;
  audit_workspace uuid;
begin
  if next_removed is null or (target_event is not null and target_event<1) then raise check_violation; end if;
  if target_event is null and not private.is_platform_admin() then raise insufficient_privilege; end if;
  if target_event is not null and not exists(
    select 1 from private.user_events e
    where e.id=target_event and e.happened_at>cutoff
      and private.platform_user_log_event_in_scope(e.workspace_id,e.subject_id,e.happened_at,scope)
  ) then raise insufficient_privilege; end if;
  if not private.consume_budget(viewer,'00000000-0000-0000-0000-000000000000','mutation') then raise sqlstate 'PT429'; end if;

  if next_removed then
    insert into private.platform_user_log_removals(viewer_id,event_id)
    select viewer,e.id
    from private.user_events e
    where e.happened_at>cutoff and (target_event is null or e.id=target_event)
      and private.platform_user_log_event_in_scope(e.workspace_id,e.subject_id,e.happened_at,scope)
    on conflict do nothing;
  else
    delete from private.platform_user_log_removals h using private.user_events e
    where h.viewer_id=viewer and e.id=h.event_id and e.happened_at>cutoff
      and (target_event is null or e.id=target_event)
      and private.platform_user_log_event_in_scope(e.workspace_id,e.subject_id,e.happened_at,scope);
  end if;

  get diagnostics changed = row_count;
  if changed>0 then
    select e.workspace_id into audit_workspace from private.user_events e where e.id=target_event;
    insert into private.user_events(event_group,event_code,actor_id,subject_id,workspace_id)
    values('account',case when target_event is null then 'log_view_cleared'
      when next_removed then 'log_view_entry_removed' else 'log_view_entry_restored' end,viewer,viewer,audit_workspace);
  end if;
  return changed;
end $$;

revoke all on function private.platform_user_log_page(text,text,bigint,boolean,date,date),
  public.platform_user_log_page(text,text,bigint,boolean,date,date) from public,anon,authenticated,service_role;
grant execute on function private.platform_user_log_page(text,text,bigint,boolean,date,date),
  public.platform_user_log_page(text,text,bigint,boolean,date,date) to authenticated;
notify pgrst,'reload schema';
