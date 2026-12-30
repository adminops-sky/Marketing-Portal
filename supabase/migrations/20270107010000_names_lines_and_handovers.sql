-- The medium findings of the access audit that were still open.
-- 1. Everybody changes their own name, and colleagues see it at once. Job titles stay with the Owner and the administrators.
-- 2. "Reports to" ends when a new role or department makes it impossible, and somebody still hears about finished tasks.
-- 3. The department Digital opens three sections, so it can be renamed and not deleted.
-- 4. A private invitation link lasts 48 hours, also one made with "New link".
-- 5. Whoever sees leads always sees their own ones. A CRM role that stops showing leads gives them back.
-- 6. The named approver counts only for the leads they can decide about. Otherwise every manager who sees a lead does.
-- 7. A collection schedule passes to an Owner or Admin when its person leaves, and somebody else can continue a social account.
-- 8. An AI app without a workspace is asked for one again when it connects.
set local lock_timeout='4s';

create or replace function pg_temp.patch(fn regprocedure,before_text text,after_text text) returns void language plpgsql as $$
declare body text:=pg_get_functiondef(fn);
begin
  if (length(body)-length(replace(body,before_text,'')))/length(before_text)<>1 then raise exception '% changed near: %',fn,left(before_text,80); end if;
  execute replace(body,before_text,after_text);
end $$;

-- 1. It takes no person, so nobody reaches the name of somebody else. The own name is no staff action, so it needs no Staff permission.
create function private.save_own_name(wid uuid,label text) returns void
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); chosen text:=btrim(label);
begin
  if private.workspace_role(wid) is null or private.current_account_is_approved() is not true then raise insufficient_privilege; end if;
  if chosen is null or length(chosen) not between 1 and 80 then raise check_violation; end if;
  if not private.consume_budget(actor,wid,'mutation') then raise sqlstate 'PT429'; end if;
  insert into private.member_lifecycle_transactions values(txid_current(),actor);
  update public.workspace_members m set display_name=chosen where m.user_id=actor;
  delete from private.member_lifecycle_transactions where transaction_id=txid_current();
  update auth.users u set raw_user_meta_data=coalesce(u.raw_user_meta_data,'{}'::jsonb)||jsonb_build_object('display_name',chosen) where u.id=actor;
