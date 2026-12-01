set local lock_timeout = '5s';
create table public.workspace_departments (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  code text not null check (code ~ '^[A-Z][A-Z0-9]{1,7}$'),
  name text not null check (name = trim(name) and length(name) between 1 and 60),
  is_core boolean not null default false,
  primary key (workspace_id,code)
);
create unique index workspace_department_name on public.workspace_departments(workspace_id,lower(name));

alter table public.workspace_departments enable row level security;
revoke all on public.workspace_departments from public,anon,authenticated;
grant select on public.workspace_departments to authenticated;
grant insert (workspace_id,code,name) on public.workspace_departments to authenticated;

create policy workspace_departments_read on public.workspace_departments
  for select to authenticated using (private.workspace_role(workspace_id) is not null);
create policy workspace_departments_create on public.workspace_departments
  for insert to authenticated with check (
    not is_core and (select private.oauth_client()) is null and exists (
      select 1 from public.workspace_members m
      where m.workspace_id=workspace_departments.workspace_id and m.user_id=(select auth.uid()) and m.role='md'
    )
  );

create function private.core_departments()
returns table(code text,name text)
language sql immutable set search_path='' as $$
  values ('AM','Account Management'),('CR','Creative'),('DG','Digital'),('PR','Production')
$$;
revoke all on function private.core_departments() from public,anon,authenticated;

insert into public.workspace_departments(workspace_id,code,name,is_core)
select w.id,d.code,d.name,true from public.workspaces w cross join private.core_departments() d;

create function private.seed_workspace_departments()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into public.workspace_departments(workspace_id,code,name,is_core)
  select new.id,code,name,true from private.core_departments();
  return new;
end $$;
revoke all on function private.seed_workspace_departments() from public,anon,authenticated;

create trigger seed_workspace_departments after insert on public.workspaces
  for each row execute function private.seed_workspace_departments();

alter table public.workspace_members
  drop constraint workspace_members_department_code_check,
  add constraint workspace_members_department_fkey
    foreign key (workspace_id,department_code) references public.workspace_departments(workspace_id,code);
create index workspace_members_department_idx on public.workspace_members(workspace_id,department_code);

alter table private.workspace_invites
  drop constraint workspace_invites_department_code_check,
  add constraint workspace_invites_department_fkey
    foreign key (workspace_id,department_code) references public.workspace_departments(workspace_id,code);
create index workspace_invites_department_idx on private.workspace_invites(workspace_id,department_code);

create or replace function public.set_member_department(wid uuid,member uuid,department text)
returns void language plpgsql security definer set search_path='' as $$
declare caller_role text; target_role text;
begin
  caller_role:=private.personnel_role(wid);
  if caller_role is null then raise insufficient_privilege; end if;
  select role into target_role from public.workspace_members where workspace_id=wid and user_id=member for update;
  if not found or (caller_role<>'owner' and target_role in ('owner','admin')) then raise insufficient_privilege; end if;
  if department is not null and (target_role='md' or not exists (
    select 1 from public.workspace_departments d where d.workspace_id=wid and d.code=department
  )) then raise check_violation using message='Invalid department'; end if;
  if not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429'; end if;
  update public.workspace_members set department_code=department where workspace_id=wid and user_id=member;
end $$;

-- Preserve the existing role-scoped roster and entry filters while exposing department names and range totals.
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
  ), requester as (
    select user_id, role, department_code from public.workspace_members
    where workspace_id=wid and user_id=(select auth.uid()) and private.oauth_client() is null
  ), directory as materialized (
    select * from public.workspace_directory(wid)
  ), roster as materialized (
    select m.user_id,m.department_code,m.role,d.email, private.can_review_time(wid,m.user_id) as can_review
    from requester r join public.workspace_members m on m.workspace_id=wid
    left join directory d on d.member_id=m.user_id
    where (scope_code='mine' and m.user_id=r.user_id)
      or (scope_code='review' and private.can_review_time(wid,m.user_id))
      or (scope_code='visible' and m.role not in ('viewer','md') and (
        r.role in ('owner','md') or (r.role='head' and r.department_code=m.department_code)
      ))
  ), eligible as materialized (
    select e.*,r.department_code,r.email,r.can_review,a.name as account_name,a.account_group
    from roster r join public.time_entries e on e.workspace_id=wid and e.user_id=r.user_id
    cross join bounds b
    left join public.time_accounts a on a.workspace_id=e.workspace_id and a.id=e.account_id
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
      coalesce(sum(elapsed_seconds) filter(where account_group in ('sky','ext')),0) as client_seconds,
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
    select account_id, account_name, account_group, sum(elapsed_seconds) as seconds,count(*) as entries
    from visible group by account_id,account_name,account_group order by seconds desc,account_id limit 100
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
    'accounts',coalesce((select jsonb_agg(jsonb_build_object('id',account_id,'name',account_name,'group',account_group,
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
