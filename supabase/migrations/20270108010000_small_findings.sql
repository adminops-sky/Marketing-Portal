-- The small findings of the access audit that were still open.
-- 1. Accounts: a Super Admin declines a request, the own demo goes with its person, an Owner may do here what an Admin may.
-- 2. Invitations: somebody else can renew one, a group applies as it is on the day somebody joins, and the lists show no old rows.
-- 3. Roles and groups: a label keeps nothing alive, a setting needs Full access, and one function answers whether an action is blocked.
-- 4. Whoever becomes a Viewer or Managing director manages no client any more.
-- 5. Departments belong to the Owner and to Admins with Full access to Staff.
-- 6. Hours and tasks: a timer stops with the right to edit hours, and returned hours are announced again.
-- 7. AI apps and collection: an app needs a membership, and a waiting one-time collection passes to somebody else.
-- 8. CRM: a sender takes a review back, managers hear about leads that lost their approver, and the access page says when a role is closed.
set local lock_timeout='4s';

create or replace function pg_temp.patch(fn regprocedure,before_text text,after_text text) returns void language plpgsql as $$
declare body text:=pg_get_functiondef(fn);
begin
  if (length(body)-length(replace(body,before_text,'')))/length(before_text)<>1 then raise exception '% changed near: %',fn,left(before_text,80); end if;
  execute replace(body,before_text,after_text);
end $$;

-- 1. An account in a workspace is still refused.
select pg_temp.patch('private.delete_platform_user(uuid,uuid,text)',$q$      -- new: without a workspace and approved is enough
      and (exists(select 1 from public.workspace_members m where m.user_id=member) or not private.account_is_approved(member)))$q$,
  $q$      -- Without a workspace is enough. That is also how a request for an account is declined.
      and exists(select 1 from public.workspace_members m where m.user_id=member))$q$);
-- Only a request that nobody decided yet is declined. The locks come in the same order as in `delete_platform_user`.
create function public.decline_account_request(member uuid,confirmation text) returns void
language plpgsql security definer set search_path='' as $$
begin
  perform private.platform_user_scope(null,true);
  perform pg_advisory_xact_lock(hashtextextended('platform-account-management',0));
  perform 1 from auth.users u where u.id=member for update;
  if not exists(select from private.account_approvals a where a.user_id=member and a.approved_at is null) then raise insufficient_privilege; end if;
  perform private.delete_platform_user(null,member,confirmation);
end $$;
revoke all on function public.decline_account_request(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.decline_account_request(uuid,text) to authenticated;
select pg_temp.patch('private.capture_portal_notification()',$q$      if tg_op='UPDATE' and old.approved_at is not distinct from new.approved_at then return null; end if;$q$,
  $q$      if tg_op='UPDATE' and old.approved_at is not distinct from new.approved_at then return null; end if;
      -- Accepting an open invitation approves the account, so there is nothing to decide.
      if tg_op='INSERT' and exists(select 1 from auth.users u join private.workspace_invites i on i.email=lower(u.email)
        where u.id=subject and i.consumed_at is null and i.cancelled_at is null and i.expires_at>statement_timestamp()
          and private.invitation_issuer_valid(i)) then return null; end if;$q$);
select pg_temp.patch('public.delete_my_account(text)',$q$  insert into private.member_lifecycle_transactions values(txid_current(),auth.uid());$q$,
  $q$  -- Nobody can take over a demo, so it goes with its person.
  perform private.remove_demo_workspace();
  insert into private.member_lifecycle_transactions values(txid_current(),auth.uid());$q$);
select pg_temp.patch('public.can_administer_accounts()',$q$m.role in ('admin','md')$q$,
  $q$m.role in ('owner','admin','md')
        -- Everybody owns their own demo, so it gives nobody this right.
        and not exists(select 1 from private.workspace_demos d where d.workspace_id=m.workspace_id)$q$);

-- 2. Whoever may invite for the role may renew an invitation, also when its inviter no longer may. Only somebody who gives permission
-- groups takes over one with groups.
create function private.can_renew_invitation(invite private.workspace_invites) returns boolean
language sql stable set search_path='' as $$
  select private.can_cancel_staff_invitation(invite) and (private.invitation_issuer_valid(invite)
    or invite.permission_group_revisions='{}' or private.permission_group_manager(invite.workspace_id,auth.uid()))
$$;
revoke all on function private.can_renew_invitation(private.workspace_invites) from public,anon,authenticated,service_role;
select pg_temp.patch('private.invitation_issuer_valid(private.workspace_invites)',$q$case when invite.grants_platform_admin then 'super_admin' else invite.member_role end)$q$,
  $q$case when invite.grants_platform_admin then 'super_admin' else invite.member_role end)
    and (invite.permission_group_revisions='{}' or private.permission_group_manager(invite.workspace_id,invite.invited_by))$q$);
