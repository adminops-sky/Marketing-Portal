-- Phase 3: the six findings of the security test, and one slow search.
-- 1. A person opens at most 100 hidden numbers a day.   2. The log of opened numbers has pages and a count per person.
-- 3. CRM changes and exports get the portal's limits per minute.   4. An Owner may change the built-in roles.
-- 5. Nine time and dashboard functions refuse outsiders.   6. A started account is locked only for the person who started it.
set local lock_timeout='4s';

create function pg_temp.patch(fn regprocedure,before_text text,after_text text) returns void language plpgsql as $$
declare body text:=pg_get_functiondef(fn);
begin
  if (length(body)-length(replace(body,before_text,'')))/length(before_text)<>1 then raise exception '% changed near: %',fn,left(before_text,80); end if;
  execute replace(body,before_text,after_text);
end $$;

-- 1. The day is a Cairo day. The lock makes requests of one person wait for each other, so a script cannot slip past the count.
create index crm_phone_views_person on private.crm_phone_views(viewed_by,viewed_at);
select pg_temp.patch('private.crm_phone(uuid,text,uuid)','  insert into private.crm_phone_views',$q$  perform pg_advisory_xact_lock(hashtextextended('crm-phones/'||auth.uid(),0));
  if (select count(*) from private.crm_phone_views where viewed_by=auth.uid()
    and viewed_at>=date_trunc('day',now() at time zone 'Africa/Cairo') at time zone 'Africa/Cairo')>=100 then raise sqlstate 'PT429'; end if;
  insert into private.crm_phone_views$q$);

-- 2. One page of the log, newest first, and how many numbers each person opened today and in total.
create function private.crm_phone_log(wid uuid,page_index integer,page_size integer) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare entries bigint; page_shown bigint;
begin
  if (private.crm_context(wid)->'permissions' ? 'roles') is not true then raise insufficient_privilege; end if;
  if (page_size in (10,30,50,100)) is not true then raise check_violation; end if;
  select count(*) into entries from private.crm_phone_views where workspace_id=wid;
  page_shown:=least(greatest(coalesce(page_index,0),0),greatest(0,(entries-1)/page_size));
  return jsonb_build_object('total',entries,'page',page_shown,
    'rows',coalesce((select jsonb_agg(to_jsonb(v)-'id' order by v.at desc,v.id desc) from (
      select x.id,x.viewed_at at,x.viewed_by actor,x.kind,x.phone,l.number lead from private.crm_phone_views x
      left join public.crm_lead_records l on x.kind='lead' and l.workspace_id=wid and l.id=x.record_id
      where x.workspace_id=wid order by x.viewed_at desc,x.id desc limit page_size offset page_shown*page_size) v),'[]'),
    'people',coalesce((select jsonb_agg(p order by p.today desc,p.total desc,p.actor) from (
      select viewed_by actor,count(*) filter(where viewed_at>=date_trunc('day',now() at time zone 'Africa/Cairo') at time zone 'Africa/Cairo') today,count(*) total
      from private.crm_phone_views where workspace_id=wid group by 1) p),'[]'));
end $$;
create function public.crm_phone_log(wid uuid,page_index integer,page_size integer) returns jsonb language sql stable set search_path='' as $$ select private.crm_phone_log(wid,page_index,page_size) $$;
-- The settings carried the latest 100 entries to four pages. Only the log page reads them now.
select pg_temp.patch('private.crm_settings(uuid)',$q$,
    'phones',coalesce((select jsonb_agg(h order by at desc) from (
      select x.viewed_at at,x.viewed_by actor,x.kind,x.phone,l.number lead from private.crm_phone_views x
      left join public.crm_lead_records l on x.kind='lead' and l.workspace_id=wid and l.id=x.record_id
      where x.workspace_id=wid order by x.viewed_at desc limit 100) h),'[]')$q$,'');

-- 3. 60 changes and 10 exports a minute for one person in one workspace, counted like everywhere else in the portal.
-- Each check stands after the access check, so a refusal stays a refusal. Reading and previews are not counted.
-- An import is one action that sends a request per 100 rows, and only administrators can start it: it is not counted either.
do $$
declare
  stop constant text:=$q$ and not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429'; end if;
