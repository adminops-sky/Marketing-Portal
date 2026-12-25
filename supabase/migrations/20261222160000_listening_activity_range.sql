-- Keep one point per Cairo day for a year, then group adjacent days so a
-- multi-year request cannot be silently truncated by the REST row limit.
create function public.listening_activity_range(wid uuid, from_day date, to_day date)
returns table(day date,through_day date,posts bigint,comments bigint,reactions bigint,shares bigint)
language plpgsql stable security invoker set search_path='' as $$
declare stride integer;
begin
  if from_day is null or to_day is null or from_day<date '0001-01-01'
    or to_day>date '9999-12-31' or to_day<from_day then raise invalid_parameter_value; end if;
  stride:=1+(to_day-from_day)/366;
  return query
    with activity as (
      select ((s.observed_at at time zone 'Africa/Cairo')::date-from_day)/stride as bucket,
        count(*) filter(where s.evidence_kind='post') as posts,
        count(*) filter(where s.evidence_kind='comment') as comments,
        sum(s.reactions) filter(where s.evidence_kind='post')::bigint as reactions,
        sum(s.shares) filter(where s.evidence_kind='post')::bigint as shares
      from public.signals s
      where s.workspace_id=wid and s.dismissed_at is null
        and s.observed_at>=from_day::timestamp at time zone 'Africa/Cairo'
        and s.observed_at<(to_day+1)::timestamp at time zone 'Africa/Cairo'
        and s.observed_at<=statement_timestamp()
      group by 1
    )
    select from_day+n*stride,least(to_day,from_day+(n+1)*stride-1),
      coalesce(a.posts,0),coalesce(a.comments,0),a.reactions,a.shares
    from generate_series(0,(to_day-from_day)/stride) n
    left join activity a on a.bucket=n order by n;
end $$;
revoke all on function public.listening_activity_range(uuid,date,date) from public,anon,service_role;
grant execute on function public.listening_activity_range(uuid,date,date) to authenticated;
