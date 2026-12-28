-- Cleaning up happens once a night, and new tables start closed.
set local lock_timeout='4s';

do $$ begin
  if exists(select 1 from pg_extension where extname='pg_cron') then
    -- This job ran every minute. The log on screen already leaves out everything older than 30 days.
    perform cron.schedule('jupiter-user-event-retention','31 2 * * *','select private.prune_user_events()');
    -- These two lists were never cleaned: the counts for the limits of a minute, and the history of the jobs themselves.
    perform cron.schedule('portal-rate-limit-cleanup','37 2 * * *',$q$delete from private.api_rate_buckets where window_start<now()-interval '1 day'$q$);
    perform cron.schedule('portal-job-history-cleanup','43 2 * * *',$q$delete from cron.job_run_details where end_time<now()-interval '7 days'$q$);
  end if;
end $$;

-- A new table or sequence in public is closed for the browser until its own file opens it. Existing tables stay as they are.
alter default privileges in schema public revoke all on tables from anon,authenticated;
alter default privileges in schema public revoke all on sequences from anon,authenticated;
