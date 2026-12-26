-- Lists can be sorted by their column headings and show how many rows there are. Adds no table and changes no access rule.
-- Every new argument has a default, so the version of the portal that is live now keeps working.
set local lock_timeout='4s';

create function pg_temp.patch(fn regprocedure,before_text text,after_text text) returns void language plpgsql as $$
declare body text:=pg_get_functiondef(fn);
begin
  if strpos(body,before_text)=0 then raise exception '% changed near: %',fn,left(before_text,80); end if;
  execute replace(body,before_text,after_text);
end $$;

-- A leading "-" means descending. A sort that is not listed gives the usual order.
-- 1. Time log.
select pg_temp.patch('public.time_log_duration(uuid,text,text,text,text,integer,bigint,bigint,boolean,integer)',
  'page_size integer DEFAULT 25)','page_size integer DEFAULT 25, sort_by text DEFAULT NULL)');
drop function public.time_log_duration(uuid,text,text,text,text,integer,bigint,bigint,boolean,integer);
select pg_temp.patch('public.time_log_duration(uuid,text,text,text,text,integer,bigint,bigint,boolean,integer,text)',
  $q$select * from visible order by started_at desc,id desc$q$,$q$select *,row_number() over(order by
      case sort_by when 'started' then started_at end,
      case sort_by when 'seconds' then elapsed_seconds end,case sort_by when '-seconds' then elapsed_seconds end desc,
      case sort_by when 'status' then review_status end,case sort_by when '-status' then review_status end desc,
      started_at desc,id desc) as place from visible order by place$q$);
select pg_temp.patch('public.time_log_duration(uuid,text,text,text,text,integer,bigint,bigint,boolean,integer,text)',
  'order by s.started_at desc,s.id desc)','order by s.place)');

-- 2. Time by task.
select pg_temp.patch('public.task_time_duration(uuid,text,text,text,integer,bigint,bigint,boolean,integer)',
  'page_size integer DEFAULT 25)','page_size integer DEFAULT 25, sort_by text DEFAULT NULL)');
drop function public.task_time_duration(uuid,text,text,text,integer,bigint,bigint,boolean,integer);
select pg_temp.patch('public.task_time_duration(uuid,text,text,text,integer,bigint,bigint,boolean,integer,text)',
  'select * from filtered order by seconds desc,id limit',$q$select *,row_number() over(order by
      case sort_by when 'title' then lower(title) end,case sort_by when '-title' then lower(title) end desc,
      case sort_by when 'entries' then entries end,case sort_by when '-entries' then entries end desc,
      case sort_by when 'approved' then approved_seconds end,case sort_by when '-approved' then approved_seconds end desc,
      case sort_by when 'seconds' then seconds end,seconds desc,id) as place from filtered order by place limit$q$);
select pg_temp.patch('public.task_time_duration(uuid,text,text,text,integer,bigint,bigint,boolean,integer,text)',
  $q$'approvedSeconds',approved_seconds) order by seconds desc,id)$q$,$q$'approvedSeconds',approved_seconds) order by place)$q$);

-- 3. Current assignments. One function now serves the list with and without a search, so the title may be null.
--    The period and duration versions stay for the portal that is live now.
select pg_temp.patch('private.command_center_search_tasks(uuid,uuid,text,integer,date,date,bigint,bigint,boolean,text)',
  'query_text text)','query_text text, page_size integer DEFAULT 12, sort_by text DEFAULT NULL)');
drop function public.command_center_search_tasks(uuid,uuid,text,integer,date,date,bigint,bigint,boolean,text);
drop function private.command_center_search_tasks(uuid,uuid,text,integer,date,date,bigint,bigint,boolean,text);
select pg_temp.patch('private.command_center_search_tasks(uuid,uuid,text,integer,date,date,bigint,bigint,boolean,text,integer,text)',
  'if needle is null or length(needle) not between 1 and 80 then','if length(needle) not between 1 and 80 or page_size is null or page_size not between 1 and 100 then');
select pg_temp.patch('private.command_center_search_tasks(uuid,uuid,text,integer,date,date,bigint,bigint,boolean,text,integer,text)',
  'and strpos(lower(t.title),needle)>0','and (needle is null or strpos(lower(t.title),needle)>0)');
select pg_temp.patch('private.command_center_search_tasks(uuid,uuid,text,integer,date,date,bigint,bigint,boolean,text,integer,text)',
  't.seconds,t.created_at
      from filtered t order by t.due_on nulls last,t.created_at desc,t.id limit 12 offset (page_number-1)*12',
  $q$t.seconds,t.created_at,row_number() over(order by
        case sort_by when 'title' then lower(t.title) end,case sort_by when '-title' then lower(t.title) end desc,
        case sort_by when 'status' then array_position(steps,t.status) end,case sort_by when '-status' then array_position(steps,t.status) end desc,
        case sort_by when 'seconds' then t.seconds end,case sort_by when '-seconds' then t.seconds end desc nulls last,
        case sort_by when '-due' then t.due_on end desc nulls last,
        t.due_on nulls last,t.created_at desc,t.id) as place
      from filtered t order by place limit page_size offset (page_number-1)*page_size$q$);
select pg_temp.patch('private.command_center_search_tasks(uuid,uuid,text,integer,date,date,bigint,bigint,boolean,text,integer,text)',
  'jsonb_agg(to_jsonb(p) order by p.due nulls last,p.created_at desc,p.id)',$q$jsonb_agg(to_jsonb(p)-'place' order by p.place)$q$);
