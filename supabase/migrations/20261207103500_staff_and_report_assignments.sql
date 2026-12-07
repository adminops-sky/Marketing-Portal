set local lock_timeout='5s';

create function private.check_reporting_manager()
returns trigger language plpgsql security definer set search_path='' as $$
declare role_name text;
begin
  if new.reports_to is null or (tg_op='UPDATE' and old.reports_to is not distinct from new.reports_to) then return new; end if;
  select m.role into role_name from public.workspace_members m where m.workspace_id=new.workspace_id and m.user_id=new.user_id;
  if not private.eligible_staff_supervisor(new.workspace_id,new.reports_to,role_name) then raise foreign_key_violation; end if;
  return new;
end $$;
revoke all on function private.check_reporting_manager() from public,anon,authenticated,service_role;
create trigger check_reporting_manager before insert or update of reports_to on private.workspace_staff_settings
  for each row execute function private.check_reporting_manager();

create function private.can_set_reporting_line(wid uuid,member uuid)
returns boolean language sql stable set search_path='' as $$
  select private.current_account_is_approved() and private.can_manage_workspace_feature(wid,'staff') and exists(
    select 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=member
      and (private.personnel_role(wid)='owner'
        or (private.personnel_role(wid)='admin' and m.role not in ('owner','admin','md')
          and not exists(select 1 from private.platform_administrators p where p.user_id=member)))
  )
$$;

create function private.staff_manager_choices(wid uuid)
returns table(member_id uuid,display_name text,member_role text,department_code text)
language sql stable security definer set search_path='' as $$
  select d.member_id,coalesce(nullif(d.display_name,''),d.email,'Workspace member'),d.member_role,d.department_code
  from private.staff_directory(wid) d
  where private.current_account_is_approved() and private.can_manage_workspace_feature(wid,'staff')
    and private.eligible_staff_supervisor(wid,d.member_id,'member')
  order by 2,1
$$;
create function public.staff_manager_choices(wid uuid)
returns table(member_id uuid,display_name text,member_role text,department_code text)
language sql stable security invoker set search_path='' as $$ select * from private.staff_manager_choices(wid) $$;

create function private.staff_reporting_lines(wid uuid,members uuid[])
returns table(member_id uuid,reports_to uuid,supervisor_name text)
language plpgsql stable security definer set search_path='' as $$
begin
  if not private.current_account_is_approved() or coalesce(private.personnel_role(wid),'') not in ('owner','admin')
    then raise insufficient_privilege; end if;
  if members is null or cardinality(members)>50 then raise invalid_parameter_value; end if;
  return query
    select m.user_id,s.reports_to,coalesce(nullif(lead.display_name,''),u.email::text)
    from public.workspace_members m
    left join private.workspace_staff_settings s on s.workspace_id=m.workspace_id and s.user_id=m.user_id
    left join public.workspace_members lead on lead.workspace_id=m.workspace_id and lead.user_id=s.reports_to
    left join auth.users u on u.id=s.reports_to
    where m.workspace_id=wid and m.user_id=any(members);
end $$;
create function public.staff_reporting_lines(wid uuid,members uuid[])
returns table(member_id uuid,reports_to uuid,supervisor_name text)
language sql stable security invoker set search_path='' as $$ select * from private.staff_reporting_lines(wid,members) $$;

create or replace function private.staff_reporting_options(wid uuid,members uuid[])
returns table(member_id uuid,options jsonb)
language plpgsql stable security definer set search_path='' as $$
begin
  if not private.current_account_is_approved() or coalesce(private.personnel_role(wid),'') not in ('owner','admin')
    or private.can_manage_workspace_feature(wid,'staff') is not true then raise insufficient_privilege; end if;
  if members is null or cardinality(members)>50 then raise invalid_parameter_value; end if;
  return query
    with directory as materialized (select * from private.staff_manager_choices(wid))
    select m.user_id,coalesce((
      select jsonb_agg(jsonb_build_object('value',d.member_id,'label',d.display_name) order by d.display_name,d.member_id)
      from directory d
      where (m.role<>'md' or d.member_role in ('owner','admin'))
        and not exists(select 1 from private.reporting_descendants(wid,m.user_id) r where r.id=d.member_id)
    ),'[]'::jsonb)
    from public.workspace_members m
    where m.workspace_id=wid and m.user_id=any(members) and private.can_set_reporting_line(wid,m.user_id);
