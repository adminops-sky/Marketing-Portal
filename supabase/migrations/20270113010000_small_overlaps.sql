-- The small places where two features decided the same thing differently, found by the check of 31 December 2026.
-- 1. Leads: the time for the first call starts again with a new owner, and a lead never stays with somebody who left.
-- 2. Campaigns, ratings, replies, follow-up dates and lost reasons mean the same everywhere in the CRM.
-- 3. Invitations: a list says the same as the link, and a renewal or a chosen manager also works when the person joins.
-- 4. Whoever can open Reports can be chosen under "Shared with".
-- 5. Hours, tasks and clients count the same on every page and for an AI assistant.
set local lock_timeout='4s';

create or replace function pg_temp.patch(fn regprocedure,before_text text,after_text text) returns void language plpgsql as $$
declare body text:=pg_get_functiondef(fn);
begin
  if (length(body)-length(replace(body,before_text,'')))/length(before_text)<>1 then raise exception '% changed near: %',fn,left(before_text,80); end if;
  execute replace(body,before_text,after_text);
end $$;

-- 1. A person who gets an untouched lead by hand has the full time. Another team with the same person changes nothing.
select pg_temp.patch('private.crm_routed_command(uuid,uuid,jsonb)','old_start timestamptz;','old_start timestamptz; old_owner uuid;');
select pg_temp.patch('private.crm_routed_command(uuid,uuid,jsonb)',$q$    select assigned_at into old_start from private.crm_journeys where workspace_id=wid and lead_id=lid;$q$,
  $q$    select assigned_at,owner_id into old_start,old_owner from public.crm_lead_records where workspace_id=wid and id=lid;$q$);
select pg_temp.patch('private.crm_routed_command(uuid,uuid,jsonb)',$q$set assigned_at=case when not historical then coalesce(old_start,stamp) end$q$,
  $q$set assigned_at=case when historical then null when coalesce(attempt,connected) is null and old_owner is distinct from
        (select l.owner_id from public.crm_lead_records l where l.workspace_id=wid and l.id=lid) then stamp else coalesce(old_start,stamp) end$q$);
select pg_temp.patch('private.crm_routing_action(uuid,jsonb)',$q$set assigned_at=coalesce(assigned_at,stamp) where$q$,
  $q$set assigned_at=case when not historical and coalesce(attempt,connected) is null and l.owner_id is distinct from target
        then stamp else coalesce(assigned_at,stamp) end where$q$);
-- A request about a lead in the recycle bin forgets the owner who left too, so that somebody can decide after the lead is restored.
select pg_temp.patch('private.crm_release_member(uuid,uuid)',$q$  update public.crm_lead_records l set owner_id=null$q$,
  $q$  update private.crm_assignment_reviews set previous_owner=null where workspace_id=wid and previous_owner=person;
  update public.crm_lead_records l set owner_id=null$q$);
-- A lost lead of somebody who left waits for a new owner once it is open again.
select pg_temp.patch('private.crm_routed_command(uuid,uuid,jsonb)',$q$    if found then update public.crm_leads set pending=false where workspace_id=wid and id=lid; end if;
$q$,$q$    if found then update public.crm_leads set pending=false where workspace_id=wid and id=lid; end if;
    perform private.crm_release_member(wid,l.owner_id) from public.crm_lead_records l
      where l.workspace_id=wid and l.id=lid and l.owner_id is not null and l.closed is null;
$q$);

-- 2. The rating button follows the assignment rules, like the same answer in the form.
select pg_temp.patch('private.crm_routed_command(uuid,uuid,jsonb)',$q$  elsif op='rating' and exists(select from public.crm_lead_records where workspace_id=wid and id=lid and owner_id is null) then
    perform private.crm_refresh_reviews(wid,(select person_id from public.crm_lead_records where workspace_id=wid and id=lid));$q$,
  $q$  elsif op='rating' then
    perform private.crm_reroute(wid,lid);$q$);
