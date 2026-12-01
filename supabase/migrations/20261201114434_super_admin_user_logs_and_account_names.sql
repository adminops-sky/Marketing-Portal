set local lock_timeout='5s';

alter function public.save_owner_staff_details(uuid,uuid,text,text,uuid,numeric) set schema private;

create or replace function private.save_owner_staff_details(wid uuid, member uuid, member_name text, title text, supervisor uuid, hours_per_month numeric)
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
  -- Only platform administrators can rename a person's global account.
  if private.is_platform_admin() then
    update auth.users u
    set raw_user_meta_data=coalesce(u.raw_user_meta_data,'{}'::jsonb)||jsonb_build_object('display_name',label)
    where u.id=member and u.raw_user_meta_data->>'display_name' is distinct from label;
  end if;

  insert into private.workspace_staff_settings(workspace_id,user_id,reports_to,monthly_hours)
    values(wid,member,supervisor,hours_per_month)
    on conflict(workspace_id,user_id) do update set reports_to=excluded.reports_to,monthly_hours=excluded.monthly_hours;
end $$;

create function public.save_owner_staff_details(wid uuid, member uuid, member_name text, title text, supervisor uuid, hours_per_month numeric)
returns void language sql security invoker set search_path='' as $$
  select private.save_owner_staff_details(wid,member,member_name,title,supervisor,hours_per_month)
$$;
revoke all on function private.save_owner_staff_details(uuid,uuid,text,text,uuid,numeric),
  public.save_owner_staff_details(uuid,uuid,text,text,uuid,numeric) from public,anon,authenticated,service_role;
grant execute on function private.save_owner_staff_details(uuid,uuid,text,text,uuid,numeric),
  public.save_owner_staff_details(uuid,uuid,text,text,uuid,numeric) to authenticated;

create function private.current_account_display_name()
returns text language sql stable security definer set search_path='' as $$
  select coalesce((
    select left(btrim(u.raw_user_meta_data->>'display_name'),80)
    from auth.users u where u.id=(select auth.uid())
      and jsonb_typeof(u.raw_user_meta_data->'display_name')='string'
  ),'')
$$;
create function public.current_account_display_name()
returns text language sql stable security invoker set search_path='' as $$
  select private.current_account_display_name()
$$;
revoke all on function private.current_account_display_name(),public.current_account_display_name()
  from public,anon,authenticated,service_role;
grant execute on function private.current_account_display_name(),public.current_account_display_name() to authenticated;

create table private.user_events (
  id bigint generated always as identity primary key,
  happened_at timestamptz not null default clock_timestamp(),
  event_group text not null check (event_group in ('sign-in','account','staff')),
  event_code text not null,
  actor_id uuid,
  subject_id uuid not null,
  workspace_id uuid
);
alter table private.user_events enable row level security;
create index user_events_group_idx on private.user_events(event_group,id desc);
revoke all on private.user_events from public,anon,authenticated,service_role;

create function private.capture_account_event()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if tg_table_schema='auth' and tg_table_name='sessions' then
    if new.user_id is not null then
      insert into private.user_events(event_group,event_code,actor_id,subject_id)
      values('sign-in','signed_in',new.user_id,new.user_id);
    end if;
  elsif tg_table_schema='auth' and tg_table_name='users' then
    if tg_op='INSERT' then
      insert into private.user_events(event_group,event_code,actor_id,subject_id)
      values('account','account_created',(select auth.uid()),new.id);
    elsif tg_op='DELETE' then
      insert into private.user_events(event_group,event_code,actor_id,subject_id)
      values('account','account_deleted',(select auth.uid()),old.id);
    elsif (old.email,old.raw_user_meta_data->>'display_name',old.raw_user_meta_data->>'job_title')
      is distinct from (new.email,new.raw_user_meta_data->>'display_name',new.raw_user_meta_data->>'job_title') then
      insert into private.user_events(event_group,event_code,actor_id,subject_id)
      values('account','account_updated',(select auth.uid()),new.id);
    end if;
  elsif tg_table_schema='private' and tg_table_name='account_approvals' then
    insert into private.user_events(event_group,event_code,actor_id,subject_id)
    values('account','account_approved',new.approved_by,new.user_id);
  end if;
  return null;
end $$;
revoke all on function private.capture_account_event() from public,anon,authenticated,service_role;