end $$;

create or replace function private.set_staff_supervisor(wid uuid,member uuid,supervisor uuid,previous uuid)
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); report_role text;
begin
  if private.can_set_reporting_line(wid,member) is not true then raise insufficient_privilege; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,38));
  perform 1 from public.workspace_members m where m.workspace_id=wid and m.user_id in (actor,member,supervisor)
    order by m.user_id for update;
  if private.can_set_reporting_line(wid,member) is not true then raise insufficient_privilege; end if;
  if (select s.reports_to from private.workspace_staff_settings s where s.workspace_id=wid and s.user_id=member)
    is distinct from previous then raise sqlstate 'PT409'; end if;
  select m.role into strict report_role from public.workspace_members m where m.workspace_id=wid and m.user_id=member;
  if supervisor is not null and exists(select 1 from private.reporting_descendants(wid,member) where id=supervisor)
    then raise sqlstate 'PT409'; end if;
  if report_role='md' and exists(select 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=supervisor and m.role not in ('owner','admin'))
    then raise check_violation; end if;
  if not private.eligible_staff_supervisor(wid,supervisor,report_role) then raise foreign_key_violation; end if;
  if not private.consume_budget(actor,wid,'mutation') then raise sqlstate 'PT429'; end if;
  insert into private.workspace_staff_settings(workspace_id,user_id,reports_to) values(wid,member,supervisor)
    on conflict(workspace_id,user_id) do update set reports_to=excluded.reports_to;
end $$;

create or replace function private.staff_invitation_status(wid uuid)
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
      where i.workspace_id=wid and (not i.grants_platform_admin or private.is_platform_admin())
        and (i.consumed_at is not null or i.expires_at>statement_timestamp())
      order by i.email,event_at desc,i.digest
    ) latest
    order by latest.event_at desc,latest.email
    limit 100;
end $$;

create function private.staff_invitation_details(wid uuid)
returns table(email text,display_name text,member_role text,department_code text,status text,updated_at timestamptz,
  expires_at timestamptz,reports_to uuid,supervisor_name text)
language sql stable security definer set search_path='' as $$
  select s.email,s.display_name,case when i.grants_platform_admin then 'super_admin' else s.member_role end,
    s.department_code,s.status,s.updated_at,s.expires_at,i.reports_to,
    coalesce(nullif(m.display_name,''),u.email::text)
  from private.staff_invitation_status(wid) s
  cross join lateral (
    select candidate.* from private.workspace_invites candidate
    where candidate.workspace_id=wid and candidate.email=s.email
      and (not candidate.grants_platform_admin or private.is_platform_admin())
      and (candidate.consumed_at is not null or candidate.expires_at>statement_timestamp())
    order by coalesce(candidate.consumed_at,candidate.email_requested_at,candidate.expires_at-interval '48 hours') desc,candidate.digest limit 1
  ) i
  left join public.workspace_members m on m.workspace_id=wid and m.user_id=i.reports_to
  left join auth.users u on u.id=m.user_id
  where private.current_account_is_approved()
$$;
create function public.staff_invitation_details(wid uuid)
returns table(email text,display_name text,member_role text,department_code text,status text,updated_at timestamptz,
  expires_at timestamptz,reports_to uuid,supervisor_name text)
language sql stable security invoker set search_path='' as $$ select * from private.staff_invitation_details(wid) $$;

create function private.set_invitation_supervisor(wid uuid,invite_email text,supervisor uuid,expected_expiry timestamptz)
returns void language plpgsql security definer set search_path='' as $$
declare invite private.workspace_invites;
begin
  if not private.current_account_is_approved() or coalesce(private.personnel_role(wid),'') not in ('owner','admin')
    or private.can_manage_workspace_feature(wid,'staff') is not true then raise insufficient_privilege; end if;
  select * into invite from private.workspace_invites i
    where i.workspace_id=wid and i.email=lower(trim(invite_email))
      and i.expires_at=expected_expiry and i.expires_at>statement_timestamp() and i.consumed_at is null for update;
  if not found then raise no_data_found; end if;
  if (invite.grants_platform_admin and not private.is_platform_admin())
    or (private.personnel_role(wid)='admin' and invite.member_role in ('admin','md')) then raise insufficient_privilege; end if;
  if not private.eligible_staff_supervisor(wid,supervisor,case when invite.grants_platform_admin then 'super_admin' else invite.member_role end)
    or exists(select 1 from auth.users u where u.id=supervisor and lower(u.email)=invite.email) then raise foreign_key_violation; end if;
  if not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429'; end if;
  update private.workspace_invites set reports_to=supervisor where digest=invite.digest;
