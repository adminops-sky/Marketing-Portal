\ir ids.sql
set request.jwt.claim.sub=:'admin';
create function pg_temp.measure(label text, query text, expected int) returns void language plpgsql as $$
declare
  samples float8[] := '{}';
  started timestamptz;
  actual int;
  p50 numeric;
  p95 numeric;
begin
  for n in 0..20 loop
    started:=clock_timestamp();
    execute query into actual;
    if n>0 then samples:=array_append(samples,extract(epoch from clock_timestamp()-started)*1000); end if;
    if actual is distinct from expected then raise exception '% expected %, got %',label,expected,actual; end if;
  end loop;
  select percentile_disc(0.5) within group(order by ms),percentile_disc(0.95) within group(order by ms)
    into p50,p95 from unnest(samples) ms;
  raise notice '% p50=% ms p95=% ms',label,p50,p95;
end $$;
set client_min_messages=notice;
set role authenticated;
-- Measure the actual authenticated endpoints including serialization into JSONB.
set statement_timeout='120s';
select pg_temp.measure('Paged list',format('select jsonb_array_length(public.crm_list_desk(%L,''crmLeads'','''','''',0)->''leads'')',:'wid'),50);
select pg_temp.measure('Search',format('select (public.crm_list_desk(%L,''crmLeads'',''camera'','''',0)#>>''{listing,total}'')::int',:'wid'),:size/100-1);
select pg_temp.measure('Team Today',format('select (public.crm_list_desk(%L,''crmTeamToday'','''','''',0)#>>''{listing,total}'')::int',:'wid'),:size*9/10);
select pg_temp.measure('All-time dashboard',format('select (public.crm_reports(%L)#>>''{totals,inquiries}'')::int',:'wid'),:size*9/10);
select pg_temp.measure('Filtered list',format('select (public.crm_find(%L,''crmLeads'',''{"q":"camera"}'',0)#>>''{listing,total}'')::int',:'wid'),:size/100-1);
select pg_temp.measure('Today',format('select jsonb_array_length(public.crm_find(%L,''crmToday'',''{}'',0)->''leads'')',:'wid'),50);
select pg_temp.measure('Highest risk',format('select jsonb_array_length(public.crm_find(%L,''crmLeads'',''{"sort":"risk"}'',0)->''leads'')',:'wid'),50);
select pg_temp.measure('Report',format('select (public.crm_report(%L,''{}'',false)#>>''{totals,inquiries}'')::int',:'wid'),:size*9/10);
select pg_temp.measure('Deals',format('select jsonb_array_length(public.crm_find(%L,''crmDeals'',''{}'',0)#>''{listing,deals,rows}'')',:'wid'),50);
select pg_temp.measure('Deals board',format('select jsonb_array_length(public.crm_find(%L,''crmDeals'',''{"as":"board"}'',0)#>''{listing,deals,rows}'')',:'wid'),175);
explain (analyze,buffers,costs off) select public.crm_reports(:'wid');