$q$;
  export constant text:=$q$ and not private.consume_budget(auth.uid(),wid,'export') then raise sqlstate 'PT429'; end if;
$q$;
begin
  -- A request that was already answered gets its first answer again and is not a new change.
  perform pg_temp.patch('private.crm_command(uuid,uuid,jsonb)',$q$  if cmd->>'kind' in ('qualify','approve') then$q$,$q$  if private.crm_context(wid) is not null and not exists(select from private.crm_requests r where r.workspace_id=wid and r.actor=auth.uid() and r.token=$2)
   $q$||stop||$q$  if cmd->>'kind' in ('qualify','approve') then$q$);
  -- Handing the lead on is part of the same decision, so it skips the count in crm_command.
  perform pg_temp.patch('private.crm_intake(uuid,jsonb)','perform private.crm_command(wid,','perform private.crm_before_assistant(wid,');
  perform pg_temp.patch('private.crm_intake_current(uuid,jsonb)',$q$    if v is null then raise insufficient_privilege; end if;
$q$,$q$    if v is null then raise insufficient_privilege; end if;
    if op not in ('preview','import')$q$||stop);
  perform pg_temp.patch('private.crm_update(uuid,uuid,jsonb)','  insert into private.crm_config(workspace_id,revision)','  if true'||stop||'  insert into private.crm_config(workspace_id,revision)');
  perform pg_temp.patch('private.crm_recycle(uuid,jsonb)',$q$  lid:=(cmd->>'id')::uuid;$q$,'  if true'||stop||$q$  lid:=(cmd->>'id')::uuid;$q$);
  perform pg_temp.patch('private.crm_automation(uuid,jsonb)',$q$    perform pg_advisory_xact_lock(hashtextextended(wid::text,42));$q$,
    '    if true'||stop||$q$    perform pg_advisory_xact_lock(hashtextextended(wid::text,42));$q$);
  perform pg_temp.patch('private.crm_social(uuid,jsonb)',$q$  if op='data' then$q$,$q$  if op not in ('data','review')$q$||stop||$q$  if op='data' then$q$);
  perform pg_temp.patch('private.crm_targets(uuid,jsonb)',$q$  if op='delete' then$q$,$q$  if op in ('save','delete')$q$||stop||$q$  if op='delete' then$q$);
  perform pg_temp.patch('private.crm_wa(uuid,jsonb)',$q$  if op='open' then$q$,$q$  if op in ('open','settings','apply','dismiss')$q$||stop||$q$  if op='open' then$q$);
  perform pg_temp.patch('private.crm_saved(uuid,jsonb)',$q$  if cmd->>'kind'='save' then$q$,'  if true'||stop||$q$  if cmd->>'kind'='save' then$q$);
  perform pg_temp.patch('private.crm_staff_alerts(uuid,jsonb)',$q$  if op<>'read' then perform$q$,$q$  if op<>'read'$q$||stop||$q$  if op<>'read' then perform$q$);
  -- Suggestions of the assistant already have their own limit a month.
  perform pg_temp.patch('private.crm_ai(uuid,jsonb)',$q$    if cmd->>'revision' is distinct from$q$,'    if true'||stop||$q$    if cmd->>'revision' is distinct from$q$);

  perform pg_temp.patch('private.crm_export_leads(uuid,uuid[])','  select coalesce(jsonb_agg(','  if true'||export||'  select coalesce(jsonb_agg(');
  perform pg_temp.patch('private.crm_report(uuid,jsonb,boolean)','  if download then','  if download'||export||'  if download then');
  perform pg_temp.patch('private.crm_reports(uuid,text,boolean)','  if download then','  if download'||export||'  if download then');
end $$;

