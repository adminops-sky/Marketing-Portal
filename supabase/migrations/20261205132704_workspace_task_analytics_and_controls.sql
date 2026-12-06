set local lock_timeout='5s';

create unique index time_one_active_per_task on public.time_entries(user_id,workspace_id,task_id) nulls not distinct
  where state in ('running','paused');
drop index public.time_one_active_per_user;

create or replace function private.change_live_timer(wid uuid,command text,expected uuid,tid uuid,entry_note text,kind text,account uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); entry public.time_entries; stamp timestamptz;
begin
  if not private.current_account_is_approved() or not private.can_edit_workspace_feature(wid,'time')
    or coalesce(private.workspace_role(wid),'viewer')='viewer' then raise insufficient_privilege; end if;
  if command is null or command not in ('start','pause','resume','stop') then raise check_violation; end if;
  perform pg_advisory_xact_lock(hashtextextended(actor::text,5));
  if not private.current_account_is_approved() or not private.can_edit_workspace_feature(wid,'time')
    or coalesce(private.workspace_role(wid),'viewer')='viewer' then raise insufficient_privilege; end if;

  if command='start' then
    perform private.require_time_account(wid,account,null);
    if not private.can_use_workspace_feature(wid,'tasks') then raise insufficient_privilege; end if;
    if tid is null then raise sqlstate 'PT422' using message='Select a task before starting the timer'; end if;
    if kind is null or kind not in ('task','meeting') then raise check_violation; end if;
    perform 1 from public.tasks t where t.workspace_id=wid and t.id=tid and t.status<>'cancelled'
      and (private.is_platform_admin() or private.can_see_task(wid,t.assignee,t.created_by)) for share;
    if not found then raise foreign_key_violation using message='Select a visible task from this workspace'; end if;
    if not private.consume_budget(actor,wid,'mutation') then raise sqlstate 'PT429'; end if;
    stamp:=clock_timestamp();
    insert into public.time_entries(workspace_id,user_id,task_id,note,entry_kind,account_id,state,started_at,resumed_at)
      values(wid,actor,tid,coalesce(entry_note,''),kind,account,'running',stamp,stamp) returning * into entry;
  else
    select * into entry from public.time_entries where id=expected and workspace_id=wid and user_id=actor for update;
    if not found or entry.state='stopped' or
      (command='pause' and entry.state<>'running') or (command='resume' and entry.state<>'paused') then
      raise sqlstate 'PT409' using message='The active timer changed';
    end if;
    if not private.consume_budget(actor,wid,'mutation') then raise sqlstate 'PT429'; end if;
    stamp:=clock_timestamp();
    update public.time_entries set
      elapsed_seconds=entry.elapsed_seconds+coalesce(greatest(0,floor(extract(epoch from stamp-entry.resumed_at)))::int,0),
      resumed_at=case when command='resume' then stamp end,
      ended_at=case when command='stop' then stamp end,
      state=case command when 'pause' then 'paused' when 'resume' then 'running' else 'stopped' end
      where id=expected returning * into entry;
    if command='stop' then return null; end if;
  end if;
  return jsonb_build_object('id',entry.id,'task_id',entry.task_id,'note',entry.note,'state',entry.state,
    'elapsed_seconds',entry.elapsed_seconds,'resumed_at',entry.resumed_at);
end $$;

create or replace function public.start_account_time_entry(wid uuid,tid uuid,entry_note text,kind text,account uuid)
returns void language plpgsql security invoker set search_path='' as $$
begin
  perform private.change_live_timer(wid,'start',null,tid,entry_note,kind,account);
end $$;

-- Older clients send the task or omit it when controlling a single active timer.
create or replace function private.timer_command(wid uuid,command text,tid uuid,entry_note text)
returns void language plpgsql security definer set search_path='' as $$
declare timer_id uuid;
begin
  if command<>'start' then
    perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text,5));
    begin
      select id into strict timer_id from public.time_entries where workspace_id=wid and user_id=auth.uid()
        and state in ('running','paused') and (tid is null or task_id=tid);
    exception when too_many_rows or no_data_found then
      raise sqlstate 'PT409' using message='Choose a specific active timer';
    end;
  end if;
  perform private.change_live_timer(wid,command,timer_id,tid,entry_note,'task',null);
end $$;

-- Descendants (including the member) cannot supervise their own ancestor.
create function private.reporting_descendants(wid uuid, member uuid)
returns table(id uuid) language sql stable set search_path='' as $$
  with recursive reports(id) as (
    select member
    union
    select s.user_id from private.workspace_staff_settings s join reports r on r.id=s.reports_to
    where s.workspace_id=wid
  ) select id from reports