select pg_temp.patch('private.rotate_staff_setup_invitation(uuid,uuid,boolean)',$q$    or private.can_cancel_staff_invitation(invite) is not true or private.invitation_issuer_valid(invite) is not true
    then raise insufficient_privilege; end if;$q$,
  $q$    or private.can_renew_invitation(invite) is not true then raise insufficient_privilege; end if;$q$);
select pg_temp.patch('private.rotate_staff_setup_invitation(uuid,uuid,boolean)',$q$set digest=sha256(convert_to(code,'UTF8')),$q$,
  $q$set digest=sha256(convert_to(code,'UTF8')),
    invited_by=case when private.invitation_issuer_valid(invite) then invite.invited_by else auth.uid() end,$q$);
select pg_temp.patch('private.staff_invitation_delivery_lifecycle(uuid)',$q$      and private.can_cancel_staff_invitation(i) and private.invitation_issuer_valid(i)) is true$q$,
  $q$      and private.can_renew_invitation(i)) is true$q$);
select pg_temp.patch('private.platform_pending_invitations(uuid,text,text,integer,integer)',$q$private.invitation_issuer_valid(i),count(*) over()$q$,
  $q$private.can_renew_invitation(i),count(*) over()$q$);
-- The levels of a group count as they are now, as for its members. An archived group counts for nobody.
select pg_temp.patch('public.redeem_workspace_invite(text)',$q$      select invitation.workspace_id,actor,g.id,invitation.invited_by
        from unnest(private.checked_group_ids(invitation.workspace_id,invitation.permission_group_revisions)) g(id);$q$,
  $q$      select invitation.workspace_id,actor,g.id,invitation.invited_by from private.permission_groups g
        where g.workspace_id=invitation.workspace_id and g.archived_at is null and invitation.permission_group_revisions ? g.id::text;$q$);
select pg_temp.patch('public.redeem_workspace_invite(text)',$q$jsonb_build_object('groups',invitation.permission_group_revisions,$q$,
  $q$jsonb_build_object('groups',(select coalesce(jsonb_object_agg(g.id,g.revision),'{}') from private.workspace_member_permission_groups a
        join private.permission_groups g on g.id=a.group_id where a.workspace_id=invitation.workspace_id and a.user_id=actor),$q$);
select pg_temp.patch('private.platform_pending_invitations(uuid,text,text,integer,integer)',$q$    and private.can_cancel_staff_invitation(i)$q$,
  $q$    and private.can_cancel_staff_invitation(i)
    -- An older invitation of somebody who is already in has nothing left to do.
    and not exists(select from auth.users u where lower(u.email)=i.email and case when i.grants_platform_admin then private.is_platform_admin_actor(u.id)
      else exists(select from public.workspace_members m where m.workspace_id=i.workspace_id and m.user_id=u.id) end)$q$);
select pg_temp.patch('private.end_broken_reporting_lines()',$q$  if made_guard then delete from private.member_lifecycle_transactions$q$,
  $q$  -- An open invitation into the department that this manager leaves. Everything else is checked when the person joins.
  update private.workspace_invites i set reports_to=null
  where i.workspace_id=wid and i.reports_to=old.user_id and i.department_code=was and i.consumed_at is null
    and was<>to_jsonb(new)->>'department_code';
  if made_guard then delete from private.member_lifecycle_transactions$q$);
-- Nothing calls these any more.
drop function public.create_workspace_invite(uuid,text,text),public.create_workspace_person_invite(uuid,text,text,text,text,text),
  public.create_staff_email_invite(uuid,text,text,text,text,text),private.create_staff_email_invite(uuid,text,text,text,text,text),
  public.redeem_workspace_invite_for_user(text),public.refresh_staff_invitation_email(text),public.staff_invitation_status(uuid);

-- 3. An administrator assignment changes no access, so it counts nobody.
select pg_temp.patch('private.workspace_custom_roles(uuid)',$q$m.custom_role_id=r.id)
    + (select count(*) from private.workspace_admin_duties a where a.workspace_id=wid and a.custom_role=r.id)$q$,
  $q$m.custom_role_id=r.id)$q$);
