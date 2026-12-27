-- Reconcile the owner's selected dates to the workspace records in each profile.
\set ON_ERROR_STOP on
begin;
set local timezone='Africa/Cairo';
select demo.ident('ws',1) as wid,demo.ident('person',1,1) as owner_id \gset
create temporary table expected on commit drop as
  select window_days, count(t.id)::int as total, count(t.client_account_id)::int as direct from unnest(array[7,30,90]) window_days
  left join public.tasks t on t.workspace_id=:'wid' and t.created_at>=current_date-window_days+1
  group by window_days;
grant select on expected to authenticated;
set local request.jwt.claim.sub=:'owner_id';
set local role authenticated;
with reports as materialized (
  select window_days,total,direct,public.command_center_range_analytics(:'wid',current_date-window_days+1,current_date) doc
  from expected
) select window_days,total,doc#>>'{tasks,assigned}' as reported,
  1/(direct>0 and (select sum((a->>'assigned')::int) from jsonb_array_elements(doc->'accounts') a)
    is not distinct from direct)::int as client_totals_match,
  1/(coalesce((doc#>>'{tasks,assigned}')::int=total,false) and jsonb_array_length(doc->'members')=12)::int as matched
  from reports order by window_days;
rollback;

-- Check the personal dashboards against source assignments before assuming the
-- authenticated database role. A member cannot substitute a teammate's queue.
begin;
set local timezone='Africa/Cairo';
create temporary table personal_windows on commit drop as
  select p.w,p.n,p.user_id,demo.ident('ws',p.w) wid,days,
    count(t.id) filter(where t.status in ('backlog','todo','doing','changes')) active,
    count(t.id) filter(where t.status='review') review,
    count(t.id) filter(where t.status in ('approved','done')) finished,
    now_open.*
  from demo.people p cross join unnest(array[7,30,90]) days
  left join public.tasks t on t.workspace_id=demo.ident('ws',p.w) and t.assignee=p.user_id
    and t.created_at>=current_date-days+1 and t.created_at<=statement_timestamp() and t.status<>'cancelled'
  -- What is open now does not depend on the dates.
  cross join lateral (select count(*) open,count(*) filter(where o.status='review') waiting,
      count(*) filter(where o.due_on<current_date) overdue,(array_agg(o.id order by o.due_on nulls last,o.created_at desc,o.id))[1:5] queue
    from public.tasks o where o.workspace_id=demo.ident('ws',p.w) and o.assignee=p.user_id
      and o.status not in ('approved','done','cancelled')) now_open
  where p.n in (8,9,12)
  group by p.w,p.n,p.user_id,days,now_open.open,now_open.waiting,now_open.overdue,now_open.queue;
grant select on personal_windows to authenticated;
set local role authenticated;
do $$
declare r record; doc jsonb; ids uuid[];
begin
  if (select count(*) from personal_windows)<>36 then raise exception 'Missing dashboard windows'; end if;
  for r in select * from personal_windows order by w,n,days loop
    perform set_config('request.jwt.claim.sub',r.user_id::text,true);
    doc:=public.mission_control_period(r.wid,true,true,false,current_date-r.days+1,current_date);
    select array_agg((row->>'id')::uuid order by position) into ids from
      jsonb_array_elements(doc->'queue') with ordinality t(row,position);
    if (doc#>>'{review,active}')::int is distinct from r.active
      or (doc#>>'{review,in_review}')::int is distinct from r.review
      or (doc#>>'{review,finished}')::int is distinct from r.finished
      or (doc#>>'{review,open}')::int is distinct from r.open
      or (doc#>>'{review,waiting}')::int is distinct from r.waiting
      or (doc#>>'{review,overdue}')::int is distinct from r.overdue
      or jsonb_array_length(doc->'trend') is distinct from r.days or ids is distinct from r.queue
      then raise exception 'Personal scope mismatch in workspace %, staff %, days %',r.w,r.n,r.days; end if;
  end loop;
end $$;
rollback;