$$;

create function private.staff_reporting_options(wid uuid, members uuid[])
returns table(member_id uuid, options jsonb)
language plpgsql stable security definer set search_path='' as $$
begin
  if private.personnel_role(wid) is distinct from 'owner'
    or private.can_manage_workspace_feature(wid,'staff') is not true then raise insufficient_privilege; end if;
  if members is null or cardinality(members)>50 then raise invalid_parameter_value; end if;
  return query
    with directory as materialized (select * from private.staff_directory(wid))
    select d.member_id,coalesce((
      select jsonb_agg(jsonb_build_object('value',s.member_id,'label',coalesce(nullif(s.display_name,''),s.email,'Workspace member'))
        order by coalesce(nullif(s.display_name,''),s.email),s.member_id)
      from directory s where not exists(select 1 from private.reporting_descendants(wid,d.member_id) r where r.id=s.member_id)
    ),'[]'::jsonb)
    from directory d where d.member_id=any(members);
end $$;

create function private.set_staff_supervisor(wid uuid, member uuid, supervisor uuid, previous uuid)
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid();
begin
  if private.personnel_role(wid) is distinct from 'owner'
    or private.can_manage_workspace_feature(wid,'staff') is not true then raise insufficient_privilege; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,38));
  perform 1 from public.workspace_members m where m.workspace_id=wid and m.user_id in (actor,member,supervisor)
    order by m.user_id for update;
  if private.personnel_role(wid) is distinct from 'owner'
    or private.can_manage_workspace_feature(wid,'staff') is not true then raise insufficient_privilege; end if;
  if not exists(select 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=member)
    then raise no_data_found; end if;
  if (select s.reports_to from private.workspace_staff_settings s where s.workspace_id=wid and s.user_id=member)
    is distinct from previous then raise sqlstate 'PT409'; end if;
  if supervisor is not null then
    if not exists(select 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=supervisor)
      then raise foreign_key_violation; end if;
    if exists(select 1 from private.reporting_descendants(wid,member) where id=supervisor)
      then raise sqlstate 'PT409'; end if;
  end if;
  if not private.consume_budget(actor,wid,'mutation') then raise sqlstate 'PT429'; end if;
  insert into private.workspace_staff_settings(workspace_id,user_id,reports_to) values(wid,member,supervisor)
    on conflict(workspace_id,user_id) do update set reports_to=excluded.reports_to;
end $$;

create function public.staff_reporting_options(wid uuid,members uuid[])
returns table(member_id uuid,options jsonb) language sql stable security invoker set search_path='' as $$
  select * from private.staff_reporting_options(wid,members)
$$;
create function public.set_staff_supervisor(wid uuid,member uuid,supervisor uuid,previous uuid)
returns void language sql security invoker set search_path='' as $$
  select private.set_staff_supervisor(wid,member,supervisor,previous)
