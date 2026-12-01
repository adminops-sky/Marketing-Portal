create table public.time_account_groups (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  code text not null default gen_random_uuid()::text,
  name text not null check (length(name) between 1 and 100 and name ~ '[^[:space:]]'),
  primary key (workspace_id,code)
);
create unique index time_account_groups_workspace_name
  on public.time_account_groups(workspace_id,lower(name));

create function private.default_time_account_groups()
returns table(code text,name text) language sql immutable set search_path='' as $$
  values ('sky'::text,'Sky client'::text),('ext','External client'),('int','Internal')
$$;
revoke all on function private.default_time_account_groups() from public,anon,authenticated,service_role;

create function private.seed_time_account_groups()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into public.time_account_groups(workspace_id,code,name)
  select new.id,g.code,g.name from private.default_time_account_groups() g;
  return new;
end $$;
revoke all on function private.seed_time_account_groups() from public,anon,authenticated,service_role;
create trigger seed_time_account_groups after insert on public.workspaces
  for each row execute function private.seed_time_account_groups();

insert into public.time_account_groups(workspace_id,code,name)
select w.id,g.code,g.name from public.workspaces w cross join private.default_time_account_groups() g;

alter table public.time_accounts
  drop constraint time_accounts_account_group_check,
  add constraint time_accounts_account_group_fk foreign key (workspace_id,account_group)
    references public.time_account_groups(workspace_id,code);
create index time_accounts_workspace_group on public.time_accounts(workspace_id,account_group);

alter table public.time_account_groups enable row level security;
revoke all on public.time_account_groups from public,anon,authenticated,service_role;
grant select on public.time_account_groups to authenticated;
create policy time_account_group_read on public.time_account_groups for select to authenticated using (
  (select private.can_manage_time_accounts(workspace_id))
  or exists (select 1 from public.time_accounts a
    where a.workspace_id=time_account_groups.workspace_id and a.account_group=time_account_groups.code)
);

create function public.time_account_group_catalog(wid uuid)
returns table(code text,name text) language sql stable security invoker set search_path='' as $$
  select g.code,g.name from public.time_account_groups g
  where g.workspace_id=wid and private.can_manage_time_accounts(wid)
  order by case g.code when 'sky' then 1 when 'ext' then 2 when 'int' then 3 else 4 end,lower(g.name),g.code
$$;
revoke all on function public.time_account_group_catalog(uuid) from public,anon,service_role;
grant execute on function public.time_account_group_catalog(uuid) to authenticated;

create function private.save_time_account_group(wid uuid,group_code text,group_name text)
returns text language plpgsql security definer set search_path='' as $$
declare actor uuid:=(select auth.uid());
  clean_name text:=regexp_replace(group_name,'^[[:space:]]+|[[:space:]]+$','','g');
  saved_code text;
begin
  if private.oauth_client() is not null then raise insufficient_privilege; end if;
  perform 1 from public.workspaces w join public.workspace_members m on m.workspace_id=w.id
    where w.id=wid and m.user_id=actor and m.role='owner' for share of w,m;
  if not found then raise insufficient_privilege; end if;
  if clean_name is null or length(clean_name) not between 1 and 100 then raise check_violation; end if;
  if not private.consume_budget(actor,wid,'mutation') then raise sqlstate 'PT429'; end if;

  if group_code is null then
    insert into public.time_account_groups(workspace_id,name)
      values(wid,clean_name) returning code into saved_code;
  else
    update public.time_account_groups set name=clean_name
      where workspace_id=wid and code=group_code returning code into saved_code;
    if not found then raise no_data_found; end if;
  end if;
  return saved_code;
end $$;

create function public.save_time_account_group(wid uuid,group_code text,group_name text)
returns text language sql security invoker set search_path='' as $$
  select private.save_time_account_group(wid,group_code,group_name)
$$;
revoke all on function public.save_time_account_group(uuid,text,text),private.save_time_account_group(uuid,text,text)
  from public,anon,service_role;
grant execute on function public.save_time_account_group(uuid,text,text),private.save_time_account_group(uuid,text,text)
  to authenticated;

create or replace function public.save_time_account(wid uuid,account uuid,account_name text,group_code text,is_archived boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare saved_id uuid;
begin
  if not private.can_manage_time_accounts(wid) then raise insufficient_privilege; end if;
  if account_name is null or length(trim(account_name)) not between 1 and 100
    or group_code is null or is_archived is null then
    raise check_violation;
  end if;
  if not exists(select 1 from public.time_account_groups where workspace_id=wid and code=group_code) then
    raise no_data_found;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text,5));
  if account is null then perform pg_advisory_xact_lock(hashtextextended(wid::text,35)); end if;
  if not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429'; end if;
  if account is null then
    if is_archived then raise check_violation; end if;
    insert into public.time_accounts(workspace_id,name,account_group)
      values(wid,trim(account_name),group_code) returning id into saved_id;
  else
    update public.time_accounts
      set name=trim(account_name),account_group=group_code,
        archived_at=case when is_archived then coalesce(archived_at,clock_timestamp()) end
      where workspace_id=wid and id=account returning id into saved_id;
    if not found then raise no_data_found; end if;
  end if;
  return saved_id;
