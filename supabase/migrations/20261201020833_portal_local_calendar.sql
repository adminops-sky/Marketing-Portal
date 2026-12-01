-- Use local calendar days for activity charts and new report snapshots.
create or replace function public.listening_activity(wid uuid)
returns table(day date,posts bigint,comments bigint,reactions bigint,shares bigint)
language sql stable security invoker set search_path='' as $$
  with bounds as (
    select (current_timestamp at time zone 'Africa/Cairo')::date as today
  ), activity as (
    select (s.observed_at at time zone 'Africa/Cairo')::date as collected,
      count(*) filter (where s.evidence_kind='post') as posts,
      count(*) filter (where s.evidence_kind='comment') as comments,
      sum(s.reactions) filter (where s.evidence_kind='post')::bigint as reactions,
      sum(s.shares) filter (where s.evidence_kind='post')::bigint as shares
    from public.signals s cross join bounds b
    where s.workspace_id=wid and s.dismissed_at is null
      and s.observed_at >= ((b.today-29)::timestamp at time zone 'Africa/Cairo')
      and s.observed_at < ((b.today+1)::timestamp at time zone 'Africa/Cairo')
    group by 1
  )
  select b.today-d.days_ago,coalesce(a.posts,0),coalesce(a.comments,0),a.reactions,a.shares
  from bounds b cross join generate_series(29,0,-1) d(days_ago)
  left join activity a on a.collected=b.today-d.days_ago
  order by 1
$$;

create or replace function public.overview(wid uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
  select jsonb_build_object(
    'signals',(select count(*) from public.signals where workspace_id=wid),
    'negative',(select count(*) from public.signals where workspace_id=wid and sentiment in ('negative','sarcasm')),
    'review_queue',(select count(*) from public.signals where workspace_id=wid and review_status='pending'),
    'open_tasks',(select count(*) from public.tasks where workspace_id=wid and status not in ('done','cancelled')),
    'projects',(select count(*) from public.projects where workspace_id=wid),
    'sources',(select count(*) from public.sources where workspace_id=wid),
    'last_sync',(select max(last_success_at) from public.sources where workspace_id=wid),
    'series',(select jsonb_agg(jsonb_build_object('day',d.day,'total',coalesce(s.total,0)) order by d.day)
      from (select (timezone('Africa/Cairo', now())::date-i) as day from generate_series(0,6) as i) d
      left join (select timezone('Africa/Cairo', observed_at)::date as day,count(*) as total from public.signals
        where workspace_id=wid and observed_at >= ((timezone('Africa/Cairo', now())::date-6)::timestamp at time zone 'Africa/Cairo') group by 1) s using (day))
  );
$$;

create or replace function private.freeze_report(wid uuid,label text,first_day date,last_day date,client text,request_key uuid)
returns uuid language plpgsql set search_path='' as $$
declare
  saved public.reports;
  window_start timestamptz:=first_day::timestamp at time zone 'Africa/Cairo';
  window_end timestamptz:=(last_day+1)::timestamp at time zone 'Africa/Cairo';
begin
  if first_day is null or last_day is null or last_day-first_day not between 0 and 92 or
    label is null or length(trim(label)) not between 1 and 100 then raise check_violation; end if;
  with source_counts as (
    select s.id,s.name,s.provider,count(*) as signals,count(*) filter(where i.sentiment in ('negative','sarcasm')) as negative,
      count(*) filter(where i.review_status<>'pending') as reviewed
    from public.signals i join public.sources s on s.id=i.source_id and s.workspace_id=i.workspace_id
    where i.workspace_id=wid and i.dismissed_at is null and i.observed_at>=window_start
      and i.observed_at<window_end
    group by s.id
  )
  insert into public.reports(workspace_id,created_by,title,period_start,period_end,agent_client_id,agent_request_id,snapshot)
    select wid,auth.uid(),trim(label),first_day,last_day,client,request_key,
      jsonb_build_object('version',3,'window_start',window_start,'window_end',window_end,
        'sources',coalesce(jsonb_agg(to_jsonb(sc) order by sc.name,sc.id),'[]'),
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
