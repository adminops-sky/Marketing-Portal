-- Staff email links use the same one-hour lifetime as the Auth email token.
update private.workspace_invites
set expires_at=least(expires_at,email_requested_at+interval '1 hour')
where email_requested_at is not null and consumed_at is null;

create or replace function private.create_staff_email_invite(wid uuid,invite_email text,invite_role text,department text,
  invite_name text,invite_title text)
returns text language plpgsql security definer set search_path='' as $$
declare
  normalized_email text:=lower(trim(invite_email));
  issued_at timestamptz:=statement_timestamp();
  code text;
begin
  if coalesce(private.personnel_role(wid),'') not in ('owner','admin') then raise insufficient_privilege; end if;
  if normalized_email is null or length(normalized_email)>254 then raise check_violation; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text||':'||normalized_email,30));
  if exists(select 1 from private.workspace_invites i where i.workspace_id=wid and i.email=normalized_email
    and i.email_requested_at>issued_at-interval '1 minute') then
    raise sqlstate 'PT429' using message='Invitation resend is rate limited';
  end if;
  if coalesce(private.personnel_role(wid),'') not in ('owner','admin') then raise insufficient_privilege; end if;
  code:=public.create_workspace_person_invite(wid,normalized_email,invite_role,department,invite_name,invite_title);
  update private.workspace_invites set email_requested_at=issued_at,expires_at=issued_at+interval '1 hour'
    where digest=sha256(convert_to(code,'UTF8'));
  return code;
end $$;

drop function public.staff_invitation_status(uuid);
drop function private.staff_invitation_status(uuid);
create function private.staff_invitation_status(wid uuid)
returns table(email text,display_name text,member_role text,department_code text,status text,updated_at timestamptz,
  expires_at timestamptz)
language plpgsql stable security definer set search_path='' as $$
begin
  if coalesce(private.personnel_role(wid),'') not in ('owner','admin') then raise insufficient_privilege; end if;
  return query
    select latest.email,latest.display_name,latest.member_role,latest.department_code,
      case when latest.consumed_at is null then 'pending' else 'accepted' end,latest.event_at,
      case when latest.consumed_at is null then latest.expires_at end
    from (
      select distinct on (i.email) i.email,i.display_name,i.member_role,i.department_code,i.consumed_at,i.expires_at,
        coalesce(i.consumed_at,i.email_requested_at,i.expires_at-interval '48 hours') as event_at
      from private.workspace_invites i
      where i.workspace_id=wid and (i.consumed_at is not null or i.expires_at>statement_timestamp())
      order by i.email,event_at desc,i.digest
    ) latest
    order by latest.event_at desc,latest.email
    limit 100;
end $$;

create function public.staff_invitation_status(wid uuid)
returns table(email text,display_name text,member_role text,department_code text,status text,updated_at timestamptz,
  expires_at timestamptz)
language sql stable security invoker set search_path='' as $$
  select * from private.staff_invitation_status(wid)
$$;

-- Check the workspace capability before consuming the Auth token. The full
-- redemption check still verifies the signed-in recipient and inviter access.
create function public.staff_invitation_active(invite_code text)
returns boolean language sql stable security definer set search_path='' as $$
  select coalesce(invite_code ~ '^[a-f0-9]{64}$' and exists (
    select 1 from private.workspace_invites i
    where i.digest=sha256(convert_to(invite_code,'UTF8'))
      and i.expires_at>statement_timestamp() and i.consumed_at is null
  ),false)
$$;

create function private.delete_workspace_department(wid uuid,department_code text,confirmation text)
returns void language plpgsql security definer set search_path='' as $$
declare label text;
begin
  if not private.can_manage_workspace_feature(wid,'staff') or private.personnel_role(wid) is distinct from 'owner' then
    raise insufficient_privilege;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,38));
  perform 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=auth.uid() for share;
  if not private.can_manage_workspace_feature(wid,'staff') or private.personnel_role(wid) is distinct from 'owner' then
    raise insufficient_privilege;
  end if;
  select d.name into label from public.workspace_departments d where d.workspace_id=wid and d.code=department_code for update;
  if not found then raise no_data_found; end if;
  if confirmation is distinct from label then raise check_violation; end if;
  if not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429'; end if;

  if exists(select 1 from public.workspace_members m where m.workspace_id=wid and m.department_code=delete_workspace_department.department_code)
    or exists(select 1 from private.workspace_invites i where i.workspace_id=wid and i.department_code=delete_workspace_department.department_code
      and i.consumed_at is null and i.expires_at>statement_timestamp()) then
    raise foreign_key_violation using message='Reassign staff and clear pending invitations before deleting this department';
  end if;
  update private.workspace_invites i set department_code=null
    where i.workspace_id=wid and i.department_code=delete_workspace_department.department_code;
  delete from public.workspace_departments d where d.workspace_id=wid and d.code=department_code;
