create table private.workspace_staff_settings (
  workspace_id uuid not null,
  user_id uuid not null,
  reports_to uuid check (reports_to is distinct from user_id),
  monthly_hours numeric(4,1) check (monthly_hours between 0 and 744),
  primary key (workspace_id,user_id),
  foreign key (workspace_id,user_id) references public.workspace_members(workspace_id,user_id) on delete cascade,
  foreign key (workspace_id,reports_to) references public.workspace_members(workspace_id,user_id)
);
create index workspace_staff_reports_to_idx on private.workspace_staff_settings(workspace_id,reports_to) where reports_to is not null;
alter table private.workspace_staff_settings enable row level security;
revoke all on private.workspace_staff_settings from public,anon,authenticated;

create function private.clear_staff_supervisor() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  update private.workspace_staff_settings set reports_to=null
    where workspace_id=old.workspace_id and reports_to=old.user_id;
  return old;
end $$;
revoke all on function private.clear_staff_supervisor() from public,anon,authenticated;
create trigger clear_staff_supervisor before delete on public.workspace_members
  for each row execute function private.clear_staff_supervisor();

create function public.save_workspace_department(wid uuid, department_code text, department_name text, creating boolean)
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); label text:=trim(department_name);
begin
  perform 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=actor for share;
  if private.personnel_role(wid) is distinct from 'owner' then raise insufficient_privilege; end if;
  if department_code is null or department_code !~ '^[A-Z][A-Z0-9]{1,7}$'
    or label is null or length(label) not between 1 and 60 or creating is null then raise check_violation; end if;
  if not private.consume_budget(actor,wid,'mutation') then raise sqlstate 'PT429'; end if;

  if creating then
    insert into public.workspace_departments(workspace_id,code,name) values(wid,department_code,label);
  else
    update public.workspace_departments set name=label where workspace_id=wid and code=department_code;
    if not found then raise no_data_found; end if;
  end if;
end $$;

create function public.save_owner_staff_details(wid uuid, member uuid, member_name text, title text, supervisor uuid, hours_per_month numeric)
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); label text:=trim(member_name); job text:=trim(title);
begin
  if private.personnel_role(wid) is distinct from 'owner' then raise insufficient_privilege; end if;
  if label is null or length(label) not between 1 and 80 or job is null or length(job)>100
    or (hours_per_month is not null and (hours_per_month not between 0 and 744 or hours_per_month<>round(hours_per_month,1)))
    then raise check_violation; end if;
  if member=supervisor then raise sqlstate 'PT409'; end if;

  -- Use the staff access lock so simultaneous reporting edits cannot create a cycle.
  perform pg_advisory_xact_lock(hashtextextended(wid::text,38));
  perform 1 from public.workspace_members m where m.workspace_id=wid and m.user_id in (actor,member,supervisor)
    order by m.user_id for update;
  if private.personnel_role(wid) is distinct from 'owner' then raise insufficient_privilege; end if;
  if not exists(select 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=member) then
    raise no_data_found;
  end if;
  if supervisor is not null and not exists(
    select 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=supervisor
  ) then raise foreign_key_violation; end if;
  if supervisor is not null and exists(
    with recursive chain(id) as (
      select supervisor
      union
      select s.reports_to from private.workspace_staff_settings s join chain c on s.user_id=c.id
        where s.workspace_id=wid and s.reports_to is not null
    )
    select 1 from chain where id=member
  ) then raise sqlstate 'PT409'; end if;
  if not private.consume_budget(actor,wid,'mutation') then raise sqlstate 'PT429'; end if;

  update public.workspace_members set display_name=label,job_title=job where workspace_id=wid and user_id=member;
  insert into private.workspace_staff_settings(workspace_id,user_id,reports_to,monthly_hours)
    values(wid,member,supervisor,hours_per_month)
    on conflict(workspace_id,user_id) do update set reports_to=excluded.reports_to,monthly_hours=excluded.monthly_hours;
end $$;

create function public.owner_staff_workload(wid uuid, member_ids uuid[])
returns table(member_id uuid, reports_to uuid, supervisor_name text, job_title text, monthly_hours numeric,
  active_accounts bigint, logged_seconds bigint)
language sql stable security definer set search_path='' as $$
  with roster as materialized (
    select m.user_id,m.job_title from public.workspace_members m
    where m.workspace_id=wid and m.user_id=any(member_ids) and cardinality(member_ids)<=100
      and (select private.personnel_role(wid))='owner'
  ), accounts as (
    select a.user_id,count(*) as total from roster r
    join public.time_account_assignments a on a.workspace_id=wid and a.user_id=r.user_id
    join public.time_accounts c on c.workspace_id=wid and c.id=a.account_id
    where c.archived_at is null and c.account_group<>'int'
    group by a.user_id
  ), hours as (
    select e.user_id,sum(e.elapsed_seconds) as total from roster r
    join public.time_entries e on e.workspace_id=wid and e.user_id=r.user_id
    where e.state='stopped'
      and e.started_at>=(((statement_timestamp() at time zone 'Africa/Cairo')::date-29)::timestamp at time zone 'Africa/Cairo')
      and e.started_at<=statement_timestamp()
    group by e.user_id
  )
  select r.user_id,s.reports_to,
    coalesce(nullif(m.display_name,''),nullif(left(u.raw_user_meta_data->>'display_name',80),''),u.email::text),
    case when s.user_id is not null then r.job_title end,s.monthly_hours,coalesce(a.total,0),coalesce(h.total,0)
  from roster r left join private.workspace_staff_settings s on s.workspace_id=wid and s.user_id=r.user_id
  left join public.workspace_members m on m.workspace_id=wid and m.user_id=s.reports_to
  left join auth.users u on u.id=m.user_id
  left join accounts a on a.user_id=r.user_id left join hours h on h.user_id=r.user_id
$$;

revoke all on function public.save_workspace_department(uuid,text,text,boolean),
  public.save_owner_staff_details(uuid,uuid,text,text,uuid,numeric), public.owner_staff_workload(uuid,uuid[])
  from public,anon,authenticated;
grant execute on function public.save_workspace_department(uuid,text,text,boolean),
  public.save_owner_staff_details(uuid,uuid,text,text,uuid,numeric), public.owner_staff_workload(uuid,uuid[])
  to authenticated;
