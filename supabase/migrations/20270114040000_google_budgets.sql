-- Google gives only the present budget, so a budget is right only for a day that was read on the next day of the account.
-- From 20261215110001 on the first saved budget stays, so the wrong older ones have to go once.
update public.google_report_days d set metrics=d.metrics-'dailyBudget'
  from public.google_report_mappings m
  where m.id=d.mapping_id and m.source='ads' and d.metrics?'dailyBudget'
    and (d.synced_at at time zone coalesce(m.timezone,'UTC'))::date-1<>d.report_date;