end $$;

create function public.delete_workspace_department(wid uuid,department_code text,confirmation text)
returns void language sql security invoker set search_path='' as $$
  select private.delete_workspace_department(wid,department_code,confirmation)
$$;

create function private.remove_workspace_staff(wid uuid,member uuid)
returns void language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=auth.uid();
  caller_role text;
  target_role text;
  organization uuid;
  removed_at timestamptz:=clock_timestamp();
begin
  if actor is null or member is null or member=actor or not private.can_manage_workspace_feature(wid,'staff') then
    raise insufficient_privilege;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,38));
  perform pg_advisory_xact_lock(hashtextextended(member::text,5));
  perform 1 from public.workspace_members m where m.workspace_id=wid and m.user_id in (actor,member)
    order by m.user_id for update;
  caller_role:=private.personnel_role(wid);
  select m.role into target_role from public.workspace_members m where m.workspace_id=wid and m.user_id=member;
  if not private.can_manage_workspace_feature(wid,'staff') or coalesce(caller_role,'') not in ('owner','admin')
    or target_role is null or (caller_role='admin' and target_role in ('owner','admin','md')) then
    raise insufficient_privilege;
  end if;
  if not private.consume_budget(actor,wid,'mutation') then raise sqlstate 'PT429'; end if;

  update public.time_entries e set state='stopped',resumed_at=null,ended_at=greatest(removed_at,e.started_at),
    elapsed_seconds=e.elapsed_seconds+coalesce(greatest(0,floor(extract(epoch from removed_at-e.resumed_at)))::integer,0)
    where e.workspace_id=wid and e.user_id=member and e.state in ('running','paused');
  update public.tasks set assignee=null where workspace_id=wid and assignee=member;
  update public.sources set scheduled_by=null,next_collection_at=null where workspace_id=wid and scheduled_by=member;
  delete from private.agent_workspace_grants where workspace_id=wid and user_id=member;
  update private.workspace_invites i set expires_at=removed_at where i.workspace_id=wid and i.consumed_at is null
    and i.expires_at>removed_at and (i.invited_by=member or i.email=(select lower(u.email) from auth.users u where u.id=member));
  delete from public.workspace_members where workspace_id=wid and user_id=member;

  select w.organization_id into organization from public.workspaces w where w.id=wid;
  if not exists(select 1 from public.workspace_members m join public.workspaces w on w.id=m.workspace_id
    where w.organization_id=organization and m.user_id=member) then
    -- Organization ownership follows the workspace when its former owner leaves the organization.
    if caller_role='owner' and exists(select 1 from public.organization_members om
      where om.organization_id=organization and om.user_id=member and om.role='owner') then
      insert into public.organization_members(organization_id,user_id,role) values(organization,actor,'owner')
        on conflict (organization_id,user_id) do update set role='owner';
    end if;
    delete from public.organization_members where organization_id=organization and user_id=member
      and (role<>'owner' or caller_role='owner');
  end if;
end $$;

create function public.remove_workspace_staff(wid uuid,member uuid)
returns void language sql security invoker set search_path='' as $$
  select private.remove_workspace_staff(wid,member)
$$;

-- Preserve collaborative work and review history while releasing references
-- to the deleted Auth account. The user's own time entries are personal records.
alter table public.tasks alter column created_by drop not null,
  drop constraint tasks_created_by_fkey,
  add constraint tasks_created_by_fkey foreign key(created_by) references auth.users(id) on delete set null;
alter table public.time_entries drop constraint time_entries_user_id_fkey,
  add constraint time_entries_user_id_fkey foreign key(user_id) references auth.users(id) on delete cascade,
  drop constraint time_entries_reviewed_by_fkey,
  add constraint time_entries_reviewed_by_fkey foreign key(reviewed_by) references auth.users(id) on delete set null,
  drop constraint time_review_valid,
  add constraint time_review_valid check (
    (review_status='pending' and review_rating is null and reviewed_by is null and reviewed_at is null)
    or (state='stopped' and reviewed_at is not null and
      ((review_status='approved' and review_rating is not null)
        or (review_status='returned' and review_rating is null and length(trim(review_note))>0))));
alter table public.time_entry_notes alter column author_id drop not null,
  drop constraint time_entry_notes_author_id_fkey,
  add constraint time_entry_notes_author_id_fkey foreign key(author_id) references auth.users(id) on delete set null;
alter table public.sync_runs alter column requested_by drop not null,
  drop constraint sync_runs_requested_by_fkey,
  add constraint sync_runs_requested_by_fkey foreign key(requested_by) references auth.users(id) on delete set null;