select pg_temp.patch('private.workspace_permission_groups(uuid,uuid)',$q$a.group_id=g.id)
      + (select count(*) from private.workspace_admin_groups a where a.workspace_id=wid and a.group_id=g.id),$q$,
  $q$a.group_id=g.id),$q$);
select pg_temp.patch('private.save_permission_group(uuid,uuid,integer,text,text,jsonb,boolean)',$q$    if people is not null or exists(select from private.workspace_admin_groups where workspace_id=wid and group_id=selected) then raise foreign_key_violation; end if;$q$,
  $q$    if people is not null then raise foreign_key_violation; end if;
    delete from private.workspace_admin_groups where workspace_id=wid and group_id=selected;$q$);
select pg_temp.patch('private.delete_workspace_custom_role(uuid,uuid)',$q$  -- The composite foreign key blocks deletion while any member uses this role.
$q$,
  $q$  -- An administrator assignment is only a label. The composite foreign key blocks deletion while any member uses this role.
  update private.workspace_admin_duties d set custom_role=null where d.workspace_id=wid and d.custom_role=delete_workspace_custom_role.custom_role;
$q$);
select pg_temp.patch('public.set_signal_ai_provider(uuid,text)',$q$private.can_use_workspace_feature(wid,'integrations')$q$,
  $q$private.can_manage_workspace_feature(wid,'integrations')$q$);
select pg_temp.patch('private.management_advisor_pilot(uuid,boolean)',$q$if actor_role not in ('owner','admin') then$q$,
  $q$if actor_role not in ('owner','admin') or private.can_manage_workspace_feature(wid,'tasks') is not true then$q$);
