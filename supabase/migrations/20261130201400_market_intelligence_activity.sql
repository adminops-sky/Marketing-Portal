-- Keep all evidence searchable while ranking the items most useful for follow-up.
alter table public.signals add column priority_score integer generated always as (
  case when alert_type = 'possible emergency' then 100 when alert_type = 'complaint' then 20 else 0 end
  + case when topic in ('safety','delivery','price','service','quality','availability') then 20 else 0 end
  + case when classification_method = 'keyword' then 10 else 0 end
  + least(coalesce(shares,0),10)::integer
  + least(coalesce(comment_count,0),10)::integer
  + least(coalesce(reactions,0)/10,10)::integer
) stored;

create index signals_workspace_priority_idx on public.signals(workspace_id,priority_score desc,observed_at desc,id)
  where dismissed_at is null;

create function public.listening_activity(wid uuid)
returns table(day date,posts bigint,comments bigint,reactions bigint,shares bigint)
language sql stable security invoker set search_path='' as $$
  with bounds as (
    select (current_timestamp at time zone 'UTC')::date as today
  ), activity as (
    select (s.observed_at at time zone 'UTC')::date as collected,
      count(*) filter (where s.evidence_kind='post') as posts,
      count(*) filter (where s.evidence_kind='comment') as comments,
      sum(s.reactions) filter (where s.evidence_kind='post')::bigint as reactions,
      sum(s.shares) filter (where s.evidence_kind='post')::bigint as shares
    from public.signals s cross join bounds b
    where s.workspace_id=wid and s.dismissed_at is null
      and s.observed_at >= ((b.today-29)::timestamp at time zone 'UTC')
      and s.observed_at < ((b.today+1)::timestamp at time zone 'UTC')
    group by 1
  )
  select b.today-d.days_ago,coalesce(a.posts,0),coalesce(a.comments,0),a.reactions,a.shares
  from bounds b cross join generate_series(29,0,-1) d(days_ago)
  left join activity a on a.collected=b.today-d.days_ago
  order by 1
$$;

revoke all on function public.listening_activity(uuid) from public,anon,authenticated;
grant execute on function public.listening_activity(uuid) to authenticated;
