create function public.record_time(wid uuid, tid uuid, entry_note text, start_time timestamptz, end_time timestamptz)
returns uuid language plpgsql security definer set search_path='' as $$
declare actor uuid := auth.uid(); entry uuid;
begin
  if coalesce(private.workspace_role(wid),'viewer')='viewer' then raise insufficient_privilege; end if;
  if start_time is null or end_time is null or end_time <= start_time or
    end_time > clock_timestamp() or end_time-start_time > interval '24 hours'
  then raise check_violation using message='Invalid time window'; end if;
  perform pg_advisory_xact_lock(hashtextextended(actor::text,5));
  if exists (select 1 from public.time_entries e where e.user_id=actor and
    e.started_at < end_time and coalesce(e.ended_at,clock_timestamp()) > start_time)
  then raise exclusion_violation using message='Overlapping time entry'; end if;
  insert into public.time_entries(workspace_id,user_id,task_id,note,started_at,ended_at,elapsed_seconds,state)
  values (wid,actor,tid,coalesce(entry_note,''),start_time,end_time,floor(extract(epoch from end_time-start_time))::int,'stopped')
  returning id into entry;
  return entry;
end $$;
revoke execute on function public.record_time(uuid,uuid,text,timestamptz,timestamptz) from public, anon;
grant execute on function public.record_time(uuid,uuid,text,timestamptz,timestamptz) to authenticated;