end $$;

create or replace function public.time_account_options(wid uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not (private.can_use_workspace_feature(wid,'time') or private.can_use_workspace_feature(wid,'accounts'))
    or private.workspace_role(wid) is null then raise insufficient_privilege; end if;
  return jsonb_build_object('required',private.time_accounts_configured(wid),'accounts',coalesce((
    select jsonb_agg(jsonb_build_object('id',a.id,'name',a.name,'group',a.account_group,'groupName',g.name) order by a.name,a.id)
    from public.time_accounts a join public.time_account_assignments m
      on m.workspace_id=a.workspace_id and m.account_id=a.id
    join public.time_account_groups g on g.workspace_id=a.workspace_id and g.code=a.account_group
    where a.workspace_id=wid and a.archived_at is null and m.user_id=auth.uid()
      and private.workspace_role(wid)<>'viewer'
  ),'[]'::jsonb));
end $$;

create or replace function public.time_account_registry(wid uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not private.can_manage_time_accounts(wid) then raise insufficient_privilege; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id',a.id,'name',a.name,'group',a.account_group,'groupName',g.name,
      'archived',a.archived_at is not null,'people',coalesce(m.total,0),'seconds',coalesce(e.total,0))
      order by a.archived_at nulls first,a.name,a.id)
    from public.time_accounts a
    join public.time_account_groups g on g.workspace_id=a.workspace_id and g.code=a.account_group
    left join (
      select x.account_id,count(*) as total from public.time_account_assignments x
      join public.workspace_members w on w.workspace_id=x.workspace_id and w.user_id=x.user_id and w.role not in ('md','viewer')
      where x.workspace_id=wid group by x.account_id
    ) m on m.account_id=a.id
    left join (
      select account_id,sum(elapsed_seconds) as total from public.time_entries
      where workspace_id=wid and state='stopped' and account_id is not null and started_at>=now()-interval '30 days'
      group by account_id
    ) e on e.account_id=a.id
    where a.workspace_id=wid
  ),'[]'::jsonb);
end $$;