-- A request about missed calls stays while the rules ask for nobody else. One that gives way to a transfer comes back with the next job.
select pg_temp.patch('private.crm_reroute(uuid,uuid)','proposed uuid;','proposed uuid; moves boolean;');
select pg_temp.patch('private.crm_reroute(uuid,uuid)',$q$      on conflict(workspace_id,lead_id) do update set matches=excluded.matches;
    delete from private.crm_assignment_reviews where workspace_id=wid and lead_id=item.id;
    if found then update public.crm_leads set pending=false where workspace_id=wid and id=item.id; end if;
    dest:=hit#>>'{0,team}'; proposed:=nullif(hit#>>'{0,owner}','')::uuid;
    if jsonb_array_length(hit)>1 or dest<>item.team or proposed<>item.owner_id then$q$,$q$      on conflict(workspace_id,lead_id) do update set matches=excluded.matches;
    dest:=hit#>>'{0,team}'; proposed:=nullif(hit#>>'{0,owner}','')::uuid;
    moves:=coalesce(jsonb_array_length(hit)>1 or dest<>item.team or proposed<>item.owner_id,false);
    update public.crm_lead_records set deadline_checked=false where moves and workspace_id=wid and id=item.id
      and exists(select from private.crm_assignment_reviews where workspace_id=wid and lead_id=item.id and reason='First attempt overdue');
    delete from private.crm_assignment_reviews where workspace_id=wid and lead_id=item.id
      and (moves or reason in ('Multiple rules matched','Routing details changed'));
    if found then update public.crm_leads set pending=false where workspace_id=wid and id=item.id; end if;
    if moves then$q$);
select pg_temp.patch('private.crm_refresh_reviews(uuid,uuid)',$q$      update private.crm_assignment_reviews set id=gen_random_uuid()$q$,$q$      update public.crm_lead_records set deadline_checked=false where workspace_id=wid and id=pending.lead_id
        and exists(select from private.crm_assignment_reviews where workspace_id=wid and lead_id=pending.lead_id and reason='First attempt overdue');
      update private.crm_assignment_reviews set id=gen_random_uuid()$q$);
-- A Meta form sends the number of its campaign. The name it has when the lead arrives is kept beside it, so a later new name moves no lead.
select pg_temp.patch('private.crm_route(uuid,uuid,jsonb)',$q$jsonb_build_object('campaign',details->>'campaign',$q$,
  $q$jsonb_build_object('campaign',details->>'campaign','campaignName',(select min(c.name) from public.campaigns c where c.workspace_id=wid and c.meta_campaign_id=details->>'campaign'),$q$);
select pg_temp.patch('private.crm_match_rules(uuid,uuid,jsonb)',$q$case when f is null then attrs->(r->>'field')$q$,
  $q$case when f is null and r->>'field'='campaign' then jsonb_build_array(attrs->'campaign',attrs->'campaignName') when f is null then attrs->(r->>'field')$q$);
select pg_temp.patch('private.crm_find(uuid,text,jsonb,integer)','f_campaign text;','f_campaign text; f_numbers text[];');
select pg_temp.patch('private.crm_find(uuid,text,jsonb,integer)',$q$f_campaign:=lower(filter->>'campaign');$q$,$q$f_campaign:=lower(filter->>'campaign');
  f_numbers:=array(select c.meta_campaign_id from public.campaigns c where c.workspace_id=wid and strpos(lower(c.name),f_campaign)>0);$q$);
select pg_temp.patch('private.crm_find(uuid,text,jsonb,integer)',$q$strpos(lower(event->>'campaign'),f_campaign)>0$q$,
  $q$strpos(lower(event->>'campaign'),f_campaign)>0 or event->>'campaign'=any(f_numbers)$q$);
select pg_temp.patch('private.crm_find(uuid,text,jsonb,integer)',$q$strpos(lower(r.attribution->>'campaign'),f_campaign)>0$q$,
  $q$(strpos(lower(r.attribution->>'campaign'),f_campaign)>0 or r.attribution->>'campaign'=any(f_numbers))$q$);
-- After an answer of the customer nobody is late with a first call. The job that moves leads already says so.
select pg_temp.patch('private.crm_lead_risk(uuid,uuid,jsonb)','l.attempt is null','coalesce(l.attempt,l.connected) is null');
select pg_temp.patch('private.crm_find(uuid,text,jsonb,integer)','j.attempt is null as needs_attempt','coalesce(j.attempt,j.connected) is null as needs_attempt');
drop trigger crm_clear_attempt on public.crm_lead_records;
create trigger crm_clear_attempt after update of attempt,connected on public.crm_lead_records for each row
  when(old.pipeline is not null and coalesce(old.attempt,old.connected) is null and coalesce(new.attempt,new.connected) is not null) execute function private.crm_clear_deadline();
select pg_temp.patch('private.portal_notification_visible(private.portal_notification_events,uuid,text,boolean,boolean)','when ''attempt_due'' then l.attempt else','when ''attempt_due'' then coalesce(l.attempt,l.connected) else');
-- An inquiry that could not be accepted keeps the number that was received, and not the one that somebody mistyped.
select pg_temp.patch('private.crm_capture_submission(private.crm_submissions,jsonb,uuid)',$q$input=case when result='failed' then item else$q$,$q$input=case when result='failed' then e.input else$q$);
-- The follow-up date of an inquiry that joins a lead is kept, and "Activate reminder" says when there is none.
select pg_temp.patch('private.crm_ingest_row(uuid,text,text,boolean,jsonb,text,uuid)',$q$if asked is null then issue:='Joined an open lead'; end if;$q$,
  $q$if asked is null then issue:='Joined an open lead'; end if;
      if callback is not null then
        if hist then insert into private.crm_deferred_tasks values(wid,lid,callback,false)
          -- Of two dates that wait, the earlier one that is still to come.
          on conflict(workspace_id,lead_id) do update set activated=false,due=case when crm_deferred_tasks.activated or crm_deferred_tasks.due<=now()
            or excluded.due between now() and crm_deferred_tasks.due then excluded.due else crm_deferred_tasks.due end;
        else insert into private.crm_tasks(workspace_id,lead_id,kind,due) values(wid,lid,'followup',callback); end if;
      end if;$q$);
select pg_temp.patch('private.crm_intake_current(uuid,jsonb)',$q$b.rows @> jsonb_build_array(jsonb_build_object('id',id_arg));
    end if;$q$,$q$b.rows @> jsonb_build_array(jsonb_build_object('id',id_arg));
    elsif not exists(select from private.crm_deferred_tasks where workspace_id=wid and lead_id=id_arg) then raise sqlstate 'PT409' using message='No reminder waits here'; end if;$q$);
-- A lost stage is a reason of the workspace and nothing that somebody typed. One reason is one row, whatever its capital letters.
select pg_temp.patch('private.crm_report(uuid,jsonb,boolean)',$q$pipes:=private.crm_rules(wid)->'pipelines';$q$,$q$pipes:=private.crm_rules(wid)->'pipelines';
  reasons:=reasons||array(select s->>'name' from jsonb_array_elements(pipes) x,jsonb_array_elements(x->'stages') s where private.crm_phase(s)='unqualified');$q$);
select pg_temp.patch('private.crm_report(uuid,jsonb,boolean)',$q$(select coalesce(case when names or reason=any(reasons) then reason else 'Other' end,'No reason given') reason,count(*) count
          from offers where state='lost' and offers.now group by 1 order by 2 desc,1 limit 10) r)$q$,
  $q$(select min(label) reason,count(*) count from (
            select coalesce((select u.known from unnest(reasons) with ordinality u(known,n) where lower(u.known)=lower(btrim(o.reason)) order by u.n limit 1),
              case when names or o.reason is null then o.reason else 'Other' end,'No reason given') label
            from offers o where o.state='lost' and o.now) x group by lower(label) order by 2 desc,1 limit 10) r)$q$);