end $$;
create function public.save_own_name(wid uuid,label text) returns void
language sql set search_path='' as $$ select private.save_own_name(wid,label) $$;
revoke all on function private.save_own_name(uuid,text),public.save_own_name(uuid,text) from public,anon,authenticated,service_role;
grant execute on function private.save_own_name(uuid,text),public.save_own_name(uuid,text) to authenticated;
-- A blocked "change members" does not stop a change of nothing but the name, which only the function above makes under that guard.
select pg_temp.patch('private.guard_member_function()',$q$(tg_table_name='workspace_members' or not exists ($q$,
  $q$((tg_table_name='workspace_members' and (tg_op<>'UPDATE' or to_jsonb(new)-'display_name'<>to_jsonb(old)-'display_name')) or not exists ($q$);
-- The menu shows the name that colleagues see.
select pg_temp.patch('public.portal_workspace_context(uuid)',$q$'display_name',public.current_account_display_name()$q$,
  $q$'display_name',coalesce((select nullif(m.display_name,'') from public.workspace_members m
      where m.workspace_id=w.id and m.user_id=(select auth.uid())),public.current_account_display_name())$q$);
select pg_temp.patch('private.edit_platform_user(uuid,uuid,text,text,text,text)',$q$'job_title',job) where u.id=member;$q$,$q$'job_title',job) where u.id=member;
    update public.workspace_members m set display_name=label where m.user_id=member;$q$);
select pg_temp.patch('private.save_owner_staff_details(uuid,uuid,text,text,uuid,numeric)',$q$is distinct from label;$q$,$q$is distinct from label;
    update public.workspace_members m set display_name=label where m.user_id=member;$q$);

-- 2. The manager no longer has the higher role, or the two are now in different departments. Like in `line_reports`, a person without a
-- department is no border. A head of another department stays when the two were already apart, because an Owner chose that on purpose.
create function private.end_broken_reporting_lines() returns trigger
language plpgsql security definer set search_path='' as $$
declare wid uuid:=(to_jsonb(old)->>'workspace_id')::uuid; was text:=to_jsonb(old)->>'department_code'; actor uuid:=auth.uid(); made_guard boolean;
begin
  -- The end of the line belongs to the change itself, so whoever may make that change needs no other right for it.
  if actor is not null then
    insert into private.member_lifecycle_transactions(transaction_id,actor_id) values(txid_current(),actor) on conflict do nothing returning true into made_guard;
  end if;
  update private.workspace_staff_settings s set reports_to=null
  from public.workspace_members person,public.workspace_members boss
  where old.user_id in (s.user_id,s.reports_to) and (wid is null or s.workspace_id=wid)
    and person.workspace_id=s.workspace_id and person.user_id=s.user_id
    and boss.workspace_id=s.workspace_id and boss.user_id=s.reports_to
    and (not private.eligible_staff_supervisor(s.workspace_id,boss.user_id,
        case when private.is_platform_admin_actor(person.user_id) then 'super_admin' else person.role end)
      or (boss.role in ('head','manager','lead') and person.department_code<>boss.department_code
        and (boss.role<>'head'
          or (was<>case old.user_id when person.user_id then boss.department_code else person.department_code end) is not true)));
  if made_guard then delete from private.member_lifecycle_transactions where transaction_id=txid_current(); end if;
  return null;
end $$;
revoke all on function private.end_broken_reporting_lines() from public,anon,authenticated,service_role;
create trigger end_broken_reporting_lines after update of role,department_code on public.workspace_members
  for each row when ((old.role,old.department_code) is distinct from (new.role,new.department_code))
  execute function private.end_broken_reporting_lines();
-- A revoked Super Admin still counts as one while the role changes, so the end of that right is looked at too.
create trigger end_broken_reporting_lines after delete on private.platform_administrators
  for each row execute function private.end_broken_reporting_lines();
-- "insert ... on conflict" comes here first, also when the manager stays the same.
select pg_temp.patch('private.check_reporting_department()',$q$    if tg_op='UPDATE' and new.reports_to is not distinct from old.reports_to then return new; end if;$q$,
  $q$    if tg_op='UPDATE' and new.reports_to is not distinct from old.reports_to then return new; end if;
    if tg_op='INSERT' and exists(select from private.workspace_staff_settings s where s.workspace_id=new.workspace_id
      and s.user_id=new.user_id and s.reports_to=new.reports_to) then return new; end if;$q$);
-- An invitation stays valid when its manager moved, changed role or left. The person then joins without a manager.
select pg_temp.patch('private.workspace_invite_is_eligible(private.workspace_invites)',$q$
    and private.eligible_staff_supervisor(invite.workspace_id,invite.reports_to,
      case when invite.grants_platform_admin then 'super_admin' else invite.member_role end)$q$,'');
select pg_temp.patch('private.claim_staff_invitation_deliveries()',$q$
        and private.eligible_staff_supervisor(i.workspace_id,i.reports_to,
          case when i.grants_platform_admin then 'super_admin' else i.member_role end)) is true as permitted$q$,') is true as permitted');
select pg_temp.patch('public.redeem_workspace_invite(text)','  if enrolled is not null and invitation.reports_to is not null then',$q$  if enrolled is not null and invitation.reports_to is not null
    and private.eligible_staff_supervisor(invitation.workspace_id,invitation.reports_to,case when invitation.grants_platform_admin then 'super_admin' else invitation.member_role end)
    and private.reporting_department_allowed(invitation.workspace_id,invitation.reports_to,invitation.department_code,invitation.invited_by) then$q$);
-- Who hears that a task is ready for review: the manager, or the Owners and Admins when there is none or the manager may not review it.
create function private.review_task_people(wid uuid,person uuid) returns setof uuid
language sql stable set search_path='' as $$
  with reviewers as materialized (
    select m.user_id,m.user_id is not distinct from s.reports_to as manager from public.workspace_members a
      left join private.workspace_staff_settings s on s.workspace_id=wid and s.user_id=person
      join public.workspace_members m on m.workspace_id=wid and m.user_id<>person and (m.user_id=s.reports_to or m.role in ('owner','admin'))
    where a.workspace_id=wid and a.user_id=person and a.role<>'owner' and private.account_is_approved(m.user_id)
      and private.workspace_feature_write_for(wid,m.user_id,'tasks') and not private.member_action_blocked(wid,m.user_id,'tasks.update')
      -- An AI app may have moved the task, and `is_platform_admin_actor` is false for every request of one.
      and (exists(select from private.platform_administrators p where p.user_id=m.user_id)
        or (m.role in ('owner','admin','md') and private.lower_task_role(m.role,a.role)) or person in (select private.line_reports(wid,m.user_id)))
  )
  select user_id from reviewers where manager or not exists(select from reviewers where manager)
$$;
revoke all on function private.review_task_people(uuid,uuid) from public,anon,authenticated,service_role;
select pg_temp.patch('private.capture_notification_recipients()',$q$        when new.area='task' and new.detail_code='review' then exists(
          select from private.workspace_staff_settings s join public.workspace_members a
            on a.workspace_id=s.workspace_id and a.user_id=s.user_id
          where s.workspace_id=new.workspace_id and s.user_id=new.subject_id and s.reports_to=m.user_id
            and ((m.role in ('owner','admin','md') and private.lower_task_role(m.role,a.role)) or a.user_id in (select private.line_reports(new.workspace_id,m.user_id))))$q$,
  $q$        when new.area='task' and new.detail_code='review' then m.user_id in (select private.review_task_people(new.workspace_id,new.subject_id))$q$);

-- 3. `ungrouped_workspace_feature` opens the three sections by this code, and no other department can.
select pg_temp.patch('private.delete_workspace_department(uuid,text,text)',$q$  if confirmation is distinct from label then raise check_violation; end if;$q$,
  $q$  if confirmation is distinct from label then raise check_violation; end if;
  if department_code='DG' then raise sqlstate 'PT409' using message='This department opens sections for its people'; end if;$q$);

-- 4. A resent email keeps one hour, the life of the sign-in link in it. The website before this one sends no third value and keeps one hour.
select pg_temp.patch('private.rotate_staff_setup_invitation(uuid,uuid)','target uuid)','target uuid, send_email boolean DEFAULT true)');
select pg_temp.patch('private.rotate_staff_setup_invitation(uuid,uuid,boolean)',$q$now_at+interval '1 hour'$q$,
  $q$now_at+case when send_email then interval '1 hour' else interval '48 hours' end$q$);
drop function public.rotate_staff_setup_invitation(uuid,uuid),private.rotate_staff_setup_invitation(uuid,uuid);
create function public.rotate_staff_setup_invitation(wid uuid,target uuid,send_email boolean default true) returns text
language sql set search_path='' as $$ select private.rotate_staff_setup_invitation(wid,target,send_email) $$;
revoke all on function private.rotate_staff_setup_invitation(uuid,uuid,boolean),public.rotate_staff_setup_invitation(uuid,uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function private.rotate_staff_setup_invitation(uuid,uuid,boolean),public.rotate_staff_setup_invitation(uuid,uuid,boolean) to authenticated;

-- 5. Whatever team the lead is in. Sales and Telesales already had this rule.
create or replace function private.crm_visible(viewer jsonb,actor uuid,owner_id uuid,team text) returns boolean language sql immutable
  return coalesce(case viewer->>'scope'
    when 'workspace' then true
    when 'team' then viewer->'teams' ? team or actor=owner_id
    when 'assigned' then actor=owner_id
    else false end,false);
-- `crm_reach` lists only workspaces where the person sees leads, so the last line needs no scope.
alter policy crm_visible_records on public.crm_lead_records using (
  workspace_id in (select r.workspace_id from private.crm_reach() r where r.scope='workspace')
  or (workspace_id,team_id) in (select r.workspace_id,r.team_id from private.crm_reach() r where r.scope='team')
  or (owner_id=(select auth.uid()) and workspace_id in (select r.workspace_id from private.crm_reach() r)));
-- `crm_release_member` does nothing while the role still shows leads.
select pg_temp.patch('private.crm_update(uuid,uuid,jsonb)',$q$      update private.crm_roles set name=role_name,scope=role_scope,permissions=perms
        where workspace_id=wid and id=target;
$q$,$q$      update private.crm_roles set name=role_name,scope=role_scope,permissions=perms
        where workspace_id=wid and id=target;
      perform private.crm_release_member(wid,g.user_id) from public.crm_workspace_access g where g.workspace_id=wid and g.custom_role_id=target;
$q$);

-- 6. The saved setting stays, so the named managers count again as soon as the first one can decide.
create function private.crm_deciders(wid uuid,cfg jsonb,team text) returns jsonb
language sql stable set search_path='' as $$
  -- Only a member gets notices. Owning the lead is not enough, because the approver decides for the team.
  select case when cfg->>'primary'='' or exists(select from public.workspace_members m cross join lateral private.crm_for_member(wid,m.user_id) v
      where m.workspace_id=wid and m.user_id=nullif(cfg->>'primary','')::uuid and v->'permissions' ?& array['approve','assign']
        and v->>'scope' in ('team','workspace') and private.crm_visible(v,m.user_id,null,team))
    then cfg else cfg||'{"primary":"","backup":""}' end
$$;
revoke all on function private.crm_deciders(uuid,jsonb,text) from public,anon,authenticated,service_role;
select pg_temp.patch('private.crm_inbox_eligible(uuid,uuid,uuid,text)',$q$          and (private.crm_routing_config(wid)->>'primary' in ('',recipient::text) or (private.crm_routing_config(wid)->>'backup'=recipient::text
            and exists(select from private.crm_assignment_reviews q where q.workspace_id=wid and q.lead_id=lead and q.due<=clock_timestamp())))
$q$,$q$          and (select d->>'primary' in ('',recipient::text) or (d->>'backup'=recipient::text
            and exists(select from private.crm_assignment_reviews q where q.workspace_id=wid and q.lead_id=lead and q.due<=clock_timestamp()))
            from private.crm_deciders(wid,private.crm_routing_config(wid),l.team) d)
$q$);
select pg_temp.patch('private.crm_live_alerts(uuid,uuid)',$q$    select case when v.cfg->>'backup'=recipient::text then 'backup' else 'approval' end,q.id,
      case when v.cfg->>'backup'=recipient::text then q.due else q.created end
    from viewer v join private.crm_assignment_reviews q on q.workspace_id=wid
      join public.crm_leads l on l.workspace_id=wid and l.id=q.lead_id
    where v.v->'permissions' ?& array['approve','assign'] and v.v->>'scope' in ('team','workspace')
      and private.crm_visible(v.v,recipient,l.owner_id,l.team)
      and (v.cfg->>'primary' in ('',recipient::text) or v.cfg->>'backup'=recipient::text)
$q$,$q$    select case when d.cfg->>'backup'=recipient::text then 'backup' else 'approval' end,q.id,
      case when d.cfg->>'backup'=recipient::text then q.due else q.created end
    from viewer v join private.crm_assignment_reviews q on q.workspace_id=wid
      join public.crm_leads l on l.workspace_id=wid and l.id=q.lead_id
      cross join lateral (select private.crm_deciders(wid,v.cfg,l.team) cfg offset 0) d
    where v.v->'permissions' ?& array['approve','assign'] and v.v->>'scope' in ('team','workspace')
      and private.crm_visible(v.v,recipient,l.owner_id,l.team)
      and (d.cfg->>'primary' in ('',recipient::text) or d.cfg->>'backup'=recipient::text)
$q$);
select pg_temp.patch(fn,'private.crm_can_resolve(v,cfg,l.owner_id,l.team)','private.crm_can_resolve(v,private.crm_deciders(wid,cfg,l.team),l.owner_id,l.team)')
  from unnest(array['private.crm_routing_action(uuid,jsonb)','private.crm_routing_data(uuid)']::regprocedure[]) fn;
-- The review comes last, because it sends the notices, and they go to whoever sees the lead in the team it waits in.
select pg_temp.patch('private.crm_open_review(uuid,uuid,text,uuid,text,uuid,boolean)',$q$  insert into private.crm_assignment_reviews(workspace_id,lead_id,reason,previous_owner,destination,proposed,choose_pipeline,created,due)
    values(wid,lead,reason,previous_owner,destination,proposed,choose_pipeline,stamp,
      private.crm_review_due(stamp,private.crm_routing_config(wid)));
  if previous_owner is null then
$q$,$q$  if previous_owner is null then
$q$);
select pg_temp.patch('private.crm_open_review(uuid,uuid,text,uuid,text,uuid,boolean)',$q$    update public.crm_leads set pending=true where workspace_id=wid and id=lead;
  end if;
$q$,$q$    update public.crm_leads set pending=true where workspace_id=wid and id=lead;
  end if;
  insert into private.crm_assignment_reviews(workspace_id,lead_id,reason,previous_owner,destination,proposed,choose_pipeline,created,due)
    values(wid,lead,reason,previous_owner,destination,proposed,choose_pipeline,stamp,
      private.crm_review_due(stamp,private.crm_routing_config(wid)));
$q$);

-- When the details of a contact send a waiting lead to another team, the lead moves too, and first, because the new decision token sends the
-- notices again. A renamed rule or team moves nothing.
select pg_temp.patch('private.crm_refresh_reviews(uuid,uuid)','declare pending record; hit jsonb;','declare pending record; hit jsonb; place text;');
select pg_temp.patch('private.crm_refresh_reviews(uuid,uuid)',$q$      update private.crm_assignment_reviews set id=gen_random_uuid(),destination=coalesce(hit#>>'{0,team}',private.client_lead_team(wid,pending.lead_id),
          nullif(private.crm_routing_config(wid)->>'fallback',''),destination),
$q$,$q$      select coalesce(hit#>>'{0,team}',private.client_lead_team(wid,pending.lead_id),nullif(private.crm_routing_config(wid)->>'fallback',''),q.destination)
        into place from private.crm_assignment_reviews q where q.workspace_id=wid and q.lead_id=pending.lead_id;
      update public.crm_lead_records l set team_id=private.team_id(wid,place) where person is not null and l.workspace_id=wid and l.id=pending.lead_id and l.owner_id is null and l.deleted_at is null;
      update private.crm_assignment_reviews set id=gen_random_uuid(),destination=place,
$q$);

-- 7. Who may run the scheduled collections of a workspace.
create function private.collection_keepers(wid uuid) returns setof uuid
language sql stable set search_path='' as $$
  select m.user_id from public.workspace_members m
  where m.workspace_id=wid and m.role in ('owner','admin') and private.can_run_source_collection(wid,m.user_id)
$$;
-- A schedule belongs to the workspace. When the person who saved it may no longer collect, the longest-serving Owner who may takes it over,
-- else the longest-serving Admin. `leaving` still is a member while the removal runs.
create function private.hand_over_collections(wid uuid,leaving uuid) returns void
language plpgsql set search_path='' as $$
declare orphans uuid[]; keeper uuid;
begin
  select array_agg(s.id) into orphans from public.sources s where s.workspace_id=wid and s.scheduled_by is not null
    and (s.scheduled_by=leaving or s.scheduled_by not in (select private.collection_keepers(wid)));
  if orphans is null then return; end if;
  select m.user_id into keeper from public.workspace_members m where m.workspace_id=wid and m.user_id is distinct from leaving
    and m.user_id in (select private.collection_keepers(wid)) order by m.role<>'owner',m.joined_at,m.user_id limit 1;
  if keeper is null then return; end if;
  -- A run that still waits in the old name would never start and would block its source. It is dropped, and the source is due again.
  update public.sources s set scheduled_by=keeper,next_collection_at=case when exists(select from public.sync_runs r
    where r.source_id=s.id and r.scheduled and r.state='queued') then now() else s.next_collection_at end where s.id=any(orphans);
  update public.sync_runs set state='failed',finished_at=now() where source_id=any(orphans) and scheduled and state='queued';
end $$;
revoke all on function private.collection_keepers(uuid),private.hand_over_collections(uuid,uuid) from public,anon,authenticated,service_role;
select pg_temp.patch('public.hosted_collection_workspaces()',$q$      and exists(select 1 from public.workspace_members m where m.workspace_id=s.workspace_id
        and m.user_id=s.scheduled_by and m.role in ('owner','admin'))
      and private.workspace_feature_write_for(s.workspace_id,s.scheduled_by,'listening')$q$,
  $q$      and exists(select from private.collection_keepers(s.workspace_id))$q$);
-- The scheduler asks every minute, so this covers every way to lose the right.
select pg_temp.patch('public.enqueue_due_collections(uuid)','  perform pg_advisory_xact_lock(hashtextextended(wid::text,17));',
  $q$  perform pg_advisory_xact_lock(hashtextextended(wid::text,17));
  perform private.hand_over_collections(wid,null);$q$);
select pg_temp.patch('private.remove_workspace_staff(uuid,uuid)','  update public.sources set scheduled_by=null,next_collection_at=null where workspace_id=wid and scheduled_by=member;',
  $q$  perform private.hand_over_collections(wid,member);
  -- Only what nobody else may run is switched off.
  update public.sources set scheduled_by=null,next_collection_at=null where workspace_id=wid and scheduled_by=member;$q$);
select pg_temp.patch('public.delete_own_account(uuid,text)','  update public.sources set scheduled_by=null,next_collection_at=null where scheduled_by=member;',
  $q$  perform private.hand_over_collections(s.workspace_id,member) from (select distinct workspace_id from public.sources where scheduled_by=member) s;
  update public.sources set scheduled_by=null,next_collection_at=null where scheduled_by=member;$q$);
-- A social account still stops with its person, whose sign-in it may be, and now says so. 'access' stays for a sign-in that the provider refused.
-- Refresh, which any Owner or Admin may press, goes on with everything but a refused sign-in, in the name of whoever pressed it.
alter table private.social_accounts drop constraint social_accounts_status_check,
  add constraint social_accounts_status_check check (status in ('ready','current','partial','access','sponsor','rate','unavailable','refreshing','paused','disconnected'));
select pg_temp.patch('public.claim_social_jobs()',$q$then 'refreshing' else 'access' end$q$,$q$then 'refreshing' else 'sponsor' end$q$);
select pg_temp.patch('public.finish_social_job(uuid,uuid,text,jsonb,jsonb)',$q$saved.sponsor) then outcome:='access'; end if;$q$,$q$saved.sponsor) then outcome:='sponsor'; end if;$q$);
select pg_temp.patch('public.finish_social_job(uuid,uuid,text,jsonb,jsonb)',$q$elsif outcome in ('access','rate','unavailable') then$q$,$q$elsif outcome in ('access','sponsor','rate','unavailable') then$q$);
select pg_temp.patch('public.finish_social_job(uuid,uuid,text,jsonb,jsonb)',$q$when outcome<>'access' then captured$q$,$q$when outcome not in ('access','sponsor') then captured$q$);
drop trigger notice_social on private.social_accounts;
create trigger notice_social after update of status on private.social_accounts
  for each row when (new.status in ('access','sponsor') and not new.demo) execute function private.capture_waiting_notice();

-- 8. Supabase remembers the consent of a person for an app without an end date. The website ends the consent of every app that is missing
-- here, so that Supabase shows the consent page again. The conditions are those of `jupiter_mcp_access_token_hook`.
create function private.connected_agents() returns setof text
language sql stable security definer set search_path='' as $$
  select distinct g.oauth_client_id from private.agent_workspace_grants g
    join public.workspace_members m on m.workspace_id=g.workspace_id and m.user_id=g.user_id
  where g.user_id=(select auth.uid()) and g.expires_at>now() and private.oauth_client() is null
$$;
create function public.connected_agents() returns setof text
language sql stable set search_path='' as $$ select private.connected_agents() $$;
revoke all on function private.connected_agents(),public.connected_agents() from public,anon,authenticated,service_role;
grant execute on function private.connected_agents(),public.connected_agents() to authenticated;

notify pgrst,'reload schema';