end $$;
create function public.set_invitation_supervisor(wid uuid,invite_email text,supervisor uuid,expected_expiry timestamptz)
returns void language sql security invoker set search_path='' as $$
  select private.set_invitation_supervisor(wid,invite_email,supervisor,expected_expiry)
$$;

create table private.report_review_assignments (
  report_id uuid primary key references public.reports(id) on delete cascade,
  workspace_id uuid not null,
  reviewer uuid not null,
  assigned_by uuid references auth.users(id) on delete set null,
  assigned_at timestamptz not null default statement_timestamp(),
  foreign key(workspace_id,reviewer) references public.workspace_members(workspace_id,user_id) on delete cascade
);
create index report_review_assignments_reviewer on private.report_review_assignments(workspace_id,reviewer);
alter table private.report_review_assignments enable row level security;
revoke all on private.report_review_assignments from public,anon,authenticated,service_role;

create function private.can_review_saved_report(wid uuid,rid uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select private.current_account_is_approved() and private.can_edit_workspace_feature(wid,'reports') and (
    private.workspace_role(wid) in ('owner','admin')
    or (private.workspace_role(wid)='manager' and private.can_open_listening(wid))
    or exists(select 1 from private.report_review_assignments a where a.report_id=rid and a.workspace_id=wid and a.reviewer=(select auth.uid()))
  )
$$;

alter policy report_draft_read on public.report_drafts using (
  exists(select 1 from public.reports r where r.id=report_drafts.report_id
    and (report_drafts.state='approved' or private.can_review_saved_report(r.workspace_id,r.id)))
);

create or replace function public.review_report_draft(wid uuid,snapshot_id uuid,draft_id uuid,decision text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if private.can_review_saved_report(wid,snapshot_id) is not true then raise insufficient_privilege; end if;
  if decision is null or decision not in ('approved','rejected') then raise check_violation; end if;
  perform 1 from public.reports r where r.workspace_id=wid and r.id=snapshot_id for update;
  if not found then raise no_data_found; end if;
  if private.can_review_saved_report(wid,snapshot_id) is not true then raise insufficient_privilege; end if;
  update public.report_drafts d set state=decision,reviewed_at=statement_timestamp(),reviewed_by=auth.uid()
    from public.reports r where r.workspace_id=wid and r.id=snapshot_id and r.id=d.report_id and d.id=draft_id and d.state='pending';
  if not found then raise no_data_found; end if;
end $$;

create function private.saved_report_review(wid uuid,rid uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare assigned uuid; label text; manageable boolean; options jsonb:='[]';
begin
  if not private.current_account_is_approved() or private.can_use_workspace_feature(wid,'reports') is not true
    or not exists(select 1 from public.reports r where r.id=rid and r.workspace_id=wid) then raise insufficient_privilege; end if;
  manageable:=private.workspace_role(wid) in ('owner','admin') and private.can_edit_workspace_feature(wid,'reports');
  select a.reviewer,coalesce(nullif(m.display_name,''),nullif(u.raw_user_meta_data->>'display_name',''),'Workspace member')
    into assigned,label from private.report_review_assignments a
    join public.workspace_members m on m.workspace_id=a.workspace_id and m.user_id=a.reviewer
    join auth.users u on u.id=m.user_id where a.report_id=rid and a.workspace_id=wid;
  if manageable then
    select coalesce(jsonb_agg(jsonb_build_object('id',m.user_id,'name',
      coalesce(nullif(m.display_name,''),nullif(u.raw_user_meta_data->>'display_name',''),u.email::text,'Workspace member'))
      order by m.display_name,m.user_id),'[]') into options
    from public.workspace_members m join auth.users u on u.id=m.user_id
    where m.workspace_id=wid and private.account_is_approved(m.user_id) and private.workspace_feature_write_for(wid,m.user_id,'reports');
  end if;
  return jsonb_build_object('reviewer',assigned,'reviewerName',label,'canAssign',manageable,
    'canReview',private.can_review_saved_report(wid,rid),'options',options);
end $$;
create function public.saved_report_review(wid uuid,rid uuid)
returns jsonb language sql stable security invoker set search_path='' as $$ select private.saved_report_review(wid,rid) $$;

create function private.assign_saved_report_reviewer(wid uuid,rid uuid,reviewer uuid)
returns void language plpgsql security definer set search_path='' as $$
declare changed uuid;
begin
  if not private.current_account_is_approved() or coalesce(private.workspace_role(wid),'') not in ('owner','admin')
    or private.can_edit_workspace_feature(wid,'reports') is not true then raise insufficient_privilege; end if;
  perform 1 from public.reports r where r.id=rid and r.workspace_id=wid for update;
  if not found then raise no_data_found; end if;
  if reviewer is not null then
    perform 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=reviewer for share;
    if not found or not private.account_is_approved(reviewer) or not private.workspace_feature_write_for(wid,reviewer,'reports')
      then raise foreign_key_violation; end if;
  end if;
  if not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429'; end if;
  if reviewer is null then
    delete from private.report_review_assignments a where a.report_id=rid returning a.reviewer into changed;
    if changed is not null then
      insert into private.user_events(event_group,event_code,actor_id,subject_id,workspace_id)
        values('work','report_reviewer_removed',auth.uid(),changed,wid);
    end if;
  else
    insert into private.report_review_assignments as a(report_id,workspace_id,reviewer,assigned_by)
      values(rid,wid,reviewer,auth.uid()) on conflict(report_id) do update
      set reviewer=excluded.reviewer,assigned_by=excluded.assigned_by,assigned_at=excluded.assigned_at
      where a.reviewer is distinct from excluded.reviewer returning a.report_id into changed;
    if changed is not null then
      insert into private.user_events(event_group,event_code,actor_id,subject_id,workspace_id)
        values('work','report_reviewer_assigned',auth.uid(),reviewer,wid);
      insert into private.portal_notification_events(workspace_id,area,action,actor_id,subject_id,resource_id)
        values(wid,'report','assigned',auth.uid(),reviewer,rid);
    end if;
  end if;
end $$;
create function public.assign_saved_report_reviewer(wid uuid,rid uuid,reviewer uuid)
returns void language sql security invoker set search_path='' as $$ select private.assign_saved_report_reviewer(wid,rid,reviewer) $$;

revoke all on function private.can_set_reporting_line(uuid,uuid),private.can_review_saved_report(uuid,uuid),
  private.staff_manager_choices(uuid),public.staff_manager_choices(uuid),
  private.staff_reporting_lines(uuid,uuid[]),public.staff_reporting_lines(uuid,uuid[]),
  private.staff_invitation_details(uuid),public.staff_invitation_details(uuid),
  private.set_invitation_supervisor(uuid,text,uuid,timestamptz),public.set_invitation_supervisor(uuid,text,uuid,timestamptz),
  private.saved_report_review(uuid,uuid),public.saved_report_review(uuid,uuid),
  private.assign_saved_report_reviewer(uuid,uuid,uuid),public.assign_saved_report_reviewer(uuid,uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function private.can_review_saved_report(uuid,uuid),
  private.staff_manager_choices(uuid),public.staff_manager_choices(uuid),
  private.staff_reporting_lines(uuid,uuid[]),public.staff_reporting_lines(uuid,uuid[]),
  private.staff_invitation_details(uuid),public.staff_invitation_details(uuid),
  private.set_invitation_supervisor(uuid,text,uuid,timestamptz),public.set_invitation_supervisor(uuid,text,uuid,timestamptz),
  private.saved_report_review(uuid,uuid),public.saved_report_review(uuid,uuid),
  private.assign_saved_report_reviewer(uuid,uuid,uuid),public.assign_saved_report_reviewer(uuid,uuid,uuid)
  to authenticated;
notify pgrst,'reload schema';
