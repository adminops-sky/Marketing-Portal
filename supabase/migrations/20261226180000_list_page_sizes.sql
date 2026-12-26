-- Lists can show 10, 30, 50 or 100 rows. Adds no table and changes no access rule.
-- Every new argument has a default, so the version of the portal that is live now keeps working.
set local lock_timeout='4s';

create function pg_temp.patch(fn regprocedure,before_text text,after_text text) returns void language plpgsql as $$
declare body text:=pg_get_functiondef(fn);
begin
  if strpos(body,before_text)=0 then raise exception '% changed near: %',fn,left(before_text,80); end if;
  execute replace(body,before_text,after_text);
end $$;

-- 1. CRM lists. The size travels with the filters and is checked like one.
select pg_temp.patch('private.crm_filter_valid(jsonb)',$q$'feedback','has']$q$,$q$'feedback','has','size']$q$);
select pg_temp.patch('private.crm_find(uuid,text,jsonb,integer)',$q$
  f_sort:=filter->>'sort';$q$,$q$
  if filter->>'size' not in ('10','30','50','100') then raise check_violation; end if;
  page_size:=coalesce((filter->>'size')::int,page_size);
  f_sort:=filter->>'sort';$q$);
select pg_temp.patch('private.crm_find(uuid,text,jsonb,integer)',$q$'size',page_size,$q$,$q$'size',page_size,'sizes','[10,30,50,100]'::jsonb,$q$);

-- 2. Deleted leads and the list for roles without contact access. The default moves from 25 to 30.
select pg_temp.patch('private.crm_recycle(uuid,jsonb)',$q$skip_rows int;$q$,$q$skip_rows int; page_size int:=coalesce((cmd->>'size')::int,30);$q$);
select pg_temp.patch('private.crm_recycle(uuid,jsonb)',$q$(cmd->>'page')::int))*25;$q$,$q$(cmd->>'page')::int))*page_size;
    if page_size not in (10,30,50,100) then raise check_violation; end if;$q$);
select pg_temp.patch('private.crm_recycle(uuid,jsonb)',$q$limit 26 offset skip_rows$q$,$q$limit page_size+1 offset skip_rows$q$);
select pg_temp.patch('private.crm_recycle(uuid,jsonb)',$q$'rows',rows_arg-25,'more',jsonb_array_length(rows_arg)>25)$q$,
  $q$'rows',rows_arg-page_size,'more',jsonb_array_length(rows_arg)>page_size,'size',page_size)$q$);

-- 3. Import history could show only the latest 30 imports.
select pg_temp.patch('private.crm_intake(uuid,jsonb)',$q$run_arg uuid:=(cmd->>'run')::uuid;$q$,$q$run_arg uuid:=(cmd->>'run')::uuid;
  page_size int:=coalesce((cmd->>'size')::int,30);$q$);
select pg_temp.patch('private.crm_intake(uuid,jsonb)',$q$'{"page":"crmImports"}');
    return result||$q$,$q$'{"page":"crmImports"}');
    if page_size not in (10,30,50,100) then raise check_violation; end if;
    return result||jsonb_build_object('total',(select count(distinct coalesce(run,id)) from private.crm_batches where workspace_id=wid))||$q$);
select pg_temp.patch('private.crm_intake(uuid,jsonb)',$q$order by 3 desc limit case when cmd->>'page'='crmImports' then 1 else 30 end)$q$,
  $q$order by 3 desc,1 limit case when cmd->>'page'='crmImports' then 1 else page_size end
            offset least(999999,greatest(0,(cmd->>'index')::int))*page_size)$q$);

-- 4. Platform lists take the size as a new last argument.
select pg_temp.patch('private.pending_account_approvals(integer)','(page_offset integer)','(page_offset integer,page_size integer default 30)');
select pg_temp.patch('private.pending_account_approvals(integer,integer)','limit 30','limit least(greatest(page_size,1),100)');
create function public.pending_account_approvals(page_offset integer,page_size integer default 30)
returns table(user_id uuid,email text,requested_at timestamptz,email_confirmed boolean,total bigint)
language sql stable set search_path='' as $$ select * from private.pending_account_approvals(page_offset,page_size) $$;
drop function public.pending_account_approvals(integer);
drop function private.pending_account_approvals(integer);

select pg_temp.patch('private.platform_user_log_page(text,text,bigint,boolean,date,date)','from_day date, to_day date)','from_day date, to_day date, page_size integer default 30)');
select pg_temp.patch('private.platform_user_log_page(text,text,bigint,boolean,date,date,integer)','limit 31','limit least(greatest(page_size,1),100)+1');
create function public.platform_user_log_page(category text,person text,before_event bigint,removed boolean,from_day date,to_day date,page_size integer default 30)
returns jsonb language sql stable set search_path='' as $$
  select private.platform_user_log_page(category,person,before_event,removed,from_day,to_day,page_size) $$;
drop function public.platform_user_log_page(text,text,bigint,boolean,date,date);
drop function private.platform_user_log_page(text,text,bigint,boolean,date,date);

-- The live portal shows 15 invitations a page and does not send a size, so that stays the default here.
select pg_temp.patch('private.platform_pending_invitations(uuid,text,text,integer)','page_number integer)','page_number integer, page_size integer default 15)');
select pg_temp.patch('private.platform_pending_invitations(uuid,text,text,integer,integer)','limit 16 offset 15*(',
  'limit least(greatest(page_size,1),100)+1 offset least(greatest(page_size,1),100)*(');
create function public.platform_pending_invitations(wid uuid,stage text,search_text text,page_number integer,page_size integer default 15)
returns table(invitation_id uuid,workspace_id uuid,workspace_name text,email text,member_role text,invited_at timestamptz,
  expires_at timestamptz,onboarding text,delivery text,can_resend boolean)
language sql stable set search_path='' as $$
  select * from private.platform_pending_invitations(wid,stage,search_text,page_number,page_size) $$;
drop function public.platform_pending_invitations(uuid,text,text,integer);
drop function private.platform_pending_invitations(uuid,text,text,integer);

revoke all on function private.pending_account_approvals(integer,integer),public.pending_account_approvals(integer,integer),
  private.platform_user_log_page(text,text,bigint,boolean,date,date,integer),public.platform_user_log_page(text,text,bigint,boolean,date,date,integer),
  private.platform_pending_invitations(uuid,text,text,integer,integer),public.platform_pending_invitations(uuid,text,text,integer,integer)
  from public,anon,authenticated,service_role;
grant execute on function private.pending_account_approvals(integer,integer),public.pending_account_approvals(integer,integer),
  private.platform_user_log_page(text,text,bigint,boolean,date,date,integer),public.platform_user_log_page(text,text,bigint,boolean,date,date,integer),
  private.platform_pending_invitations(uuid,text,text,integer,integer),public.platform_pending_invitations(uuid,text,text,integer,integer)
  to authenticated;

-- 5. These take the rows of one page, so their limits rise with the page size.
select pg_temp.patch('private.account_workspace_options(uuid[])','between 1 and 30','between 1 and 100');
select pg_temp.patch('private.staff_reporting_lines(uuid,uuid[])','cardinality(members)>50','cardinality(members)>100');
select pg_temp.patch('private.staff_reporting_options(uuid,uuid[])','cardinality(members)>50','cardinality(members)>100');
select pg_temp.patch('public.cancel_pending_invitations(jsonb)','between 1 and 15','between 1 and 100');
select pg_temp.patch('public.approve_time_entries(uuid,uuid[],integer)','between 1 and 25','between 1 and 100');

drop function pg_temp.patch(regprocedure,text,text);
notify pgrst,'reload schema';