select pg_temp.patch('public.set_collection_monthly_quota(uuid,uuid,integer)',$q$(private.can_use_workspace_feature(wid,'integrations') and$q$,
  $q$(private.can_manage_workspace_feature(wid,'integrations') and$q$);
select pg_temp.patch('private.change_signal_sentiment(uuid,text,text,text,text)',$q$  if not private.is_platform_admin() and exists (
    select 1 from private.workspace_member_section_levels l join public.workspace_members m using(workspace_id,user_id)
    where l.workspace_id=wid and l.user_id=auth.uid() and m.role<>'owner' and m.custom_role_id is null
      and ('workspace_signal_sentiments.'||case operation when 'add' then 'insert' when 'edit' then 'update' else 'delete' end)
        =any(l.blocked_functions)
  ) then raise insufficient_privilege; end if;$q$,
  $q$  if private.member_action_blocked(wid,auth.uid(),'workspace_signal_sentiments.'||case operation when 'add' then 'insert' when 'edit' then 'update' else 'delete' end)
    then raise insufficient_privilege; end if;$q$);
select pg_temp.patch('private.report_draft_update_allowed(uuid,uuid)',$q$(
    private.is_platform_admin_actor(member) or not exists(
      select 1 from private.workspace_member_section_levels s join public.workspace_members m using(workspace_id,user_id)
      where s.workspace_id=wid and s.user_id=member and m.role<>'owner' and m.custom_role_id is null
        and 'report_drafts.update'=any(s.blocked_functions)
    )
  )$q$,
  $q$not private.member_action_blocked(wid,member,'report_drafts.update')$q$);
-- Nothing calls these any more either.
drop function public.set_staff_feature_access(uuid,uuid,jsonb),public.staff_feature_access(uuid,uuid),public.save_workspace_custom_role(uuid,uuid,text,text,text[]),
  public.update_workspace_member_role(uuid,uuid,text),public.update_workspace_person(uuid,uuid,text,text,text,text);
revoke execute on function private.set_staff_feature_access(uuid,uuid,jsonb),private.staff_feature_access(uuid,uuid),
  private.save_workspace_custom_role(uuid,uuid,text,text,text[]) from authenticated;
-- The database already let a Department head change campaigns. Only "Classify with AI" was missing.
select pg_temp.patch('private.ai_category_access(uuid,uuid,text)',$q$and m.role in ('owner','admin','manager')$q$,
  $q$and m.role in ('owner','admin','head','manager')$q$);

-- 4.
select pg_temp.patch('private.update_staff_access(uuid,uuid,text,text)',$q$    perform private.stop_custom_role_timers(wid,array[member]);$q$,
  $q$    perform private.stop_custom_role_timers(wid,array[member]);
    -- Like after a removal: a client and a report name nobody who cannot do the work.
    update public.time_accounts a set manager_id=null where a.workspace_id=wid and a.manager_id=member;
    delete from private.report_review_assignments r where r.workspace_id=wid and r.reviewer=member and private.report_draft_update_allowed(wid,member) is not true;$q$);
update public.time_accounts a set manager_id=null from public.workspace_members m
  where m.workspace_id=a.workspace_id and m.user_id=a.manager_id and m.role in ('md','viewer');
delete from private.report_review_assignments r using public.workspace_members m
  where m.workspace_id=r.workspace_id and m.user_id=r.reviewer and m.role='viewer' and private.report_draft_update_allowed(r.workspace_id,r.reviewer) is not true;

-- 5. One way for everybody, in Staff management.
select pg_temp.patch('public.save_workspace_department(uuid,text,text,boolean)',$q$if private.personnel_role(wid) is distinct from 'owner' then raise insufficient_privilege; end if;$q$,
  $q$if private.can_manage_member_lifecycle(wid) is not true then raise insufficient_privilege; end if;$q$);
select pg_temp.patch('private.delete_workspace_department(uuid,text,text)',$q$begin
  if not private.can_manage_workspace_feature(wid,'staff') or private.personnel_role(wid) is distinct from 'owner' then$q$,
  $q$begin
  if private.can_manage_member_lifecycle(wid) is not true then$q$);
select pg_temp.patch('private.delete_workspace_department(uuid,text,text)',$q$for share;
  if not private.can_manage_workspace_feature(wid,'staff') or private.personnel_role(wid) is distinct from 'owner' then$q$,
  $q$for share;
  if private.can_manage_member_lifecycle(wid) is not true then$q$);
select pg_temp.patch('private.staff_function_access(uuid,uuid)',$q$c.target in ('workspace_members','workspace_departments') and m.role='md'$q$,
  $q$c.target='workspace_members' and m.role='md'$q$);
drop policy workspace_departments_create on public.workspace_departments;
drop policy feature_departments on public.workspace_departments;
revoke insert(workspace_id,code,name) on public.workspace_departments from authenticated;

-- 6.
select pg_temp.patch('private.save_staff_function_access(uuid,uuid,jsonb,jsonb,jsonb)',$q$s.blocked_functions is distinct from blocked;$q$,
  $q$s.blocked_functions is distinct from blocked;
  -- Whoever may no longer edit hours could not stop the own timer.
  perform private.recheck_group_timers(wid,array[member]);$q$);
select pg_temp.patch('private.stop_custom_role_timers(uuid,uuid[])',$q$declare stopped_at timestamptz:=clock_timestamp();
begin$q$,
  $q$declare stopped_at timestamptz:=clock_timestamp(); made_guard boolean;
begin
  -- Whoever may take the right away needs no right to edit hours for this, as in a removal.
  insert into private.member_lifecycle_transactions(transaction_id,actor_id) values(txid_current(),auth.uid()) on conflict do nothing returning true into made_guard;$q$);
select pg_temp.patch('private.stop_custom_role_timers(uuid,uuid[])',$q$and e.state in ('running','paused');$q$,
  $q$and e.state in ('running','paused');
  if made_guard then delete from private.member_lifecycle_transactions where transaction_id=txid_current(); end if;$q$);
-- A second copy of the same stop. `save_staff_section_access`, the only caller left, stops the timer after the change.
select pg_temp.patch('private.set_staff_feature_access(uuid,uuid,jsonb)',$q$  -- Closing an existing timer avoids blocking this person from starting a
  -- timer in an unrelated workspace after Time is revoked here.
  if overrides->'time'='false'::jsonb then
    stopped_at:=clock_timestamp();
    update public.time_entries e set
      elapsed_seconds=e.elapsed_seconds + coalesce(greatest(0,floor(extract(epoch from stopped_at-e.resumed_at)))::integer,0),
      resumed_at=null,ended_at=greatest(stopped_at,e.started_at),state='stopped'
    where e.workspace_id=wid and e.user_id=member and e.state in ('running','paused');
  end if;

$q$,'');
select pg_temp.patch('private.set_staff_feature_access(uuid,uuid,jsonb)','; stopped_at timestamptz;',';');
select pg_temp.patch('private.assign_workspace_custom_role(uuid,uuid,uuid,text)',$q$  if assigned_role.access_level='view' or not ('time'=any(assigned_role.features)) then
    perform pg_advisory_xact_lock(hashtextextended(member::text,5));
  end if;
$q$,
  $q$  perform pg_advisory_xact_lock(hashtextextended(member::text,5));
$q$);
select pg_temp.patch('private.assign_workspace_custom_role(uuid,uuid,uuid,text)',$q$  if assigned_role.access_level='view' or not ('time'=any(assigned_role.features)) then
    perform private.stop_custom_role_timers(wid,array[member]);
  end if;

$q$,
  $q$$q$);
select pg_temp.patch('private.assign_workspace_custom_role(uuid,uuid,uuid,text)',$q$  delete from private.workspace_feature_overrides o where o.workspace_id=wid and o.user_id=member;$q$,
  $q$  delete from private.workspace_feature_overrides o where o.workspace_id=wid and o.user_id=member;
  -- After the change, so that the people are told who may approve these hours now.
  perform private.recheck_group_timers(wid,array[member]);$q$);
select pg_temp.patch('private.capture_portal_notification()',$q$event_action:=new.review_status;$q$,
  $q$-- Whoever corrects returned hours sends them again.
        event_action:=case when new.review_status='pending' and subject=auth.uid() then 'submitted' else new.review_status end;$q$);
select pg_temp.patch('private.check_task_assignee()',$q$  if new.assignee is not null and (tg_op='INSERT' or new.assignee is distinct from old.assignee)
    and not private.can_receive_task(new.workspace_id,new.assignee)
    then raise check_violation using message='This person cannot work on tasks'; end if;$q$,
  $q$  if new.assignee is not null and (tg_op='INSERT' or new.assignee is distinct from old.assignee) then
    -- A role change in the same moment ends first, or the task would stay on a new Viewer.
    perform 1 from public.workspace_members m where m.workspace_id=new.workspace_id and m.user_id=new.assignee for share;
    if not private.can_receive_task(new.workspace_id,new.assignee) then raise check_violation using message='This person cannot work on tasks'; end if;
  end if;$q$);

-- 7.
select pg_temp.patch('public.grant_agent_workspace(uuid,text,text)',$q$    or not private.can_use_workspace_feature(wid,'integrations') then raise insufficient_privilege; end if;$q$,
  $q$    or not private.can_use_workspace_feature(wid,'integrations')
    -- An agent reads only for a member, so a Super Admin allows it only where they are one.
    or not exists(select from public.workspace_members m where m.workspace_id=wid and m.user_id=actor) then raise insufficient_privilege; end if;$q$);
select pg_temp.patch('private.require_agent_management(text,uuid,text)',$q$  for share of g,m;$q$,
  $q$  -- Not the membership: a change to Viewer locks the open tasks first and the membership second, so both would wait for each other.
  for share of g;$q$);
select pg_temp.patch('public.hosted_collection_workspaces()',$q$    select r.workspace_id,s.provider,r.created_at,r.id,r.id$q$,
  $q$    -- Without a target the scheduler first hands over the schedules of people who may no longer collect.
    select r.workspace_id,s.provider,r.created_at,case when private.can_run_source_collection(r.workspace_id,r.requested_by) then r.id end,r.id$q$);
select pg_temp.patch('public.hosted_collection_workspaces()',$q$      and private.can_run_source_collection(r.workspace_id,r.requested_by)
$q$,
  $q$      and (private.can_run_source_collection(r.workspace_id,r.requested_by)
        or r.scheduled and r.parent_signal_id is null and exists(select from private.collection_keepers(r.workspace_id)))
$q$);
-- A waiting run for comments alone is dropped, but it does not collect its page again.
select pg_temp.patch('private.hand_over_collections(uuid,uuid)',$q$r.scheduled and r.state='queued'$q$,
  $q$r.scheduled and r.parent_signal_id is null and r.state='queued'$q$);
select pg_temp.patch('private.claim_budgeted_collection(uuid,text,boolean,boolean,uuid)',$q$  update public.sync_runs r set state='failed',finished_at=now()$q$,
  $q$  -- First, because the next statement drops the waiting runs of people who may no longer collect, and a one-time collection has no other date.
  perform private.hand_over_collections(wid,null);
  update public.sync_runs r set state='failed',finished_at=now()$q$);

-- 8.
select pg_temp.patch('private.crm_settings(uuid)',$q$coalesce((select jsonb_agg(s order by name,id) from private.crm_staff(wid) s),'[]')$q$,
  $q$coalesce((select jsonb_agg(to_jsonb(s)||jsonb_build_object('closed',
        -- The section levels leave nothing of what this role shows.
        case when c.code='crm_admin' then not (v->>'recycle')::boolean
          when c.scope='none' then 'reports'=any(c.permissions) and not v->'permissions' ? 'reports' else v->>'scope'='none' end) order by s.name,s.id)
      from private.crm_staff(wid) s left join private.crm_catalog(wid) c on c.code=s.code and not s.administrator
        cross join lateral private.crm_for_member(wid,s.id) v),'[]')$q$);
select pg_temp.patch('private.crm_open_lead(private.crm_change,uuid,text)',$q$  if op in ('approve','return') then
    if not perms ? 'approve' or (w.lead).review is distinct from 'pending' or w.actor=(w.lead).submitted_by then raise insufficient_privilege; end if;
$q$,
  $q$  if op in ('approve','return') and (w.lead).review is distinct from 'pending' then raise insufficient_privilege; end if;
  -- Whoever asked for the review may take it back like any other edit, but never approve it.
  if op='approve' or (op='return' and w.actor is distinct from (w.lead).submitted_by) then
    if not perms ? 'approve' or w.actor=(w.lead).submitted_by then raise insufficient_privilege; end if;
$q$);
select pg_temp.patch('private.crm_change_stage(private.crm_change,jsonb)',$q$  if st is null or (w.lead).review='pending' or not private.crm_requirements(w.rules,w.pipe,goal,w.answers) then
$q$,
  $q$  if (w.lead).review='pending' then
    raise check_violation using message='This lead waits for its qualification review. It can move after the decision'; end if;
  if st is null or not private.crm_requirements(w.rules,w.pipe,goal,w.answers) then
$q$);
select pg_temp.patch('private.crm_reports(uuid,text,boolean)',$q$from agents a),'[]'),$q$,
  $q$from agents a
      -- A role that sees no leads sees no names either, like in crm_report.
      where viewer->>'scope'<>'none'),'[]'),$q$);
