begin;
set local lock_timeout='5s';

create or replace function private.check_reporting_manager()
returns trigger language plpgsql security definer set search_path='' as $$
declare role_name text;
begin
  if new.reports_to is null or (tg_op='UPDATE' and old.reports_to is not distinct from new.reports_to) then return new; end if;
  -- An upsert can preserve a reporting line created before the manager rules changed.
  if tg_op='INSERT' and exists(
    select 1 from private.workspace_staff_settings s where s.workspace_id=new.workspace_id
      and s.user_id=new.user_id and s.reports_to=new.reports_to
  ) then return new; end if;
  select m.role into role_name from public.workspace_members m where m.workspace_id=new.workspace_id and m.user_id=new.user_id;
  if not private.eligible_staff_supervisor(new.workspace_id,new.reports_to,role_name) then raise foreign_key_violation; end if;
  return new;
end $$;
create or replace function public.redeem_workspace_invite(invite_code text)
returns uuid language plpgsql security definer set search_path='' as $$
declare invitation private.workspace_invites; actor uuid:=auth.uid(); org uuid; enrolled uuid; target_workspace uuid; owns_lifecycle_guard boolean;
begin
  if actor is null or private.oauth_client() is not null or invite_code is null or invite_code !~ '^[a-f0-9]{64}$'
    then raise insufficient_privilege; end if;
  select * into invitation from private.workspace_invites where digest=sha256(convert_to(invite_code,'UTF8'));
  if not found or not private.workspace_invite_is_eligible(invitation) then raise insufficient_privilege; end if;
  target_workspace:=invitation.workspace_id;
  -- Member removal takes the workspace lock before touching invitations.
  perform pg_advisory_xact_lock(hashtextextended(target_workspace::text,38));
  select * into invitation from private.workspace_invites where workspace_id=target_workspace
    and digest=sha256(convert_to(invite_code,'UTF8')) for update;
  if not found or not private.workspace_invite_is_eligible(invitation) then raise insufficient_privilege; end if;
  perform 1 from public.workspace_members m where m.workspace_id=invitation.workspace_id
    and m.user_id in (invitation.invited_by,invitation.reports_to,actor) order by m.user_id for share;
  perform 1 from private.platform_administrators p where p.user_id=invitation.invited_by for share;
  perform 1 from auth.users u where u.id=actor for update;
  if not private.workspace_invite_is_eligible(invitation) then raise insufficient_privilege; end if;

  if not private.current_account_is_approved() then
    if not private.is_platform_admin_actor(invitation.invited_by) then raise sqlstate 'PT403'; end if;
    update private.account_approvals a set approved_at=statement_timestamp(),approved_by=invitation.invited_by
      where a.user_id=actor and a.approved_at is null;
  end if;
  -- The invitee's eventual Staff level cannot block completing this validated enrollment.
  insert into private.member_lifecycle_transactions(transaction_id,actor_id) values(txid_current(),actor)
    on conflict do nothing returning true into owns_lifecycle_guard;
  select w.organization_id into strict org from public.workspaces w where w.id=invitation.workspace_id for key share;
  insert into public.organization_members(organization_id,user_id,role) values(org,actor,'member') on conflict do nothing;
  insert into public.workspace_members(workspace_id,user_id,role,department_code,display_name,job_title)
    values(invitation.workspace_id,actor,invitation.member_role,invitation.department_code,invitation.display_name,invitation.job_title)
    on conflict do nothing returning user_id into enrolled;
  if invitation.grants_platform_admin then
    if enrolled is null then raise insufficient_privilege; end if;
    insert into private.platform_administrators(user_id) values(actor) on conflict do nothing;
  end if;
  if enrolled is not null and invitation.reports_to is not null then
    insert into private.workspace_staff_settings(workspace_id,user_id,reports_to)
      values(invitation.workspace_id,actor,invitation.reports_to);
  end if;
  update private.workspace_invites set consumed_at=statement_timestamp() where digest=invitation.digest;
  if owns_lifecycle_guard then
    delete from private.member_lifecycle_transactions where transaction_id=txid_current() and actor_id=actor;
  end if;
  return invitation.workspace_id;
end $$;

create function private.report_draft_update_allowed(wid uuid,member uuid)
returns boolean language sql stable set search_path='' as $$
  select private.account_is_approved(member) and private.workspace_feature_write_for(wid,member,'reports') and (
    private.is_platform_admin_actor(member) or not exists(
      select 1 from private.workspace_member_section_levels s join public.workspace_members m using(workspace_id,user_id)
      where s.workspace_id=wid and s.user_id=member and m.role<>'owner' and m.custom_role_id is null
        and 'report_drafts.update'=any(s.blocked_functions)
    )
  )
$$;
revoke all on function private.report_draft_update_allowed(uuid,uuid) from public,anon,authenticated,service_role;

