-- Keep provider identities and foreign keys intact when evidence leaves a feed.
alter table public.signals
  add column dismissed_at timestamptz,
  add column competitor_dismissed_at timestamptz,
  add column crisis_dismissed_at timestamptz;

alter policy workspace_read on public.signals using (
  dismissed_at is null and (select private.can_use_workspace_feature(workspace_id,'listening'))
);

create or replace function public.listening_flags(wid uuid)
returns table(flag text, topic_name text, records bigint, latest_id uuid)
language sql stable security invoker set search_path='' as $$
  select s.alert_type, s.topic, count(*), (array_agg(s.id order by s.observed_at desc, s.id))[1]
  from public.signals s
  where s.workspace_id=wid and s.alert_type is not null and s.crisis_dismissed_at is null
    and s.observed_at>=now()-interval '7 days' and s.review_status not in ('resolved','ignored')
  group by s.alert_type, s.topic
  order by (s.alert_type='possible emergency') desc, count(*) desc, s.topic
$$;

create function private.dismiss_listening_evidence(wid uuid, sid uuid, surface text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if not private.can_manage_workspace_feature(wid,'listening')
    or coalesce(private.workspace_role(wid),'') not in ('owner','admin') then raise insufficient_privilege; end if;
  if surface is null or surface not in ('signals','competitor') then raise check_violation; end if;
  if not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429'; end if;

  if surface='signals' then
    update public.signals s set dismissed_at=coalesce(s.dismissed_at,statement_timestamp())
      where s.workspace_id=wid and s.id=sid;
  else
    update public.signals s set competitor_dismissed_at=coalesce(s.competitor_dismissed_at,statement_timestamp())
      where s.workspace_id=wid and s.id=sid and s.evidence_kind='post'
        and exists(select 1 from public.sources src where src.workspace_id=wid and src.id=s.source_id
          and src.listening_purpose='competitor');
  end if;
  if not found then raise no_data_found; end if;
end $$;

create function private.dismiss_crisis_alert(wid uuid, latest_id uuid)
returns void language plpgsql security definer set search_path='' as $$
declare anchor public.signals;
begin
  if not private.can_manage_workspace_feature(wid,'listening')
    or coalesce(private.workspace_role(wid),'') not in ('owner','admin') then raise insufficient_privilege; end if;
  if not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429'; end if;
  select s.* into strict anchor from public.signals s where s.workspace_id=wid and s.id=latest_id and s.alert_type is not null;

  -- Match the ordering in listening_flags. Evidence newer than the selected group stays open.
  update public.signals s set crisis_dismissed_at=statement_timestamp()
  where s.workspace_id=wid and s.alert_type=anchor.alert_type and s.topic is not distinct from anchor.topic
    and s.dismissed_at is null and s.crisis_dismissed_at is null and s.review_status not in ('resolved','ignored')
    and s.observed_at>=now()-interval '7 days'
    and (s.observed_at<anchor.observed_at or (s.observed_at=anchor.observed_at and s.id>=anchor.id));
end $$;

create function public.dismiss_listening_evidence(wid uuid, sid uuid, surface text)
returns void language sql security invoker set search_path='' as $$
  select private.dismiss_listening_evidence(wid,sid,surface)
$$;

create function public.dismiss_crisis_alert(wid uuid, latest_id uuid)
returns void language sql security invoker set search_path='' as $$
  select private.dismiss_crisis_alert(wid,latest_id)
$$;

revoke all on function private.dismiss_listening_evidence(uuid,uuid,text), private.dismiss_crisis_alert(uuid,uuid),
  public.dismiss_listening_evidence(uuid,uuid,text), public.dismiss_crisis_alert(uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function private.dismiss_listening_evidence(uuid,uuid,text), private.dismiss_crisis_alert(uuid,uuid),
  public.dismiss_listening_evidence(uuid,uuid,text), public.dismiss_crisis_alert(uuid,uuid) to authenticated;

-- Connector summaries and new snapshots use the active corpus even when called
-- through security-definer functions. Existing report snapshots remain frozen.
create or replace function private.read_agent_workspace(resource text,wid uuid,section text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb; actor uuid := auth.uid(); client text := private.oauth_client();
begin
  if actor is null or client is null then raise insufficient_privilege; end if;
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
      'open_tasks',(select count(*) from public.tasks where workspace_id=wid and status not in ('done','cancelled')),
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

create or replace function public.read_agent_signal_topics(resource text,wid uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=(select auth.uid());
begin
  if not private.is_listening_member(wid,actor)
    or not private.workspace_feature_for(wid,actor,'listening')
    or not exists(select 1 from private.report_agent_grants(resource) g where g.wid=read_agent_signal_topics.wid) then
    raise insufficient_privilege;
  end if;
  if not private.consume_budget(actor,'00000000-0000-0000-0000-000000000000','mcp') then
    raise sqlstate 'PT429';
  end if;
  return (select coalesce(jsonb_agg(to_jsonb(summary) order by summary.signals desc,summary.topic),'[]'::jsonb) from (
    select coalesce(s.topic,'unclassified') as topic,count(*) as signals,
      count(*) filter(where s.sentiment in ('negative','sarcasm')) as negative,
      count(*) filter(where s.review_status='pending') as pending
    from public.signals s where s.workspace_id=wid and s.dismissed_at is null and s.observed_at>=now()-interval '30 days'
    group by coalesce(s.topic,'unclassified') order by signals desc,topic limit 20
  ) summary);
end $$;

create or replace function private.freeze_report(wid uuid,label text,first_day date,last_day date,client text,request_key uuid)
returns uuid language plpgsql set search_path='' as $$
declare saved public.reports;
begin
  if first_day is null or last_day is null or last_day-first_day not between 0 and 92 or
    label is null or length(trim(label)) not between 1 and 100 then raise check_violation; end if;
  with source_counts as (
    select s.id,s.name,s.provider,count(*) as signals,count(*) filter(where i.sentiment in ('negative','sarcasm')) as negative,
      count(*) filter(where i.review_status<>'pending') as reviewed
    from public.signals i join public.sources s on s.id=i.source_id and s.workspace_id=i.workspace_id
    where i.workspace_id=wid and i.dismissed_at is null and i.observed_at>=first_day::timestamp at time zone 'UTC'
      and i.observed_at<(last_day+1)::timestamp at time zone 'UTC'
    group by s.id
  )
  insert into public.reports(workspace_id,created_by,title,period_start,period_end,agent_client_id,agent_request_id,snapshot)
    select wid,auth.uid(),trim(label),first_day,last_day,client,request_key,
      jsonb_build_object('version',2,'basis','observed UTC','sources',coalesce(jsonb_agg(to_jsonb(sc) order by sc.name,sc.id),'[]'),
        'signals',coalesce(sum(signals),0),'negative',coalesce(sum(negative),0),'reviewed',coalesce(sum(reviewed),0))
      from source_counts sc
    on conflict on constraint report_agent_request do nothing returning * into saved;
  if not found then
    select * into strict saved from public.reports r where r.created_by=auth.uid() and r.agent_client_id=client and r.agent_request_id=request_key;
    if (saved.workspace_id,saved.title,saved.period_start,saved.period_end) is distinct from (wid,trim(label),first_day,last_day)
      then raise check_violation using message='Request already used for different snapshot'; end if;
  end if;
  return saved.id;
end $$;