select pg_temp.patch('private.crm_remind(timestamptz)',$q$        and private.crm_inbox_eligible(wid,q.lead_id,nullif(cfg->>'backup','')::uuid,'approval')
      on conflict do nothing;
$q$,
  $q$        and private.crm_inbox_eligible(wid,q.lead_id,nullif(cfg->>'backup','')::uuid,'approval')
      on conflict do nothing;
    -- The named approver can no longer decide about these leads, so everybody who now can hears about each of them.
    -- The notice is the memory, so they hear again when it is deleted after 30 days.
    -- Whether somebody decides depends on the team, so that is asked once for each team and not for each lead.
    with waiting as materialized (
      select q.id,q.lead_id,l.team,l.owner_id from private.crm_assignment_reviews q join public.crm_leads l on l.workspace_id=wid and l.id=q.lead_id
      where q.workspace_id=wid and cfg->>'primary'<>''
    ), gone as materialized (
      select d.team from (select distinct team from waiting) d where private.crm_deciders(wid,cfg,d.team)->>'primary'=''
    ), able as materialized (
      select m.user_id,v.v from public.workspace_members m cross join lateral private.crm_for_member(wid,m.user_id) v(v)
      where m.workspace_id=wid and exists(select from gone) and v.v->'permissions' ?& array['approve','assign']
    ), sees as materialized (
      select s.team,s.owner_id,a.user_id from (select distinct w.team,w.owner_id from waiting w join gone using(team)) s cross join able a
      where private.crm_visible(a.v,a.user_id,s.owner_id,s.team)
    )
    insert into private.portal_notification_events(workspace_id,area,action,subject_id,resource_id,crm_occurrence)
      select wid,'crm','approval',u.user_id,u.lead_id,u.id from (
        select w.id,w.lead_id,s.user_id from waiting w join sees s on s.team=w.team and s.owner_id is not distinct from w.owner_id
        where not exists(select from private.portal_notification_events e where e.workspace_id=wid and e.resource_id=w.lead_id
          and e.area='crm' and e.action='approval' and e.crm_occurrence=w.id
          and (s.user_id=e.subject_id or (s.user_id=e.actor_id and e.subject_id::text<>cfg->>'primary'))) offset 0
      ) u where private.crm_inbox_eligible(wid,u.lead_id,u.user_id,'approval');
$q$);
-- A request can wait although everybody else was already reached.
select pg_temp.patch('private.crm_remind(timestamp with time zone)',$q$l.connected is null and l.closed is null and l.deleted_at is null and not l.historical) loop$q$,
  $q$l.connected is null and l.closed is null and l.deleted_at is null and not l.historical)
    or exists(select from private.crm_assignment_reviews q where q.workspace_id=w.id) loop$q$);