-- The weeks of the chart start on Sunday, like the calendar.
select pg_temp.patch('private.crm_report(uuid,jsonb,boolean)',$q$when last_at-first_at<=interval '200 days' then 'week' else 'month' end unit from edges$q$,
  $q$when last_at-first_at<=interval '200 days' then 'week' else 'month' end unit,
      case when last_at-first_at>interval '45 days' and last_at-first_at<=interval '200 days' then interval '1 day' else interval '0' end lead from edges$q$);
select pg_temp.patch('private.crm_report(uuid,jsonb,boolean)','date_trunc(s.unit,s.first_at at time zone zone_name)','date_trunc(s.unit,(s.first_at at time zone zone_name)+s.lead)-s.lead');
select pg_temp.patch('private.crm_report(uuid,jsonb,boolean)','date_trunc(s.unit,e.stamp at time zone zone_name) bucket','date_trunc(s.unit,(e.stamp at time zone zone_name)+s.lead)-s.lead bucket');

-- 3. The link checks whether its sender may still invite, so the lists ask the same.
select pg_temp.patch('private.staff_invitation_lifecycle(uuid)',$q$when i.expires_at>statement_timestamp() then 'pending'$q$,
  $q$when i.expires_at>statement_timestamp() and private.invitation_issuer_valid(i) then 'pending'$q$);
select pg_temp.patch('private.platform_pending_invitations(uuid,text,text,integer,integer)',$q$when i.expires_at<=statement_timestamp() then 'expired'$q$,
  $q$when i.expires_at<=statement_timestamp() or private.invitation_issuer_valid(i) is not true then 'expired'$q$);