create trigger log_portal_sign_in after insert on auth.sessions
for each row execute function private.capture_account_event();
create trigger log_portal_account after insert or update of email,raw_user_meta_data or delete on auth.users
for each row execute function private.capture_account_event();
create trigger log_portal_approval after update of approved_at on private.account_approvals
for each row when (old.approved_at is null and new.approved_at is not null)
execute function private.capture_account_event();

create function private.capture_staff_event()
returns trigger language plpgsql security definer set search_path='' as $$
declare action_name text; wid uuid; member_id uuid;
begin
  if tg_op='DELETE' then
    wid:=old.workspace_id;
    member_id:=old.user_id;
  else
    wid:=new.workspace_id;
    member_id:=new.user_id;
  end if;

  if tg_table_schema='public' and tg_table_name='workspace_members' then
    if tg_op='INSERT' then action_name:='staff_added';
    elsif tg_op='DELETE' then action_name:='staff_removed';
    elsif (old.role,old.access_level,old.custom_role_id) is distinct from (new.role,new.access_level,new.custom_role_id) then
      action_name:='staff_access_changed';
    elsif (old.display_name,old.job_title,old.department_code) is distinct from (new.display_name,new.job_title,new.department_code) then
      action_name:='staff_details_changed';
    end if;
  elsif tg_table_schema='private' and tg_table_name='workspace_feature_overrides' then
    if tg_op<>'UPDATE' or old.settings is distinct from new.settings then action_name:='staff_access_changed'; end if;
  elsif tg_table_schema='private' and tg_table_name='workspace_staff_settings' then
    if tg_op='UPDATE' and (old.reports_to,old.monthly_hours) is distinct from (new.reports_to,new.monthly_hours) then
      action_name:='staff_reporting_changed';
    elsif tg_op='INSERT' and (new.reports_to is not null or new.monthly_hours is not null) then
      action_name:='staff_reporting_changed';
    end if;
  end if;

  if action_name is not null then
    insert into private.user_events(event_group,event_code,actor_id,subject_id,workspace_id)
    values('staff',action_name,(select auth.uid()),member_id,wid);
  end if;
  return null;
end $$;
revoke all on function private.capture_staff_event() from public,anon,authenticated,service_role;

create trigger log_portal_membership after insert or update or delete on public.workspace_members
for each row execute function private.capture_staff_event();
create trigger log_portal_staff_permissions after insert or update or delete on private.workspace_feature_overrides
for each row execute function private.capture_staff_event();
create trigger log_portal_staff_reporting after insert or update of reports_to,monthly_hours on private.workspace_staff_settings
for each row execute function private.capture_staff_event();

create function private.platform_user_events(category text, person text, before_event bigint)
returns table(event_id bigint,happened_at timestamptz,event_code text,actor_email text,user_email text,same_user boolean,workspace_name text)
language plpgsql stable security definer set search_path='' as $$
begin
  if not private.is_platform_admin() then raise insufficient_privilege; end if;
  if category is null or category not in ('all','sign-in','account','staff') or length(coalesce(person,''))>254
    or (before_event is not null and before_event<1) then raise check_violation; end if;

  return query
  select e.id,e.happened_at,e.event_code,actor.email::text,subject.email::text,
    coalesce(e.actor_id=e.subject_id,false),w.name
  from private.user_events e
  left join auth.users actor on actor.id=e.actor_id
  left join auth.users subject on subject.id=e.subject_id
  left join public.workspaces w on w.id=e.workspace_id
  where (category='all' or e.event_group=category)
    and (before_event is null or e.id<before_event)
    and (coalesce(person,'')='' or strpos(lower(coalesce(subject.email::text,'')),lower(person))>0
      or strpos(lower(coalesce(actor.email::text,'')),lower(person))>0)
  order by e.id desc limit 31;
end $$;

create function public.platform_user_events(category text, person text, before_event bigint)
returns table(event_id bigint,happened_at timestamptz,event_code text,actor_email text,user_email text,same_user boolean,workspace_name text)
language sql stable security invoker set search_path='' as $$
  select * from private.platform_user_events(category,person,before_event)
$$;
revoke all on function private.platform_user_events(text,text,bigint),public.platform_user_events(text,text,bigint)
  from public,anon,authenticated,service_role;
grant execute on function private.platform_user_events(text,text,bigint),public.platform_user_events(text,text,bigint)
  to authenticated;

notify pgrst,'reload schema';