select pg_temp.patch('private.crm_recycle(uuid,jsonb)',$q$  insert into private.crm_recycle_log values(wid,lid,actor_id,op,stamp);
$q$,
  $q$  insert into private.crm_recycle_log values(wid,lid,actor_id,op,stamp);
  -- The rules may have changed in the meantime, and then a waiting request could not be approved. The lead stays in its team.
  if op='restore' then perform private.crm_refresh_reviews(wid); end if;
$q$);
-- A deleted lead matches no rule. Its request is checked when it comes back.
select pg_temp.patch('private.crm_refresh_reviews(uuid,uuid)',$q$(person is null or j.person_id=person)$q$,
  $q$(person is null or j.person_id=person)
        and exists(select from public.crm_leads l where l.workspace_id=wid and l.id=r.lead_id)$q$);
-- So the old request of a deleted lead must not keep a team from being removed.
select pg_temp.patch('private.crm_update(uuid,uuid,jsonb)',$q$exists(select from private.crm_assignment_reviews where workspace_id=wid and destination=before_data->>'name')$q$,
  $q$exists(select from private.crm_assignment_reviews q join public.crm_leads l on l.workspace_id=wid and l.id=q.lead_id
          where q.workspace_id=wid and q.destination=before_data->>'name')$q$);

notify pgrst,'reload schema';
