begin;
set local lock_timeout='5s';

-- These report tables were added after the original account approval policies.
do $$
declare target text;
begin
  foreach target in array array['google_report_settings','google_report_mappings','google_report_days',
    'google_report_daily_rows','google_tag_snapshots'] loop
    execute format('create policy require_approved_account on public.%I as restrictive for select to authenticated
      using ((select private.current_account_is_approved()))',target);
  end loop;
end $$;

create or replace function public.overview(wid uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
  select jsonb_build_object(
    'signals',(select count(*) from public.signals where workspace_id=wid),
    'negative',(select count(*) from public.signals where workspace_id=wid and sentiment in ('negative','sarcasm')),
    'review_queue',(select count(*) from public.signals where workspace_id=wid and review_status='pending'),
    'open_tasks',(select count(*) from public.tasks where workspace_id=wid and status not in ('approved','done','cancelled')),
    'projects',(select count(*) from public.projects where workspace_id=wid),
    'sources',(select count(*) from public.sources where workspace_id=wid),
    'last_sync',(select max(last_success_at) from public.sources where workspace_id=wid),
    'series',(select jsonb_agg(jsonb_build_object('day',d.day,'total',coalesce(s.total,0)) order by d.day)
      from (select (timezone('Africa/Cairo', now())::date-i) as day from generate_series(0,6) as i) d
      left join (select timezone('Africa/Cairo', observed_at)::date as day,count(*) as total from public.signals
        where workspace_id=wid and observed_at >= ((timezone('Africa/Cairo', now())::date-6)::timestamp at time zone 'Africa/Cairo') group by 1) s using (day))
  );
$$;

create or replace function private.read_agent_workspace(resource text,wid uuid,section text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb; actor uuid := auth.uid(); client text := private.oauth_client();
begin
  if actor is null or client is null or not private.current_account_is_approved() then raise insufficient_privilege; end if;
  if not private.consume_budget(actor,'00000000-0000-0000-0000-000000000000','mcp') then
    raise sqlstate 'PT429' using message='Connector request limit reached';
  end if;
  if section='workspaces' then
    select coalesce(jsonb_agg(to_jsonb(rows)),'[]'::jsonb) into result from (
      select w.id,w.name from public.workspaces w
      join private.agent_workspace_grants g on g.workspace_id=w.id
      join public.workspace_members m on m.workspace_id=w.id and m.user_id=actor
      where g.user_id=actor and g.oauth_client_id=client and g.resource_uri=resource and g.expires_at>now()
      order by w.name limit 30
    ) rows;
    return result;
  end if;
  if not exists (
    select 1 from private.agent_workspace_grants g join public.workspace_members m
      on m.workspace_id=g.workspace_id and m.user_id=g.user_id
    where g.workspace_id=wid and g.user_id=actor and g.oauth_client_id=client
      and g.resource_uri=resource and g.expires_at>now()
  ) then raise insufficient_privilege; end if;
  if section='overview' then
    return jsonb_build_object(
      'projects',(select count(*) from public.projects where workspace_id=wid),
      'open_tasks',(select count(*) from public.tasks t
        where t.workspace_id=wid and t.status not in ('approved','done','cancelled')
          and (private.can_see_task(wid,t.assignee,t.created_by) or exists (
            select 1 from public.workspace_members a join public.workspace_members peer
              on peer.workspace_id=a.workspace_id and peer.department_code=a.department_code and peer.role=a.role
            where a.workspace_id=wid and a.user_id=actor and a.role in ('head','manager','lead') and peer.user_id=t.assignee
          ))),
      'collected_signals',(select count(*) from public.signals where workspace_id=wid and dismissed_at is null),
      'unreviewed_signals',(select count(*) from public.signals where workspace_id=wid and dismissed_at is null and review_status='pending')
    );
  elsif section='projects' then
    select coalesce(jsonb_agg(to_jsonb(rows)),'[]'::jsonb) into result from (
      select id,name,brand from public.projects where workspace_id=wid order by name,id limit 30
    ) rows;
    return result;
  end if;
  raise check_violation using message='Unsupported connector section';
end $$;

commit;
