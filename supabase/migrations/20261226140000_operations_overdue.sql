-- Operations overview shows how many of the period's open tasks are past their due date, not only the five listed.
set local lock_timeout='4s';

create function pg_temp.patch(fn regprocedure,before_text text,after_text text) returns void language plpgsql as $$
declare body text:=pg_get_functiondef(fn);
begin
  if strpos(body,before_text)=0 then raise exception '% changed near: %',fn,left(before_text,80); end if;
  execute replace(body,before_text,after_text);
end $$;

select pg_temp.patch('public.mission_control_period(uuid,boolean,boolean,boolean,date,date)',
  $q$as finished,
      count(review_rating) as rated$q$,
  $q$as finished,
      count(*) filter(where status not in ('approved','done') and due_on<(statement_timestamp() at time zone 'Africa/Cairo')::date) as overdue,
      count(review_rating) as rated$q$);

drop function pg_temp.patch(regprocedure,text,text);
