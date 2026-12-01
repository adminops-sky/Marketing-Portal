-- Provision platform administrators by confirmed Auth user ID through a trusted
-- database operator. Workspace roles and user-editable metadata cannot grant it.
create table private.platform_administrators (
  user_id uuid primary key references auth.users(id) on delete cascade,
  granted_at timestamptz not null default now()
);
alter table private.platform_administrators enable row level security;
revoke all on private.platform_administrators from public,anon,authenticated,service_role;

create function private.is_platform_admin()
returns boolean language sql stable security definer set search_path='' as $$
  select private.oauth_client() is null and exists (
    select 1 from private.platform_administrators a
    where a.user_id=(select auth.uid())
  )
$$;

create function public.is_platform_admin()
returns boolean language sql stable security invoker set search_path='' as $$
  select private.is_platform_admin()
$$;

revoke all on function private.is_platform_admin(),public.is_platform_admin()
  from public,anon,authenticated,service_role;
grant execute on function private.is_platform_admin(),public.is_platform_admin() to authenticated;

-- Workspace policies recognize platform administrators without adding them to
-- the staff directory, changing the owner's membership, or granting OAuth access.
create or replace function private.workspace_role(wid uuid)
returns text language sql stable security definer set search_path='' as $$
  select case
    when private.is_platform_admin() and exists(select 1 from public.workspaces w where w.id=wid) then 'owner'
    else (
      select case m.role when 'head' then 'manager' when 'md' then 'viewer' else m.role end
      from public.workspace_members m
      where m.workspace_id=wid and m.user_id=(select auth.uid()) and private.oauth_client() is null
    )
  end
$$;