select pg_temp.patch('private.command_center_search_tasks(uuid,uuid,text,integer,date,date,bigint,bigint,boolean,text,integer,text)',
  'needle text := lower(btrim(query_text));',$q$needle text := lower(btrim(query_text));
  steps constant text[] := array['backlog','todo','doing','changes','review','approved','done'];$q$);
create function public.command_center_search_tasks(wid uuid,person uuid,stage text,page_number integer,from_day date,to_day date,
  min_seconds bigint,max_seconds bigint,exclusive_max boolean,query_text text,page_size integer default 12,sort_by text default null)
returns jsonb language sql stable security invoker set search_path='' as $$
  select private.command_center_search_tasks(wid,person,stage,page_number,from_day,to_day,min_seconds,max_seconds,exclusive_max,query_text,page_size,sort_by)
$$;

-- 4. Deals. The rows already hold only deals this person may see, and other lists have no deal to sort by.
select pg_temp.patch('private.crm_find(uuid,text,jsonb,integer)',$q$('oldest','assigned','assigned_oldest')$q$,
  $q$('oldest','assigned','assigned_oldest','value','-value','expected','-expected','actual','-actual')$q$);
select pg_temp.patch('private.crm_find(uuid,text,jsonb,integer)',$q$case f_sort when 'oldest' then received_at$q$,
  $q$case f_sort when 'value' then (deal->>'value')::numeric end,case f_sort when '-value' then (deal->>'value')::numeric end desc nulls last,
        case f_sort when 'expected' then (deal->>'expected')::timestamptz when 'actual' then (deal->>'actual')::timestamptz end,
        case f_sort when '-expected' then (deal->>'expected')::timestamptz when '-actual' then (deal->>'actual')::timestamptz end desc nulls last,
        case f_sort when 'oldest' then received_at$q$);

-- 5. Deleted leads, and the list for roles without contact access, now say how many there are.
select pg_temp.patch('private.crm_recycle(uuid,jsonb)','skip_rows int;','skip_rows int; total_rows bigint;');
select pg_temp.patch('private.crm_recycle(uuid,jsonb)',$q$select coalesce(jsonb_agg(to_jsonb(r)),'[]') into rows_arg from ($q$,
  $q$select coalesce(jsonb_agg(to_jsonb(r)-'total'),'[]'),coalesce(max(total),0) into rows_arg,total_rows from ($q$);
select pg_temp.patch('private.crm_recycle(uuid,jsonb)','p.name,p.phone,j.closed
','p.name,p.phone,j.closed,count(*) over() as total
');
select pg_temp.patch('private.crm_recycle(uuid,jsonb)',$q$'size',page_size)$q$,$q$'size',page_size,'total',total_rows)$q$);

-- 6. Pending invitations return the total in every row, as account approvals do. A new column needs a new function.
do $$
declare body text:=pg_get_functiondef('private.platform_pending_invitations(uuid,text,text,integer,integer)'::regprocedure);
begin
  if strpos(body,'can_resend boolean)')=0 or strpos(body,'or i.invited_by=auth.uid())
  from')=0 then raise exception 'platform_pending_invitations changed'; end if;
  drop function public.platform_pending_invitations(uuid,text,text,integer,integer);
  drop function private.platform_pending_invitations(uuid,text,text,integer,integer);
  execute replace(replace(body,'can_resend boolean)','can_resend boolean, total bigint)'),'or i.invited_by=auth.uid())
  from','or i.invited_by=auth.uid()),count(*) over()
  from');
end $$;
create function public.platform_pending_invitations(wid uuid,stage text,search_text text,page_number integer,page_size integer default 15)
returns table(invitation_id uuid,workspace_id uuid,workspace_name text,email text,member_role text,invited_at timestamptz,
  expires_at timestamptz,onboarding text,delivery text,can_resend boolean,total bigint)
language sql stable set search_path='' as $$
  select * from private.platform_pending_invitations(wid,stage,search_text,page_number,page_size) $$;

revoke all on function public.time_log_duration(uuid,text,text,text,text,integer,bigint,bigint,boolean,integer,text),
  public.task_time_duration(uuid,text,text,text,integer,bigint,bigint,boolean,integer,text),
  private.command_center_search_tasks(uuid,uuid,text,integer,date,date,bigint,bigint,boolean,text,integer,text),
  public.command_center_search_tasks(uuid,uuid,text,integer,date,date,bigint,bigint,boolean,text,integer,text),
  private.platform_pending_invitations(uuid,text,text,integer,integer),public.platform_pending_invitations(uuid,text,text,integer,integer)
  from public,anon,authenticated,service_role;
grant execute on function public.time_log_duration(uuid,text,text,text,text,integer,bigint,bigint,boolean,integer,text),
  public.task_time_duration(uuid,text,text,text,integer,bigint,bigint,boolean,integer,text),
  private.command_center_search_tasks(uuid,uuid,text,integer,date,date,bigint,bigint,boolean,text,integer,text),
  public.command_center_search_tasks(uuid,uuid,text,integer,date,date,bigint,bigint,boolean,text,integer,text),
  private.platform_pending_invitations(uuid,text,text,integer,integer),public.platform_pending_invitations(uuid,text,text,integer,integer)
  to authenticated;

drop function pg_temp.patch(regprocedure,text,text);
notify pgrst,'reload schema';
