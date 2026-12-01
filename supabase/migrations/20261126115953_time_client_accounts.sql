create table public.time_accounts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name text not null check(length(trim(name)) between 1 and 100),
  account_group text not null check(account_group in ('sky','ext','int')),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  unique(workspace_id,id)
);
create unique index time_accounts_workspace_name on public.time_accounts(workspace_id,lower(trim(name)));

create table public.time_account_assignments (
  workspace_id uuid not null,
  account_id uuid not null,
  user_id uuid not null,
  assigned_at timestamptz not null default now(),
  primary key(workspace_id,account_id,user_id),
  foreign key(workspace_id,account_id) references public.time_accounts(workspace_id,id) on delete cascade,
  foreign key(workspace_id,user_id) references public.workspace_members(workspace_id,user_id) on delete cascade
);
create index time_account_assignments_member on public.time_account_assignments(workspace_id,user_id,account_id);

alter table public.time_entries add column account_id uuid,
  add constraint time_entries_account_fk foreign key(workspace_id,account_id) references public.time_accounts(workspace_id,id);
create index time_entries_account_period on public.time_entries(workspace_id,account_id,started_at desc) where account_id is not null;

create function private.can_manage_time_accounts(wid uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select private.oauth_client() is null and exists(
    select 1 from public.workspace_members where workspace_id=wid and user_id=(select auth.uid())
      and role in ('owner','admin','md')
  )
$$;
revoke all on function private.can_manage_time_accounts(uuid) from public,anon;
grant execute on function private.can_manage_time_accounts(uuid) to authenticated;

alter table public.time_accounts enable row level security;
alter table public.time_account_assignments enable row level security;
revoke all on public.time_accounts,public.time_account_assignments from public,anon,authenticated;
grant select on public.time_accounts,public.time_account_assignments to authenticated;
create policy time_account_assignment_read on public.time_account_assignments for select to authenticated using (
  private.can_manage_time_accounts(workspace_id)
  or (user_id=(select auth.uid()) and private.workspace_role(workspace_id) is not null)
);
create policy time_account_read on public.time_accounts for select to authenticated using (
  private.can_manage_time_accounts(workspace_id)
  or exists(select 1 from public.time_account_assignments a
    where a.workspace_id=time_accounts.workspace_id and a.account_id=time_accounts.id and a.user_id=(select auth.uid()))
  or exists(select 1 from public.time_entries e where e.workspace_id=time_accounts.workspace_id and e.account_id=time_accounts.id)
);

create function private.assign_new_member_internal_accounts()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.role not in ('md','viewer') then
    insert into public.time_account_assignments(workspace_id,account_id,user_id)
    select a.workspace_id,a.id,new.user_id from public.time_accounts a
    where a.workspace_id=new.workspace_id and a.account_group='int' and a.archived_at is null
    on conflict do nothing;
  end if;
  return new;
end $$;
revoke all on function private.assign_new_member_internal_accounts() from public,anon,authenticated;
create trigger assign_new_member_internal_accounts after insert on public.workspace_members
  for each row execute function private.assign_new_member_internal_accounts();

create function public.save_time_account(wid uuid,account uuid,account_name text,group_code text,is_archived boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare saved_id uuid;
begin
  if not private.can_manage_time_accounts(wid) then raise insufficient_privilege; end if;
  if account_name is null or length(trim(account_name)) not between 1 and 100
    or group_code is null or group_code not in ('sky','ext','int') or is_archived is null then
    raise check_violation;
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

create function public.set_time_account_assignment(wid uuid,account uuid,member uuid,is_assigned boolean)
returns void language plpgsql security definer set search_path='' as $$
begin
  if not private.can_manage_time_accounts(wid) then raise insufficient_privilege; end if;
  if is_assigned is null then raise check_violation; end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text,5));
  if not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429'; end if;
  perform 1 from public.time_accounts where workspace_id=wid and id=account and archived_at is null for share;
  if not found then raise no_data_found; end if;
  perform 1 from public.workspace_members where workspace_id=wid and user_id=member and role not in ('md','viewer') for share;
  if not found then raise no_data_found; end if;
  if is_assigned then
    insert into public.time_account_assignments(workspace_id,account_id,user_id)
      values(wid,account,member) on conflict do nothing;
  else
    delete from public.time_account_assignments where workspace_id=wid and account_id=account and user_id=member;
  end if;
end $$;

create function private.time_accounts_configured(wid uuid)
returns boolean language sql stable set search_path='' as $$
  select exists(select 1 from public.time_accounts where workspace_id=wid)
$$;
revoke all on function private.time_accounts_configured(uuid) from public,anon,authenticated;

create function public.time_account_options(wid uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if private.workspace_role(wid) is null then raise insufficient_privilege; end if;
  return jsonb_build_object('required',private.time_accounts_configured(wid),'accounts',coalesce((
    select jsonb_agg(jsonb_build_object('id',a.id,'name',a.name,'group',a.account_group) order by a.name,a.id)
    from public.time_accounts a join public.time_account_assignments m
      on m.workspace_id=a.workspace_id and m.account_id=a.id
    where a.workspace_id=wid and a.archived_at is null and m.user_id=auth.uid()
      and private.workspace_role(wid)<>'viewer'
  ),'[]'::jsonb));
end $$;

create function public.time_account_registry(wid uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not private.can_manage_time_accounts(wid) then raise insufficient_privilege; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id',a.id,'name',a.name,'group',a.account_group,
      'archived',a.archived_at is not null,'people',coalesce(m.total,0),'seconds',coalesce(e.total,0))
      order by a.archived_at nulls first,a.name,a.id)
    from public.time_accounts a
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