create or replace function private.in_org(oid uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select private.oauth_client() is null and (
    private.is_platform_admin() or exists (
      select 1 from public.organization_members m where m.organization_id=oid and m.user_id=(select auth.uid())
    )
  )
$$;

create or replace function private.workspace_feature_write_for(wid uuid,actor uuid,feature_name text)
returns boolean language sql stable security definer set search_path='' as $$
  select private.workspace_feature_for(wid,actor,feature_name) and (
    (actor=(select auth.uid()) and private.is_platform_admin()) or exists (
      select 1 from public.workspace_members m
      where m.workspace_id=wid and m.user_id=actor and m.access_level<>'view'
    )
  )
$$;

create or replace function private.can_manage_workspace_feature(wid uuid,feature_name text)
returns boolean language sql stable security definer set search_path='' as $$
  select private.can_edit_workspace_feature(wid,feature_name) and (
    private.is_platform_admin() or exists (
      select 1 from public.workspace_members m
      where m.workspace_id=wid and m.user_id=(select auth.uid()) and m.access_level='full'
    )
  )
$$;

create or replace function private.can_edit_workspace_features(wid uuid,target uuid)
returns boolean language sql stable set search_path='' as $$
  select target is distinct from (select auth.uid())
    and private.can_use_workspace_feature(wid,'staff')
    and exists (
      select 1 from public.workspace_members m
      where m.workspace_id=wid and m.user_id=target and m.role<>'owner'
        and (
          private.is_platform_admin() or exists (
            select 1 from public.workspace_members a
            where a.workspace_id=wid and a.user_id=(select auth.uid())
              and (a.role='owner' or (a.role='admin' and m.role not in ('admin','md')))
          )
        )
    )
$$;

create or replace function private.can_manage_time_accounts(wid uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select private.can_use_workspace_feature(wid,'accounts') and (
    private.is_platform_admin() or exists (
      select 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=(select auth.uid())
        and m.role in ('owner','admin','md')
    )
  )
$$;

create or replace function private.is_listening_member(wid uuid,member uuid)
returns boolean language sql stable set search_path='' as $$
  select (member=(select auth.uid()) and private.is_platform_admin() and exists (
    select 1 from public.workspaces w where w.id=wid
  )) or exists (
    select 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=member
      and (m.role in ('owner','admin') or (m.department_code='DG' and m.role in ('head','manager','lead','analyst')))
  )
$$;


create or replace function private.enforce_workspace_access_level()
returns trigger language plpgsql security definer set search_path='' as $$
declare actor uuid:=(select auth.uid()); wid uuid; actor_level text;
begin
  if actor is not null and not private.is_platform_admin() then
    if tg_table_name='workspaces' then
      if tg_op<>'INSERT' then wid:=old.id; end if;
    elsif tg_table_name='report_drafts' then
      select r.workspace_id into wid from public.reports r
      where r.id=case when tg_op='INSERT' then new.report_id else old.report_id end;
    elsif tg_table_name='time_entry_notes' then
      select e.workspace_id into wid from public.time_entries e
      where e.id=case when tg_op='INSERT' then new.entry_id else old.entry_id end;
    elsif tg_op='INSERT' then
      wid:=new.workspace_id;
    else
      wid:=old.workspace_id;
    end if;

    select m.access_level into actor_level from public.workspace_members m
    where m.workspace_id=wid and m.user_id=actor;
    -- Existing policies authorize bootstrap, invite acceptance, and worker writes.
    if actor_level='view' or (actor_level='editor' and
      (tg_argv[0]='full' or (tg_op='DELETE' and tg_argv[0]<>'association'))) then
      raise insufficient_privilege using message='Workspace access level does not allow this change';
    end if;
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;

create or replace function private.delete_workspace(wid uuid, confirmation text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  current_name text;
begin
  if private.oauth_client() is not null then raise insufficient_privilege; end if;

  -- Lock the current membership and name so a concurrent role or name change
  -- cannot invalidate the confirmation before the delete commits.
  if private.is_platform_admin() then
    select w.name into current_name from public.workspaces w where w.id=wid for update;
  else
    select w.name into current_name
      from public.workspaces w join public.workspace_members m on m.workspace_id=w.id
      where w.id=wid and m.user_id=(select auth.uid()) and m.role='owner'
      for update of w,m;
  end if;
  if not found then raise insufficient_privilege; end if;
  if confirmation is distinct from current_name then
    raise check_violation using message = 'Workspace name does not match';
  end if;

  -- These relationships use NO ACTION to protect ordinary record deletions.
  delete from public.time_entries where workspace_id = wid;
  delete from public.tasks where workspace_id = wid;
  delete from public.campaigns where workspace_id = wid;
  delete from public.sync_runs where workspace_id = wid;
  delete from public.signals where workspace_id = wid;
  delete from public.sources where workspace_id = wid;
  delete from public.projects where workspace_id = wid;
  delete from public.reports where workspace_id = wid;

  -- Provider credentials keep Vault IDs without a foreign key. Meta user/page
  -- tokens have their own cleanup trigger on the cascading credential delete.
  with removed as (
    delete from private.workspace_provider_credentials where workspace_id = wid returning secret_id
  )
  delete from vault.secrets where id in (select secret_id from removed);
  delete from private.api_rate_buckets where workspace_id = wid;
  delete from public.workspaces where id = wid;
end $$;

create or replace function private.require_project_report_write(wid uuid,feature_name text,needs_full_access boolean)
returns void language plpgsql set search_path='' as $$
declare actor uuid:=(select auth.uid());
begin
  if private.is_platform_admin() then
    perform 1 from public.workspaces w where w.id=wid for share;
  else
    perform 1 from public.workspaces w join public.workspace_members m on m.workspace_id=w.id
      where w.id=wid and m.user_id=actor and m.role in ('owner','admin') for share of w,m;
  end if;
  if not found or (case when needs_full_access then private.can_manage_workspace_feature(wid,feature_name)
    else private.can_edit_workspace_feature(wid,feature_name) end) is not true then
    raise insufficient_privilege;
  end if;
  if not private.consume_budget(actor,wid,'mutation') then raise sqlstate 'PT429'; end if;
end $$;

create or replace function private.save_time_account_group(wid uuid,group_code text,group_name text)
returns text language plpgsql security definer set search_path='' as $$
declare actor uuid:=(select auth.uid());
  clean_name text:=regexp_replace(group_name,'^[[:space:]]+|[[:space:]]+$','','g');
  saved_code text;
begin
  if private.oauth_client() is not null then raise insufficient_privilege; end if;
  if private.is_platform_admin() then
    perform 1 from public.workspaces w where w.id=wid for share;
  else
    perform 1 from public.workspaces w join public.workspace_members m on m.workspace_id=w.id
      where w.id=wid and m.user_id=actor and m.role='owner' for share of w,m;
  end if;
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


create or replace function private.can_assign_team_member(wid uuid, assignee_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select private.can_use_workspace_feature(wid,'tasks') and (
    (private.is_platform_admin() and (assignee_id is null or exists(
      select 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=assignee_id
    ))) or exists(
    select 1 from public.workspace_members actor
    left join public.workspace_members candidate on candidate.workspace_id=actor.workspace_id and candidate.user_id=assignee_id
    where actor.workspace_id=wid and actor.user_id=(select auth.uid())
      and actor.role in ('owner','admin','md','head','manager','lead')
      and (assignee_id is null or (candidate.user_id is not null and (
        actor.role in ('owner','admin') or candidate.user_id=actor.user_id or
        (private.lower_task_role(actor.role,candidate.role) and
          (actor.role='md' or (actor.department_code is not null and actor.department_code=candidate.department_code)))
      )))
  ))
$$;

create or replace function private.can_see_task(wid uuid, assignee_id uuid, creator_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select private.is_platform_admin() or exists(
    select 1 from public.workspace_members actor
    left join public.workspace_members candidate on candidate.workspace_id=actor.workspace_id and candidate.user_id=assignee_id
    where actor.workspace_id=wid and actor.user_id=(select auth.uid()) and (
      actor.role in ('owner','admin','md','viewer')
      or actor.user_id in (assignee_id,creator_id)
      or (actor.role in ('head','manager','lead') and
        (assignee_id is null or (actor.department_code is not null and actor.department_code=candidate.department_code
          and private.lower_task_role(actor.role,candidate.role))))
    )
  )
$$;

create or replace function public.review_workspace_task(wid uuid,tid uuid,expected_assignee uuid,stars integer,feedback text,request_changes boolean)
returns void language plpgsql security definer set search_path='' as $$
declare item public.tasks; actor uuid:=auth.uid(); note text:=trim(coalesce(feedback,''));
begin
  if not private.can_use_workspace_feature(wid,'tasks') then raise insufficient_privilege; end if;
  select * into item from public.tasks where workspace_id=wid and id=tid for update;
  if not found then raise no_data_found; end if;
  if item.assignee is distinct from expected_assignee then raise sqlstate 'PT409'; end if;
  perform 1 from public.workspace_members where workspace_id=wid and user_id in (actor,item.assignee)
    order by user_id for share;
  if item.assignee is null or item.assignee=actor or not private.can_assign_team_member(wid,item.assignee)
    or (not private.is_platform_admin() and not exists (
      select 1 from public.workspace_members caller join public.workspace_members target on target.workspace_id=caller.workspace_id
      where caller.workspace_id=wid and caller.user_id=actor and target.user_id=item.assignee
        and private.lower_task_role(caller.role,target.role)
    )) then raise insufficient_privilege; end if;
  if request_changes is null or length(note)>1000
    or (request_changes and note='')
    or (not request_changes and (stars is null or stars not between 1 and 5))
    then raise check_violation; end if;
  if item.status not in ('review','approved','done') or (request_changes and item.status not in ('review','approved'))
    then raise sqlstate 'PT409'; end if;
  if not private.consume_budget(actor,wid,'mutation') then raise sqlstate 'PT429'; end if;
  update public.tasks set status=case when request_changes then 'changes' when item.status='review' then 'approved' else item.status end,
    review_rating=case when request_changes then null else stars end,review_note=nullif(note,''),reviewed_at=now()
    where workspace_id=wid and id=tid;
end $$;

create or replace function private.can_review_time(wid uuid,author uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select private.can_use_workspace_feature(wid,'time') and author<>(select auth.uid()) and (
    (private.is_platform_admin() and exists (
      select 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=author
    )) or exists (
    select 1 from public.workspace_members r join public.workspace_members a on a.workspace_id=r.workspace_id
    where r.workspace_id=wid and r.user_id=(select auth.uid()) and a.user_id=author
      and ((r.role in ('owner','md') and a.role='head')
        or (r.role='head' and r.department_code=a.department_code and a.role in ('member','analyst','lead','manager')))
  ))
$$;
