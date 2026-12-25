\ir ids.sql
set statement_timeout='12s';
set application_name='waiting_claim';
do $$
begin
  loop
    perform pg_stat_clear_snapshot();
    exit when exists(select from pg_stat_activity where application_name='holding_claim');
    perform pg_sleep(0.01);
  end loop;
end $$;
set role authenticated;
set request.jwt.claim.sub=:'bob';
select 1 / (public.crm_queue_action(:'wid',:'lead','claim') is false)::int;
select 1 / ((public.crm_record(:'wid',:'lead','read') is null and
  public.crm_queue(:'wid')='[]'::jsonb) is true)::int;
reset role;
select 1 / ((select count(*) from private.crm_activity where lead_id=:'lead' and kind='claim')=1
  and exists(select from public.crm_leads where id=:'lead' and owner_id=:'alice' and not released)
  and exists(select from private.crm_journeys where lead_id=:'lead' and assigned_at is not null))::int;