alter table public.reports alter column created_by drop not null,
  drop constraint reports_created_by_fkey,
  add constraint reports_created_by_fkey foreign key(created_by) references auth.users(id) on delete set null;
alter table public.workspace_assets alter column created_by drop not null,
  drop constraint workspace_assets_created_by_fkey,
  add constraint workspace_assets_created_by_fkey foreign key(created_by) references auth.users(id) on delete set null;
alter table public.report_drafts alter column requested_by drop not null,
  drop constraint report_drafts_requested_by_fkey,
  add constraint report_drafts_requested_by_fkey foreign key(requested_by) references auth.users(id) on delete set null,
  drop constraint report_drafts_reviewed_by_fkey,
  add constraint report_drafts_reviewed_by_fkey foreign key(reviewed_by) references auth.users(id) on delete set null,
  drop constraint report_drafts_check,
  add constraint report_drafts_review_state check (
    (state='pending' and reviewed_at is null and reviewed_by is null) or (state<>'pending' and reviewed_at is not null));

create index tasks_creator_idx on public.tasks(created_by) where created_by is not null;
create index time_entries_account_owner_idx on public.time_entries(user_id);
create index time_entries_reviewer_idx on public.time_entries(reviewed_by) where reviewed_by is not null;
create index time_notes_author_idx on public.time_entry_notes(author_id) where author_id is not null;
create index sync_runs_requestor_idx on public.sync_runs(requested_by) where requested_by is not null;
create index reports_creator_idx on public.reports(created_by) where created_by is not null;
create index workspace_assets_creator_idx on public.workspace_assets(created_by) where created_by is not null;
create index report_drafts_reviewer_idx on public.report_drafts(reviewed_by) where reviewed_by is not null;
create index sources_schedule_owner_idx on public.sources(scheduled_by) where scheduled_by is not null;
create index workspace_invites_inviter_idx on private.workspace_invites(invited_by);

-- This endpoint is only used after the application authenticates the caller
-- against Auth and verifies the typed confirmation email.
create function public.delete_own_account(member uuid,confirmation text)
returns void language plpgsql security definer set search_path='' as $$
declare account_email text; member_workspace uuid;
begin
  select u.email into account_email from auth.users u where u.id=member for update;
  if not found or confirmation is null or account_email is null or lower(trim(confirmation))<>lower(account_email) then
    raise check_violation using message='Account email does not match';
  end if;

  for member_workspace in select m.workspace_id from public.workspace_members m where m.user_id=member order by m.workspace_id loop
    perform pg_advisory_xact_lock(hashtextextended(member_workspace::text,38));
  end loop;
  perform 1 from public.workspace_members m where m.user_id=member order by m.workspace_id for update;
  if exists(select 1 from public.workspace_members m where m.user_id=member and m.role='owner' and not exists (
    select 1 from public.workspace_members other where other.workspace_id=m.workspace_id and other.role='owner' and other.user_id<>member
  )) then raise sqlstate 'PT409' using message='Transfer ownership before deleting this account'; end if;

  insert into public.organization_members(organization_id,user_id,role)
  select distinct on (org.organization_id) org.organization_id,successor.user_id,'owner'
  from public.organization_members org
  join public.workspaces w on w.organization_id=org.organization_id
  join public.workspace_members successor on successor.workspace_id=w.id and successor.role='owner' and successor.user_id<>member
  where org.user_id=member and org.role='owner' and not exists (
    select 1 from public.organization_members other where other.organization_id=org.organization_id and other.role='owner'
      and other.user_id<>member
  ) order by org.organization_id,successor.user_id
  on conflict (organization_id,user_id) do update set role='owner';

  update public.tasks t set assignee=null where t.assignee=member and exists (
    select 1 from public.workspace_members m where m.user_id=member and m.workspace_id=t.workspace_id
  );
  update public.sources set scheduled_by=null,next_collection_at=null where scheduled_by=member;
  delete from private.workspace_invites where email=lower(account_email);
  delete from private.api_rate_buckets where actor=member;
  delete from auth.users where id=member;
end $$;

revoke all on function public.staff_invitation_status(uuid),private.staff_invitation_status(uuid),
  public.delete_workspace_department(uuid,text,text),private.delete_workspace_department(uuid,text,text),
  public.remove_workspace_staff(uuid,uuid),private.remove_workspace_staff(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.staff_invitation_status(uuid),private.staff_invitation_status(uuid),
  public.delete_workspace_department(uuid,text,text),private.delete_workspace_department(uuid,text,text),
  public.remove_workspace_staff(uuid,uuid),private.remove_workspace_staff(uuid,uuid) to authenticated;
revoke all on function public.staff_invitation_active(text),public.delete_own_account(uuid,text)
  from public,anon,authenticated,service_role;
grant execute on function public.staff_invitation_active(text),public.delete_own_account(uuid,text) to service_role;