-- 4. An Owner manages everyone below them, so they may change every built-in role except Owner. Nothing changes for Admins.
create or replace function private.may_configure_builtin(wid uuid,builtin_role text) returns boolean language sql stable set search_path='' as $$
  select private.permission_group_manager(wid,auth.uid()) and (private.is_platform_admin()
    or case private.workspace_role(wid) when 'owner' then builtin_role<>'owner' when 'admin' then builtin_role not in ('owner','admin','md') else false end)
$$;

-- 5. Row security already kept the data back. Now these say so, like the CRM functions do.
create function private.require_workspace_access(wid uuid) returns void language plpgsql stable security definer set search_path='' as $$
begin
  if private.workspace_role(wid) is null or private.current_account_is_approved() is not true then raise insufficient_privilege; end if;
end $$;
do $$
declare guard constant text:=E'  select private.require_workspace_access(wid);\n'; fn text;
begin
  perform pg_temp.patch('public.overview(uuid)',E'\n  select jsonb_build_object(\n    ''signals''',E'\n'||guard||E'  select jsonb_build_object(\n    ''signals''');
  perform pg_temp.patch('public.mission_control_summary(uuid,boolean,boolean,boolean)','  with clock as (',guard||'  with clock as (');
  perform pg_temp.patch('public.mission_control_period(uuid,boolean,boolean,boolean,date,date)','  perform private.check_dashboard_days(',replace(guard,'select','perform')||'  perform private.check_dashboard_days(');
  perform pg_temp.patch('public.listening_activity_range(uuid,date,date)','  if from_day is null',replace(guard,'select','perform')||'  if from_day is null');
  perform pg_temp.patch('public.time_log(uuid,text,text,text,text,integer)','  with anchor as (',guard||'  with anchor as (');
  perform pg_temp.patch('public.time_insights(uuid,text,text,text,text,integer,date,date,uuid,uuid)','  with anchor as (',guard||'  with anchor as (');
  foreach fn in array array['listening_activity(uuid)','time_log_duration(uuid,text,text,text,text,integer,bigint,bigint,boolean,integer,text)',
    'task_time_duration(uuid,text,text,text,integer,bigint,bigint,boolean,integer,text)'] loop
    perform pg_temp.patch(('public.'||fn)::regprocedure,'  with bounds as (',guard||'  with bounds as (');
  end loop;
end $$;

-- 6. The condition is part of the lock now, so a stranger's request locks nothing. The answer stays the same for "not yours" and "does not exist".
select pg_temp.patch('private.cancel_platform_user_creation(uuid,uuid)',$q$  select u.raw_app_meta_data->'portal_account_creation' into marker from auth.users u where u.id=member for update;
  if not found or marker->>'actor' is distinct from actor::text or marker->>'ticket' is distinct from ticket::text then return false; end if;$q$,
  $q$  perform 1 from auth.users u where u.id=member and u.raw_app_meta_data#>>'{portal_account_creation,actor}'=actor::text
    and u.raw_app_meta_data#>>'{portal_account_creation,ticket}'=ticket::text for update;
  if not found then return false; end if;$q$);
select pg_temp.patch('private.cancel_platform_user_creation(uuid,uuid)','; marker jsonb;',';');

-- 7. Found by the speed test: the 9-digit rule of phase 3 made this older search look through all contacts again for every lead.
-- The rule is the same, but now it is only asked for the numbers that match.
select pg_temp.patch('private.crm_list_desk(uuid,text,text,text,integer)',$q$(l.owner_id=actor or length(ltrim(query,'+'))>=9)$q$,$q$(length(ltrim(query,'+'))>=9
          or exists(select from public.crm_lead_records o where o.workspace_id=wid and o.id=j.lead_id and o.owner_id=actor))$q$);

revoke all on function private.crm_phone_log(uuid,integer,integer),public.crm_phone_log(uuid,integer,integer),private.require_workspace_access(uuid) from public,anon,authenticated,service_role;
grant execute on function private.crm_phone_log(uuid,integer,integer),public.crm_phone_log(uuid,integer,integer),private.require_workspace_access(uuid) to authenticated;
drop function pg_temp.patch(regprocedure,text,text);
notify pgrst,'reload schema';
