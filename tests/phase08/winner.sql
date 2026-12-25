\ir ids.sql
begin;
set statement_timeout='10s';
set role authenticated;
set request.jwt.claim.sub=:'alice';
select 1 / (public.crm_queue_action(:'wid',:'lead','claim') is true)::int;
reset role;
set application_name='holding_claim';
do $$
begin
  loop
    perform pg_stat_clear_snapshot();
    exit when exists(select from pg_stat_activity where application_name='waiting_claim'
      and pg_backend_pid()=any(pg_blocking_pids(pid)));
    perform pg_sleep(0.01);
  end loop;
end $$;
commit;