-- Otherwise a hidden invitation would work again once its sender may invite again.
select pg_temp.patch('private.hide_staff_invitation(uuid,uuid)',$q$  insert into private.hidden_invitations$q$,
  $q$  -- The own Staff level closes no list, so it does not stop this either.
  insert into private.member_lifecycle_transactions values(txid_current(),auth.uid()) on conflict do nothing;
  update private.workspace_invites i set expires_at=statement_timestamp() where i.invitation_id=target and (wid is null or i.workspace_id=wid)
    and i.consumed_at is null and i.cancelled_at is null and i.expires_at>statement_timestamp() and private.invitation_issuer_valid(i) is not true;
  delete from private.member_lifecycle_transactions where transaction_id=txid_current() and actor_id=auth.uid();
  insert into private.hidden_invitations$q$);
-- Nor does such an invitation keep a role or a department.
select pg_temp.patch('private.save_workspace_builtin_role(uuid,text,text,boolean)','i.expires_at>now()','i.expires_at>now() and private.invitation_issuer_valid(i)');
select pg_temp.patch('private.save_workspace_builtin_role(uuid,text,text,boolean)',$q$before archiving this role';
  end if;$q$,$q$before archiving this role';
  end if;
  if archive_role then
    update private.workspace_invites i set expires_at=statement_timestamp() where i.workspace_id=wid and i.member_role=builtin_role
      and i.consumed_at is null and i.cancelled_at is null and i.expires_at>statement_timestamp();
  end if;$q$);
select pg_temp.patch('private.delete_workspace_department(uuid,text,text)','i.expires_at>statement_timestamp()','i.expires_at>statement_timestamp() and private.invitation_issuer_valid(i)');
select pg_temp.patch('private.delete_workspace_department(uuid,text,text)','update private.workspace_invites i set department_code=null',
  $q$update private.workspace_invites i set department_code=null,expires_at=case when i.consumed_at is null then least(i.expires_at,statement_timestamp()) else i.expires_at end$q$);
-- Joining checks the manager against the sender. An Owner's choice that the sender could not make becomes an invitation of the Owner.
select pg_temp.patch('private.set_invitation_supervisor(uuid,text,uuid,timestamp with time zone)',$q$set reports_to=supervisor where$q$,
  $q$set reports_to=supervisor,invited_by=case when private.reporting_department_allowed(wid,supervisor,invite.department_code,invite.invited_by) is not true
    and private.reporting_department_allowed(wid,supervisor,invite.department_code,auth.uid()) then auth.uid() else invited_by end where$q$);
select pg_temp.patch('private.can_renew_invitation(private.workspace_invites)',$q$private.permission_group_manager(invite.workspace_id,auth.uid()))$q$,
  $q$private.permission_group_manager(invite.workspace_id,auth.uid()))
    -- Nobody can join with an archived role.
    and not exists(select from private.workspace_builtin_role_options o where o.workspace_id=invite.workspace_id and o.role_code=invite.member_role and o.archived)$q$);
-- A Super Admin changes the name of an account, so it changes everywhere, like under Staff management.
create function private.rename_account(member uuid,label text) returns void language sql set search_path='' as $$
  update auth.users u set raw_user_meta_data=coalesce(u.raw_user_meta_data,'{}'::jsonb)||jsonb_build_object('display_name',label)
    where u.id=member and u.raw_user_meta_data->>'display_name' is distinct from label;
  update public.workspace_members m set display_name=label where m.user_id=member and m.display_name is distinct from label;
$$;
revoke all on function private.rename_account(uuid,text) from public,anon,authenticated,service_role;
select pg_temp.patch('private.edit_platform_user(uuid,uuid,text,text,text,text)',$q$      where m.workspace_id=wid and m.user_id=member;
    return;$q$,$q$      where m.workspace_id=wid and m.user_id=member;
    perform private.rename_account(member,label);
    return;$q$);
select pg_temp.patch('private.edit_platform_user(uuid,uuid,text,text,text,text)',$q$    where m.workspace_id=wid and m.user_id=member;
end$q$,$q$    where m.workspace_id=wid and m.user_id=member;
  if private.is_platform_admin() then perform private.rename_account(member,label); end if;
end$q$);
-- Somebody who already works in another workspace keeps the name of the account.
select pg_temp.patch('public.redeem_workspace_invite(text)',$q$else invitation.department_code end,invitation.display_name,$q$,
  $q$else invitation.department_code end,coalesce((select nullif(left(btrim(u.raw_user_meta_data->>'display_name'),80),'') from auth.users u
            where u.id=actor and lower(btrim(u.raw_user_meta_data->>'display_name')) not in (lower(u.email),lower(split_part(u.email,'@',1)))
              and exists(select from public.workspace_members m where m.user_id=actor)),invitation.display_name),$q$);