create function public.time_account_members(wid uuid,account uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not private.can_manage_time_accounts(wid) then raise insufficient_privilege; end if;
  if not exists(select 1 from public.time_accounts a where a.workspace_id=wid and a.id=account) then raise no_data_found; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id',m.user_id,'email',u.email,'role',m.role,
      'department',m.department_code,'assigned',x.user_id is not null) order by u.email,m.user_id)
    from public.workspace_members m join auth.users u on u.id=m.user_id
    left join public.time_account_assignments x on x.workspace_id=m.workspace_id and x.user_id=m.user_id and x.account_id=account
    where m.workspace_id=wid and m.role not in ('md','viewer')
  ),'[]'::jsonb);
end $$;

-- Move the existing transaction and validation logic behind guarded entry points.
alter function public.timer_command(uuid,text,uuid,text) set schema private;
alter function public.log_cairo_time(uuid,uuid,text,text,date,time,time,uuid) set schema private;
alter function public.record_time(uuid,uuid,text,timestamptz,timestamptz) set schema private;
revoke all on function private.timer_command(uuid,text,uuid,text),
  private.log_cairo_time(uuid,uuid,text,text,date,time,time,uuid),private.record_time(uuid,uuid,text,timestamptz,timestamptz)
  from public,anon,authenticated;

create function private.require_time_account(wid uuid,account uuid,editing uuid)
returns void language plpgsql set search_path='' as $$
begin
  if coalesce(private.workspace_role(wid),'viewer')='viewer' then raise insufficient_privilege; end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text,5));
  -- Historical corrections can retain their existing account if the author can still edit the row.
  if editing is not null and exists(select 1 from public.time_entries
    where id=editing and workspace_id=wid and user_id=auth.uid() and account_id is not distinct from account
      and state='stopped' and review_status<>'approved') then return; end if;
  if account is null then
    perform pg_advisory_xact_lock_shared(hashtextextended(wid::text,35));
    if private.time_accounts_configured(wid) then
      raise sqlstate 'PT422' using message='Select an assigned account';
    end if;
  else
    perform 1 from public.time_accounts a join public.time_account_assignments m
      on m.workspace_id=a.workspace_id and m.account_id=a.id
      where a.workspace_id=wid and a.id=account and a.archived_at is null and m.user_id=auth.uid() for share of a,m;
    if not found then raise insufficient_privilege using message='Account is unavailable to this member'; end if;
  end if;
end $$;
revoke all on function private.require_time_account(uuid,uuid,uuid) from public,anon,authenticated;

create function public.timer_command(wid uuid,command text,tid uuid,entry_note text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if command='start' then perform private.require_time_account(wid,null,null); end if;
  perform private.timer_command(wid,command,tid,entry_note);
end $$;

create function public.start_account_time_entry(wid uuid,tid uuid,entry_note text,kind text,account uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform private.require_time_account(wid,account,null);
  if kind is null or kind not in ('task','meeting') then raise check_violation; end if;
  if not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429'; end if;
  perform private.timer_command(wid,'start',tid,entry_note);
  update public.time_entries set entry_kind=kind,account_id=account
    where workspace_id=wid and user_id=auth.uid() and state='running';
end $$;

create or replace function public.start_time_entry(wid uuid,tid uuid,entry_note text,kind text)
returns void language sql security invoker set search_path='' as $$
  select public.start_account_time_entry(wid,tid,entry_note,kind,null);
$$;

create function public.log_account_cairo_time(wid uuid,tid uuid,entry_note text,kind text,work_date date,
  start_local time,end_local time,editing uuid,account uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
  perform private.require_time_account(wid,account,editing);
  result:=private.log_cairo_time(wid,tid,entry_note,kind,work_date,start_local,end_local,editing);
  update public.time_entries set account_id=account where id=(result->>'id')::uuid and workspace_id=wid and user_id=auth.uid();
  return result;
end $$;

create function public.log_cairo_time(wid uuid,tid uuid,entry_note text,kind text,work_date date,
  start_local time,end_local time,editing uuid)
returns jsonb language sql security invoker set search_path='' as $$
  select public.log_account_cairo_time(wid,tid,entry_note,kind,work_date,start_local,end_local,editing,null);
$$;

create function public.record_time(wid uuid,tid uuid,entry_note text,start_time timestamptz,end_time timestamptz)
returns uuid language plpgsql security definer set search_path='' as $$
begin
  perform private.require_time_account(wid,null,null);
  return private.record_time(wid,tid,entry_note,start_time,end_time);
end $$;

revoke all on function public.save_time_account(uuid,uuid,text,text,boolean),
  public.set_time_account_assignment(uuid,uuid,uuid,boolean),public.time_account_options(uuid),
  public.time_account_registry(uuid),public.time_account_members(uuid,uuid),public.timer_command(uuid,text,uuid,text),
  public.start_account_time_entry(uuid,uuid,text,text,uuid),public.log_account_cairo_time(uuid,uuid,text,text,date,time,time,uuid,uuid),
  public.log_cairo_time(uuid,uuid,text,text,date,time,time,uuid),public.record_time(uuid,uuid,text,timestamptz,timestamptz) from public,anon;
grant execute on function public.save_time_account(uuid,uuid,text,text,boolean),
  public.set_time_account_assignment(uuid,uuid,uuid,boolean),public.time_account_options(uuid),
  public.time_account_registry(uuid),public.time_account_members(uuid,uuid),public.timer_command(uuid,text,uuid,text),
  public.start_account_time_entry(uuid,uuid,text,text,uuid),public.log_account_cairo_time(uuid,uuid,text,text,date,time,time,uuid,uuid),
  public.log_cairo_time(uuid,uuid,text,text,date,time,time,uuid),public.record_time(uuid,uuid,text,timestamptz,timestamptz) to authenticated;