$$;
revoke all on function private.reporting_descendants(uuid,uuid),private.staff_reporting_options(uuid,uuid[]),
  private.set_staff_supervisor(uuid,uuid,uuid,uuid),public.staff_reporting_options(uuid,uuid[]),
  public.set_staff_supervisor(uuid,uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function private.staff_reporting_options(uuid,uuid[]),private.set_staff_supervisor(uuid,uuid,uuid,uuid),
  public.staff_reporting_options(uuid,uuid[]),public.set_staff_supervisor(uuid,uuid,uuid,uuid) to authenticated;

-- Filter and page current assignments within the same reporting scope as the charts.
create function private.command_center_task_page(wid uuid, person uuid, stage text, page_number integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  has_time boolean := private.can_use_workspace_feature(wid,'time');
  actor_role text := case when private.is_platform_admin() then 'owner' else (
    select m.role from public.workspace_members m where m.workspace_id=wid and m.user_id=auth.uid()) end;
begin
  if auth.uid() is null or private.oauth_client() is not null or not private.current_account_is_approved()
    or coalesce(actor_role,'') not in ('owner','admin','md','head','manager','lead')
    or not exists(select 1 from public.workspaces w where w.id=wid)
    or private.can_use_workspace_feature(wid,'tasks') is not true then raise insufficient_privilege; end if;
  if stage is null or stage not in ('open','all','backlog','todo','doing','changes','review','approved','done')
    or page_number is null or page_number not between 1 and 10000 then raise invalid_parameter_value; end if;
  return (
    with roster as materialized (select id from private.workspace_reporting_members(wid) r(id)),
    scope as materialized (
      select t.id,t.title,t.status,t.due_on,t.assignee,t.created_at from public.tasks t
      join roster r on r.id=t.assignee where t.workspace_id=wid and t.status<>'cancelled'
        and (person is null or t.assignee=person)
    ), filtered as materialized (
      select * from scope where stage='all' or status=stage or (stage='open' and status not in ('approved','done'))
    ), page as (
      select t.id,t.title,t.status,t.due_on as due,t.assignee as person,
        case when has_time then coalesce((select sum(e.elapsed_seconds::bigint +
          case when e.state='running' and e.resumed_at is not null
            then greatest(0,floor(extract(epoch from statement_timestamp()-e.resumed_at)))::bigint else 0 end)
          from public.time_entries e where e.workspace_id=wid and e.task_id=t.id and e.user_id=t.assignee),0) end as seconds,
        t.created_at
      from filtered t order by t.due_on nulls last,t.created_at desc,t.id limit 12 offset (page_number-1)*12
    )
    select jsonb_build_object(
      'total',(select count(*) from filtered),
      'statuses',coalesce((select jsonb_object_agg(status,total) from (select status,count(*) as total from scope group by status) sums),'{}'),
      'rows',coalesce((select jsonb_agg(to_jsonb(p)-'created_at' order by p.due nulls last,p.created_at desc,p.id) from page p),'[]'))
  );
end $$;
create function public.command_center_task_page(wid uuid,person uuid,stage text,page_number integer)
returns jsonb language sql stable security invoker set search_path='' as $$
  select private.command_center_task_page(wid,person,stage,page_number)
$$;
revoke all on function private.command_center_task_page(uuid,uuid,text,integer),
  public.command_center_task_page(uuid,uuid,text,integer) from public,anon,authenticated,service_role;
grant execute on function private.command_center_task_page(uuid,uuid,text,integer),
  public.command_center_task_page(uuid,uuid,text,integer) to authenticated;

create table private.workspace_signal_sentiments (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  code text not null default ('custom_'||gen_random_uuid()::text),
  name text not null check (length(name) between 1 and 60 and name !~ '[[:cntrl:]]'),
  archived_at timestamptz,
  primary key(workspace_id,code)
);
create unique index workspace_signal_sentiments_active_name on private.workspace_signal_sentiments(workspace_id,lower(name)) where archived_at is null;
alter table private.workspace_signal_sentiments enable row level security;
revoke all on private.workspace_signal_sentiments from public,anon,authenticated,service_role;

create trigger log_workspace_signal_sentiments after insert or update or delete on private.workspace_signal_sentiments
  for each row execute function private.capture_workspace_activity('segmentation');

alter table public.signals drop constraint signals_sentiment_check,
  add constraint signals_sentiment_check check (
    sentiment in ('unclassified','positive','negative','neutral','inquiry','sarcasm','noise','unclear')
    or sentiment ~ '^custom_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  );

-- Enforce workspace ownership at the write boundary for all signal writers.
create function private.validate_custom_signal_sentiment()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if left(new.sentiment,7)='custom_' and
    (tg_op='INSERT' or new.sentiment is distinct from old.sentiment or new.workspace_id is distinct from old.workspace_id) then
    perform 1 from private.workspace_signal_sentiments s
      where s.workspace_id=new.workspace_id and s.code=new.sentiment and s.archived_at is null for share;
    if not found then raise check_violation using message='Choose an active sentiment in this workspace'; end if;
  end if;
  return new;
end $$;
revoke all on function private.validate_custom_signal_sentiment() from public,anon,authenticated,service_role;
create trigger validate_custom_signal_sentiment before insert or update of sentiment,workspace_id on public.signals
  for each row execute function private.validate_custom_signal_sentiment();

create function private.signal_sentiment_catalog(wid uuid)
returns table(code text,name text,archived boolean) language sql stable security definer set search_path='' as $$
  select s.code,s.name,s.archived_at is not null from private.workspace_signal_sentiments s
  where s.workspace_id=wid and private.current_account_is_approved() and private.can_open_listening(wid)
    and private.can_use_workspace_feature(wid,'listening')
  order by s.archived_at nulls first,s.name,s.code
$$;
create function private.change_signal_sentiment(wid uuid, operation text, sentiment_code text, expected_name text, sentiment_name text)
returns void language plpgsql security definer set search_path='' as $$
declare label text:=btrim(sentiment_name);
begin
  if (private.current_account_is_approved() and private.can_manage_workspace_feature(wid,'listening')
    and private.can_open_listening(wid) and private.workspace_role(wid) in ('owner','admin','manager','analyst')) is not true
    then raise insufficient_privilege; end if;
  if operation is null or operation not in ('add','edit','delete') then raise check_violation; end if;
  if not private.is_platform_admin() and exists (
    select 1 from private.workspace_member_section_levels l join public.workspace_members m using(workspace_id,user_id)
    where l.workspace_id=wid and l.user_id=auth.uid() and m.role<>'owner' and m.custom_role_id is null
      and ('workspace_signal_sentiments.'||case operation when 'add' then 'insert' when 'edit' then 'update' else 'delete' end)
        =any(l.blocked_functions)
  ) then raise insufficient_privilege; end if;
  if operation<>'delete' and (label is null or length(label) not between 1 and 60 or label ~ '[[:cntrl:]]'
    or lower(label) in ('unclassified','positive','negative','neutral','inquiry','sarcasm','noise','unclear'))
    then raise check_violation; end if;
  if not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429'; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,793));
  if operation='add' then
    if (select count(*) from private.workspace_signal_sentiments s where s.workspace_id=wid and s.archived_at is null)>=50
      then raise sqlstate 'PT422'; end if;
    insert into private.workspace_signal_sentiments(workspace_id,name) values(wid,label);
  elsif operation='edit' then
    update private.workspace_signal_sentiments s set name=label
      where s.workspace_id=wid and s.code=sentiment_code and s.name=expected_name and s.archived_at is null;
    if not found then raise sqlstate 'PT409'; end if;
  else
    update private.workspace_signal_sentiments s set archived_at=statement_timestamp()
      where s.workspace_id=wid and s.code=sentiment_code and s.name=expected_name and s.archived_at is null;
    if not found then raise sqlstate 'PT409'; end if;
  end if;
end $$;
create function public.signal_sentiment_catalog(wid uuid)
returns table(code text,name text,archived boolean) language sql stable security invoker set search_path='' as $$
  select * from private.signal_sentiment_catalog(wid)
$$;
create function public.change_signal_sentiment(wid uuid,operation text,sentiment_code text,expected_name text,sentiment_name text)
returns void language sql security invoker set search_path='' as $$
  select private.change_signal_sentiment(wid,operation,sentiment_code,expected_name,sentiment_name)
$$;
revoke all on function private.signal_sentiment_catalog(uuid),private.change_signal_sentiment(uuid,text,text,text,text),
  public.signal_sentiment_catalog(uuid),public.change_signal_sentiment(uuid,text,text,text,text) from public,anon,authenticated,service_role;
grant execute on function private.signal_sentiment_catalog(uuid),private.change_signal_sentiment(uuid,text,text,text,text),
  public.signal_sentiment_catalog(uuid),public.change_signal_sentiment(uuid,text,text,text,text) to authenticated;

create or replace function private.workspace_action_catalog()
returns table(section text, target text, label text)
language sql immutable set search_path='' as $$
  values ('tasks','tasks','Tasks'), ('projects','projects','Projects'),
    ('campaigns','campaigns','Campaigns'), ('time','time_entries','Time entries'),
    ('time','time_entry_notes','Time entry notes'), ('accounts','time_accounts','Client accounts'),
    ('accounts','time_account_groups','Account groups'), ('accounts','time_account_assignments','Account assignments'),
    ('listening','sources','Listening sources'), ('listening','signals','Signals'), ('listening','sync_runs','Collection runs'),
    ('listening','workspace_signal_keywords','Segmentation keywords'), ('listening','competitor_classifications','Segmentation categories'),
    ('listening','workspace_signal_sentiments','Signal sentiments'),
    ('reports','reports','Saved reports'), ('reports','report_drafts','Report drafts'),
    ('assets','workspace_assets','Files'), ('portfolio','meta_portfolios','Portfolios'),
    ('portfolio','workspace_meta_credentials','Meta credentials'), ('integrations','workspace_provider_credentials','Provider credentials'),
    ('integrations','collection_credit_limits','Collection budgets'), ('staff','workspace_invites','Staff invitations'),
    ('staff','workspace_staff_settings','Staff details'), ('staff','workspace_feature_overrides','Section permissions'),
    ('staff','workspace_members','Workspace members'), ('staff','workspace_departments','Departments')
$$;

notify pgrst,'reload schema';