create or replace function public.review_report_draft(wid uuid,snapshot_id uuid,draft_id uuid,decision text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if private.can_review_saved_report(wid,snapshot_id) is not true
    or private.report_draft_update_allowed(wid,auth.uid()) is not true then raise insufficient_privilege; end if;
  if decision is null or decision not in ('approved','rejected') then raise check_violation; end if;
  perform 1 from public.reports r where r.workspace_id=wid and r.id=snapshot_id for update;
  if not found then raise no_data_found; end if;
  if private.can_review_saved_report(wid,snapshot_id) is not true
    or private.report_draft_update_allowed(wid,auth.uid()) is not true then raise insufficient_privilege; end if;
  update public.report_drafts d set state=decision,reviewed_at=statement_timestamp(),reviewed_by=auth.uid()
    from public.reports r where r.workspace_id=wid and r.id=snapshot_id and r.id=d.report_id and d.id=draft_id and d.state='pending';
  if not found then raise no_data_found; end if;
end $$;

create or replace function private.saved_report_review(wid uuid,rid uuid)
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
    where m.workspace_id=wid and private.report_draft_update_allowed(wid,m.user_id);
  end if;
  return jsonb_build_object('reviewer',assigned,'reviewerName',label,'canAssign',manageable,
    'canReview',private.can_review_saved_report(wid,rid) and private.report_draft_update_allowed(wid,auth.uid()),'options',options);
end $$;
-- An assignment points to its current delivery. Expiring an event leaves the assignment intact.
alter table private.report_review_assignments add column notification_event_id bigint;
update private.report_review_assignments a set notification_event_id=(
  select e.id from private.portal_notification_events e
  where e.workspace_id=a.workspace_id and e.resource_id=a.report_id and e.subject_id=a.reviewer
    and e.area='report' and e.action='assigned' and e.happened_at>=a.assigned_at
  order by e.id desc limit 1
);

create or replace function private.assign_saved_report_reviewer(wid uuid,rid uuid,reviewer uuid)
returns void language plpgsql security definer set search_path='' as $$
declare changed uuid; notification bigint;
begin
  if not private.current_account_is_approved() or coalesce(private.workspace_role(wid),'') not in ('owner','admin')
    or private.can_edit_workspace_feature(wid,'reports') is not true then raise insufficient_privilege; end if;
  perform 1 from public.reports r where r.id=rid and r.workspace_id=wid for update;
  if not found then raise no_data_found; end if;
  if reviewer is not null then
    perform 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=reviewer for share;
    if not found or private.report_draft_update_allowed(wid,reviewer) is not true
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
        values(wid,'report','assigned',auth.uid(),reviewer,rid) returning id into notification;
      update private.report_review_assignments a set notification_event_id=notification where a.report_id=rid;
    end if;
  end if;
end $$;
create or replace function private.portal_notification_visible(event private.portal_notification_events, viewer uuid, verified_email text,
  approved boolean, platform boolean)
returns boolean language plpgsql stable set search_path='' as $$
declare
  role_name text;
  feature_name text;
begin
  if event.actor_id=viewer then return false; end if;
  if event.area='account' then
    return (platform or event.subject_id=viewer) is true;
  end if;
  if event.area='invitation' and event.invitation_email=verified_email and exists(
    select 1 from private.workspace_invites i where i.workspace_id=event.workspace_id and lower(i.email)=verified_email
      and i.consumed_at is null and i.expires_at>statement_timestamp()
  ) then return true; end if;
  if not approved then return false; end if;

  select m.role into role_name from public.workspace_members m where m.workspace_id=event.workspace_id and m.user_id=viewer;
  if platform and event.workspace_id is not null then role_name:='owner'; end if;
  if role_name is null then return false; end if;
  if event.area='workspace' then return role_name in ('owner','admin'); end if;
  if event.area in ('staff','permissions') and event.subject_id=viewer then return true; end if;
  if event.area in ('invitation','staff','permissions') then
    return role_name in ('owner','admin') and private.can_use_workspace_feature(event.workspace_id,'staff') is true;
  end if;

  feature_name:=case event.area
    when 'task' then 'tasks' when 'project' then 'projects' when 'campaign' then 'campaigns'
    when 'source' then 'listening' when 'signal' then 'listening' when 'collection' then 'listening'
    when 'report' then 'reports' when 'report_draft' then 'reports' when 'file' then 'assets'
    when 'time' then 'time' when 'client' then 'accounts' when 'segmentation' then 'listening'
    when 'integration' then 'integrations' end;
  if feature_name is null or private.can_use_workspace_feature(event.workspace_id,feature_name) is not true then return false; end if;

  if event.area='report' and event.action='assigned' then
    return event.subject_id=viewer and exists(
      select 1 from private.report_review_assignments a where a.report_id=event.resource_id
        and a.workspace_id=event.workspace_id and a.reviewer=viewer and a.notification_event_id=event.id
    ) and private.can_review_saved_report(event.workspace_id,event.resource_id)
      and private.report_draft_update_allowed(event.workspace_id,viewer);
  end if;
  if event.area='task' then
    return exists(
      select 1 from public.tasks t where t.workspace_id=event.workspace_id and t.id=event.resource_id
        and (t.assignee=viewer or t.created_by=viewer
          or platform or (role_name in ('owner','admin','md','head','manager','lead')
            and t.assignee in (select private.workspace_reporting_members(event.workspace_id))))
        and (private.can_see_task(event.workspace_id,t.assignee,t.created_by)
          or private.can_read_report_assignment(event.workspace_id,t.assignee))
    ) or (event.action='removed' and event.subject_id=viewer) is true;
  end if;
  if event.area='time' then
    return (event.subject_id=viewer or (role_name in ('owner','md','head')
      and event.subject_id in (select private.workspace_reporting_members(event.workspace_id)))) is true;
  end if;
  if event.area='collection' then
    return (event.subject_id=viewer or role_name in ('owner','admin','md','head','manager','analyst')) is true;
  end if;
  if event.area='client' then
    return private.can_manage_time_accounts(event.workspace_id) is true or exists(
      select 1 from public.time_account_assignments a where a.workspace_id=event.workspace_id
        and a.account_id=event.resource_id and a.user_id=viewer);
  end if;
  if event.area='report_draft' then
    return (event.subject_id=viewer or role_name in ('owner','admin','md','manager','analyst')) is true;
  end if;
  if event.area in ('integration','segmentation') then return role_name in ('owner','admin','manager','analyst'); end if;
  return true;
end $$;
notify pgrst,'reload schema';
commit;