-- 4.
select pg_temp.patch('private.assign_saved_report_reviewer(uuid,uuid,uuid)','private.report_draft_update_allowed(wid,reviewer) is not true',
  $q$(private.account_is_approved(reviewer) and private.workspace_feature_for(wid,reviewer,'reports')) is not true$q$);
select pg_temp.patch('private.saved_report_review(uuid,uuid)','private.report_draft_update_allowed(wid,m.user_id)',
  $q$private.account_is_approved(m.user_id) and private.workspace_feature_for(wid,m.user_id,'reports')$q$);
select pg_temp.patch('private.update_staff_access(uuid,uuid,text,text)','private.report_draft_update_allowed(wid,member) is not true',
  $q$private.workspace_feature_for(wid,member,'reports') is not true$q$);

select pg_temp.patch('private.notification_delivery_allowed(bigint,uuid)',$q$event.subject_id=actor and private.workspace_feature_write_for(event.workspace_id,actor,'reports')
      and private.report_draft_update_allowed(event.workspace_id,actor)
      and exists($q$,'event.subject_id=actor and exists(');
select pg_temp.patch('private.portal_notification_visible(private.portal_notification_events,uuid,text,boolean,boolean)',$q$ and private.can_review_saved_report(event.workspace_id,event.resource_id)
      and private.report_draft_update_allowed(event.workspace_id,viewer)$q$,'');

-- 5. The time log and the time of tasks show everybody whose hours this person may read, like the client filter, the client page and the Overview.
select pg_temp.patch('public.time_log_duration(uuid,text,text,text,text,integer,bigint,bigint,boolean,integer,text)',$q$
    where user_id=(select auth.uid()) or ((select private.workspace_role(wid)) in ('owner','admin')
      or (select m.role from public.workspace_members m where m.workspace_id=wid and m.user_id=(select auth.uid()))='md') or can_review
      or user_id in (select private.team_roster_members(wid))$q$,'');
select pg_temp.patch('public.task_time_duration(uuid,text,text,text,integer,bigint,bigint,boolean,integer,text)',$q$
      and (r.user_id=(select auth.uid()) or ((select private.workspace_role(wid)) in ('owner','admin')
      or (select m.role from public.workspace_members m where m.workspace_id=wid and m.user_id=(select auth.uid()))='md') or r.can_review
        or r.user_id in (select private.team_roster_members(wid)))$q$,'');
-- Whoever leads a CRM team counts the open and late tasks of its people, like the list of tasks. The work of a period stays that of the own people.
select pg_temp.patch('private.command_center_analytics_window(uuid,text,date,date)','select t.*,t.assignee is not null and (period_unit',
  'select t.*,t.assignee in (select id from roster) is true and (period_unit');
select pg_temp.patch('private.command_center_analytics_window(uuid,text,date,date)','(t.assignee is null or t.assignee in (select id from roster))',
  '(t.assignee is null or t.assignee in (select id from roster) or t.assignee in (select c.user_id from private.crm_team_people(wid) c))');
select pg_temp.patch('private.command_center_analytics_window(uuid,text,date,date)','from visible t where t.assignee is not null',
  'from visible t where t.assignee in (select id from roster)');
-- The search offers only clients that open.
select pg_temp.patch(fn::regprocedure,$q$ or exists(
          select 1 from public.time_account_assignments x where x.workspace_id=wid and x.account_id=a.id and x.user_id=(select auth.uid())
        ))$q$,')') from unnest(array['public.portal_search_page(uuid,text,text,integer,integer,text,text,uuid)',
  'public.portal_search_entities(uuid,text,text,integer,integer)']) fn;
-- A finished task stays as it was reviewed, also for an AI assistant.
select pg_temp.patch('private.agent_workspace_operation(text,uuid,text,jsonb)',$q$    assignee_id:=case when payload ? 'assignee_id'$q$,
  $q$    if item.status in ('approved','done','cancelled') and payload ?| array['title','description','priority','due_on'] then raise sqlstate 'PT409'; end if;
    assignee_id:=case when payload ? 'assignee_id'$q$);

notify pgrst,'reload schema';