-- Client time includes custom groups. The reserved Internal code retains its meaning after a rename.
create or replace function public.time_insights(wid uuid,period_code text,scope_code text,kind_filter text,status_filter text,
  page_number integer,start_date date,end_date date,person_id uuid,account_filter uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
  with anchor as (
    select (statement_timestamp() at time zone 'Africa/Cairo')::date as today
  ), bounds as (
    select case period_code when 'today' then today when 'last' then today-extract(dow from today)::int-7
      when '2w' then today-extract(dow from today)::int-7 when '30' then today-29
      when 'all' then null when 'custom' then start_date else today-extract(dow from today)::int end as first_day,
      case period_code when 'last' then today-extract(dow from today)::int-3 when 'custom' then end_date else today end as last_day
    from anchor where period_code in ('today','week','last','2w','30','all','custom') and (
      period_code<>'custom' or (start_date<=end_date and end_date<=today and end_date-start_date<=365)
    )
  ), directory as materialized (
    select * from public.workspace_directory(wid)
  ), roster as materialized (
    select r.user_id,r.department_code,r.role,coalesce(d.email,r.display_name) as email,r.can_review
    from private.time_report_members(wid,scope_code) r
    left join directory d on d.member_id=r.user_id
  ), eligible as materialized (
    select e.*,r.department_code,r.email,r.can_review,a.name as account_name,a.account_group,g.name as account_group_name
    from roster r join public.time_entries e on e.workspace_id=wid and e.user_id=r.user_id
    cross join bounds b
    left join public.time_accounts a on a.workspace_id=e.workspace_id and a.id=e.account_id
    left join public.time_account_groups g on g.workspace_id=a.workspace_id and g.code=a.account_group
    where e.state='stopped'
      and (b.first_day is null or e.started_at >= (b.first_day::timestamp at time zone 'Africa/Cairo'))
      and e.started_at < ((b.last_day+1)::timestamp at time zone 'Africa/Cairo')
      and (kind_filter='all' or e.entry_kind=kind_filter)
      and (status_filter='all' or e.review_status=status_filter)
      and (person_id is null or e.user_id=person_id)
  ), visible as materialized (
    select * from eligible where account_filter is null or account_id=account_filter
  ), sliced as (
    select * from visible order by started_at desc,id desc
    limit 25 offset ((least(greatest(page_number,1),100000)-1)*25)
  ), capacity as (
    select case when first_day is not null then greatest(1,(
      select count(*) from generate_series(first_day::timestamp,last_day::timestamp,interval '1 day') d
      where extract(dow from d) between 0 and 4)) * 8 end as hours_per_person
    from bounds
  ), aggregates as (
    select v.user_id,v.department_code,
      grouping(v.user_id,v.department_code) as level,
      count(*) as entry_count,count(*) filter(where review_status='pending') as pending_count,
      count(*) filter(where review_status='returned') as returned_count,count(*) filter(where edited) as edited_count,
      coalesce(sum(elapsed_seconds),0) as total_seconds,
      coalesce(sum(elapsed_seconds) filter(where review_status='approved'),0) as approved_seconds,
      coalesce(sum(elapsed_seconds) filter(where review_status='pending'),0) as pending_seconds,
      coalesce(sum(elapsed_seconds) filter(where account_group<>'int'),0) as client_seconds,
      coalesce(sum(elapsed_seconds) filter(where entry_kind='meeting'),0) as meeting_seconds,
      coalesce(sum(elapsed_seconds) filter(where review_status='approved' and review_rating is not null),0) as rated_seconds,
      coalesce(sum(elapsed_seconds::bigint*review_rating) filter(where review_status='approved'),0) as weighted_stars
    from visible v group by grouping sets ((v.user_id,v.department_code),(v.department_code),())
  ), metrics as (
    select user_id, department_code, level, jsonb_build_object(
      'entries',entry_count,'pending',pending_count,'returned',returned_count,'edited',edited_count,
      'seconds',total_seconds,'approvedSeconds',approved_seconds,'pendingSeconds',pending_seconds,'clientSeconds',client_seconds,
      'meetingSeconds',meeting_seconds,'ratedSeconds',rated_seconds,'weightedStars',weighted_stars
    ) as stats from aggregates
  ), selected_people as materialized (
    select * from roster where person_id is null or user_id=person_id
  ), department_people as (
    select department_code,count(*) as people,max(email) filter(where role='head') as head
    from selected_people where department_code is not null group by department_code
  ), by_account as (
    select account_id, account_name, account_group, account_group_name, sum(elapsed_seconds) as seconds,count(*) as entries
    from visible group by account_id,account_name,account_group,account_group_name order by seconds desc,account_id limit 100
  )
  select jsonb_build_object(
    'summary',(select stats from metrics where level=3),
    'capacityHours',(select hours_per_person from capacity),
    'contributors',(select count(*) from aggregates where level=0),
    'fromDate',(select first_day from bounds),
    'toDate',(select last_day from bounds),
    'peopleCount',(select count(*) from selected_people where role not in ('viewer','md')),
    'people',coalesce((select jsonb_agg(jsonb_build_object('id',s.user_id,'name',s.email,'department',s.department_code,
      'stats',coalesce(m.stats,'{}'::jsonb),'canReview',s.can_review) order by s.email,s.user_id)
      from (select * from selected_people order by email,user_id limit 200) s
      left join metrics m on m.level=0 and m.user_id=s.user_id),'[]'::jsonb),
    'personOptions',coalesce((select jsonb_agg(jsonb_build_object('id',r.user_id,'name',r.email) order by r.email,r.user_id)
      from (select * from roster order by email,user_id limit 200) r),'[]'::jsonb),
    'departments',coalesce((select jsonb_agg(jsonb_build_object('department',r.department_code,'name',d.name,'people',r.people,
      'head',r.head,'stats',coalesce(m.stats,'{}'::jsonb)) order by d.is_core desc,r.department_code)
      from department_people r join public.workspace_departments d on d.workspace_id=wid and d.code=r.department_code
      left join metrics m on m.level=2 and m.department_code=r.department_code),'[]'::jsonb),
    'accounts',coalesce((select jsonb_agg(jsonb_build_object('id',account_id,'name',account_name,'group',account_group,'groupName',account_group_name,
      'seconds',seconds,'entries',entries) order by seconds desc,account_id) from by_account),'[]'::jsonb),
    'accountOptions',coalesce((select jsonb_agg(jsonb_build_object('id',account_id,'name',account_name) order by account_name,account_id)
      from (select distinct account_id,account_name from eligible where account_id is not null and account_name is not null
       order by account_name,account_id limit 100) opt),'[]'::jsonb),
    'rows',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'mine',s.user_id=(select auth.uid()),
      'person',s.email,'title',coalesce(nullif(s.note,''),t.title,'Workspace time'),'taskId',s.task_id,'taskTitle',t.title,
      'accountId',s.account_id,'accountName',s.account_name,'note',s.note,'kind',s.entry_kind,'source',s.entry_source,
      'edited',s.edited,'status',s.review_status,'rating',s.review_rating,'startedAt',s.started_at,'endedAt',s.ended_at,
      'seconds',s.elapsed_seconds,'canReview',s.can_review,'notes',(
        select coalesce(jsonb_agg(jsonb_build_object('id',n.id,'person',n.email,'body',n.body,'at',n.created_at)
          order by n.created_at,n.id),'[]'::jsonb)
        from (select msg.*,p.email from public.time_entry_notes msg left join directory p on p.member_id=msg.author_id
          where msg.entry_id=s.id order by msg.created_at desc,msg.id desc limit 5) n))
      order by s.started_at desc,s.id desc) from sliced s
      left join public.tasks t on t.id=s.task_id and t.workspace_id=wid),'[]'::jsonb))
$$;
