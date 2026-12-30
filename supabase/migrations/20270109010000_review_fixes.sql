-- Three findings of the review of 20270108010000_small_findings.sql.
-- 1. Somebody whose invitation ended unused still waits for approval, so the Super Admins are told after all.
-- 2. Whoever takes back a review request leaves no "returned" on the lead, and its owner gets no notice about a decision that nobody made.
-- 3. An invitation that somebody else takes over does not keep a manager whom that person may not choose.
set local lock_timeout='4s';

create or replace function pg_temp.patch(fn regprocedure,before_text text,after_text text) returns void language plpgsql as $$
declare body text:=pg_get_functiondef(fn);
begin
  if (length(body)-length(replace(body,before_text,'')))/length(before_text)<>1 then raise exception '% changed near: %',fn,left(before_text,80); end if;
  execute replace(body,before_text,after_text);
end $$;

-- 1. The daily job. The notice is the memory, so somebody who still waits is announced again when it is deleted after 30 days.
select pg_temp.patch('private.inbox_reminders()',$q$  insert into private.portal_notification_events(workspace_id,area,action,subject_id,resource_id,detail_code,event_day)
    select m.workspace_id,'signal'$q$,
  $q$  -- An open invitation kept the request quiet (`capture_portal_notification`). Without a confirmed email there is nothing to approve yet.
  insert into private.portal_notification_events(area,action,subject_id)
    select 'account','requested',u.id from private.account_approvals a join auth.users u on u.id=a.user_id
    where a.approved_at is null and u.email_confirmed_at is not null and u.deleted_at is null
      and not exists(select from private.workspace_invites i where i.email=lower(u.email) and i.consumed_at is null and i.cancelled_at is null
        and i.expires_at>statement_timestamp() and private.invitation_issuer_valid(i))
      and not exists(select from private.portal_notification_events e where e.area='account' and e.action='requested' and e.subject_id=u.id);

  insert into private.portal_notification_events(workspace_id,area,action,subject_id,resource_id,detail_code,event_day)
    select m.workspace_id,'signal'$q$);

-- 2.
select pg_temp.patch('private.crm_review_lead(private.crm_change,jsonb)',
  $q$    w.lead.review:='returned'; w.event:=jsonb_build_object('reason',cmd->>'reason');$q$,
  $q$    if w.actor=(w.lead).submitted_by then w.lead.review:=null; w.kind:='review withdrawn';
    else w.lead.review:='returned'; end if;
    w.event:=jsonb_build_object('reason',cmd->>'reason');$q$);

-- 3. A statement of its own: `check_reporting_department` would refuse an Admin who renews a valid invitation if the next one named this column.
select pg_temp.patch('private.rotate_staff_setup_invitation(uuid,uuid,boolean)',$q$  update private.workspace_invites set digest=$q$,
  $q$  if private.invitation_issuer_valid(invite) is not true
    and not private.reporting_department_allowed(wid,invite.reports_to,invite.department_code,auth.uid()) then
    update private.workspace_invites set reports_to=null where invitation_id=target;
  end if;
  update private.workspace_invites set digest=$q$);
