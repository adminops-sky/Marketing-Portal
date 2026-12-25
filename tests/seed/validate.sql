\set ON_ERROR_STOP on
begin read only;
set local timezone='Africa/Cairo';
do $$
declare
  profile text; expected int[];
begin
  select m.profile into strict profile from demo.manifest m where m.seeded_at is not null
    and m.root=current_setting('data_directory') and current_setting('listen_addresses')='' and inet_server_addr() is null;
  expected:=case profile when 'minimal' then array[8,8,8,40,64,8,8,4] when 'realistic' then array[24,48,40,344,1600,24,40,60]
    when 'stress' then array[120,420,200,1720,8000,120,200,300] end;
  if array[(select count(*) from public.time_accounts),(select count(*) from public.projects),
    (select count(*) from public.campaigns),(select count(*) from public.tasks),(select count(*) from public.time_entries),
    (select count(*) from private.workspace_invites),(select count(*) from demo.reviews),(select count(*) from public.workspace_assets)]
    is distinct from expected::bigint[] then raise exception 'Unexpected profile totals'; end if;
  -- The opt-in operator is local to this cluster and outside the deterministic fixtures.
  if (select count(*) from auth.users where id<>demo.ident('local-admin',0))<>50
    or (select count(distinct email) from auth.users)<>(select count(*) from auth.users)
    or (select count(*) from public.workspaces)<>4 or (select count(*) from public.workspace_members)<>49
    or (select count(*) from private.workspace_member_permission_groups)<>8
    or (select count(*) from private.weekly_hour_targets)<>16
    or (select count(*) from private.workspace_staff_settings where reports_to is not null)<>24
    then raise exception 'Team or account mismatch'; end if;
  if exists(select from public.signals) or exists(select from public.reports) or exists(select from public.sources)
    or exists(select from public.sync_runs) or exists(select from private.collection_checkpoints)
    or exists(select from public.tasks where signal_id is not null)
    then raise exception 'Listening data found'; end if;
  if exists(select from private.social_accounts where not demo or secret_id is not null or due_at is not null)
    or exists(select from public.google_report_mappings where sync_enabled or resource_id not like 'demo-%')
    or (select count(*) from private.social_accounts)<>12 or (select count(*) from public.google_report_mappings)<>12
    or exists(select from private.portal_notification_channels where email_enabled or push_enabled)
    or exists(select from private.staff_invitation_deliveries where status not in ('failed','cancelled'))
    then raise exception 'Fixture delivery or integration invariant failed'; end if;
  if exists(select from public.time_account_groups g where g.code not in ('sky','ext','int') and g.code !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')
    then raise exception 'Invalid account group'; end if;
  if exists(select from public.time_accounts a where not exists(
    select from public.tasks t join public.time_account_assignments m
      on m.workspace_id=t.workspace_id and m.account_id=t.client_account_id and m.user_id=t.assignee
    where t.workspace_id=a.workspace_id and t.client_account_id=a.id and t.project_id is null and t.campaign_id is null))
    then raise exception 'Missing direct client work'; end if;
  if exists(select from public.tasks t join public.campaigns c on c.id=t.campaign_id
    join public.projects p on p.id=t.project_id where c.project_id<>p.id or c.workspace_id<>p.workspace_id
      or t.workspace_id<>c.workspace_id or t.created_at<p.created_at or t.reviewed_at<t.created_at
      or not exists(select from public.workspace_members m where m.user_id=t.assignee and m.workspace_id=t.workspace_id and m.joined_at<=t.created_at))
    then raise exception 'Invalid task scope or chronology'; end if;
  if exists(select from public.time_entries e join public.tasks t on t.id=e.task_id join public.time_accounts a on a.id=e.account_id
    join demo.project_clients c on c.project_id=t.project_id where e.workspace_id<>t.workspace_id or e.workspace_id<>a.workspace_id
      or e.account_id<>c.client_id or e.user_id<>t.assignee or e.started_at<t.created_at or e.ended_at<=e.started_at or e.ended_at>now()
      or e.reviewed_at<e.ended_at or extract(epoch from e.ended_at-e.started_at)<>e.elapsed_seconds)
    or exists(select from (select started_at,lag(ended_at) over(partition by user_id order by started_at) prev from public.time_entries) history
      where prev>started_at) then raise exception 'Invalid entry scope, duration or overlap'; end if;
  if exists(select from demo.reviews r where r.approved_seconds is distinct from
    (select sum(e.elapsed_seconds) from public.time_entries e join public.tasks t on t.id=e.task_id
      where t.campaign_id=r.campaign_id and t.workspace_id=r.workspace_id and e.review_status='approved' and e.reviewed_at<=r.approved_at))
    then raise exception 'Report does not reconcile'; end if;
  -- Use the real time submission event and the assignee's membership audit.
  -- Operational summaries are private fixtures and have no public report ID.
  if exists(
    select from public.time_entries l
    where l.review_status='approved' and not exists(
      select from public.tasks t
      join demo.reviews report on report.campaign_id=t.campaign_id and report.workspace_id=t.workspace_id
      join private.portal_notification_events e on e.workspace_id=t.workspace_id and e.subject_id=t.assignee
        and e.area='time' and e.action='submitted' and e.resource_id=l.id
      join private.portal_notification_recipients r on r.event_id=e.id and r.user_id=l.reviewed_by
      join private.user_events a on a.workspace_id=t.workspace_id and a.subject_id=t.assignee and a.event_code='staff_added'
      where t.id=l.task_id and t.workspace_id=l.workspace_id and l.reviewed_at<=report.approved_at
    )
  ) then raise exception 'Missing reviewer recipient, operational summary or membership audit'; end if;
  if exists(select from private.portal_notification_recipients r join private.portal_notification_events e on r.event_id=e.id
    where e.workspace_id is not null and not exists(select from public.workspace_members m where m.workspace_id=e.workspace_id and m.user_id=r.user_id)
      and not exists(select from private.platform_administrators a where a.user_id=r.user_id)
      and r.user_id is distinct from e.subject_id) then raise exception 'Unrelated recipient'; end if;
  if profile<>'minimal' and ((select count(*) from private.portal_notification_recipients)<500
    or (select count(*) from private.user_events)<1000) then raise exception 'Insufficient event history'; end if;
end $$;
select profile,(select count(*) from private.portal_notification_recipients) recipients,
  (select count(*) from private.user_events) audit_events,(select sum(approved_seconds) from demo.reviews) approved_seconds,
  (select md5(string_agg(id::text,',' order by id)) from (
    select id from auth.users where id<>demo.ident('local-admin',0) union all select id from public.workspaces union all select id from public.tasks
    union all select id from public.projects union all select id from public.campaigns union all select id from public.time_entries
    union all select invitation_id from private.workspace_invites union all select id from demo.reviews
    union all select id from public.workspace_assets union all select id from public.time_accounts) ids) fixture_fingerprint
from demo.manifest;
rollback;
