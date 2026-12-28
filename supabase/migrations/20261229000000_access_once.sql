-- Access rules are answered once for each question to the database, not again for every row. Nobody sees more or less.
set local lock_timeout='4s';

-- The workspaces where this person may open a section or, without a section, where the person has a role.
create function private.my_workspaces(section text default null) returns setof uuid
language sql stable security definer set search_path='' as $$
  select w.id from (select m.workspace_id id from public.workspace_members m where m.user_id=(select auth.uid())
    union select id from public.workspaces where (select private.is_platform_admin())) w
  where case when section is null then private.workspace_role(w.id) is not null else private.can_use_workspace_feature(w.id,section) end
$$;

-- Whose time this person may read or review, as a list. The two questions about one person now use the same list.
create function private.shared_time_authors(wid uuid) returns setof uuid
language sql stable security definer set search_path='' as $$
  select author from private.workspace_reporting_members(wid) author
  where private.current_account_is_approved() and private.can_use_workspace_feature(wid,'time')
    and (private.is_platform_admin() or exists(
      select 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=(select auth.uid())
        and m.role in ('owner','admin','md','head','manager','lead')))
$$;
create function private.reviewed_time_authors(wid uuid) returns setof uuid
language sql stable security definer set search_path='' as $$
  select a.user_id from public.workspace_members a
  left join public.workspace_members r on r.workspace_id=a.workspace_id and r.user_id=(select auth.uid())
  where a.workspace_id=wid and a.user_id<>(select auth.uid()) and private.can_use_workspace_feature(wid,'time')
    and ((select private.is_platform_admin()) or (r.role in ('owner','md') and a.role='head')
      or (r.role='head' and r.department_code=a.department_code and a.role in ('member','analyst','lead','manager')))
$$;
create or replace function private.can_view_shared_time(wid uuid,author uuid) returns boolean
language sql stable security definer set search_path='' as $$ select author in (select private.shared_time_authors(wid)) $$;
create or replace function private.can_review_time(wid uuid,author uuid) returns boolean
language sql stable security definer set search_path='' as $$ select author in (select private.reviewed_time_authors(wid)) $$;
create function private.visible_time_authors() returns table(workspace_id uuid,user_id uuid)
language sql stable security definer set search_path='' as $$
  select w,a from private.my_workspaces('time') w
  cross join lateral (select private.shared_time_authors(w) union select private.reviewed_time_authors(w)) x(a)
$$;

create or replace function private.time_report_members(wid uuid,scope_code text)
returns table(user_id uuid,department_code text,role text,display_name text,can_review boolean)
language sql stable security definer set search_path='' as $$
  with shared as materialized (select private.shared_time_authors(wid) id),
    reviewed as materialized (select private.reviewed_time_authors(wid) id)
  select m.user_id,m.department_code,m.role,nullif(m.display_name,''),m.user_id in (select id from reviewed)
  from public.workspace_members m
  where m.workspace_id=wid and private.current_account_is_approved() and private.account_is_approved(m.user_id)
    and private.can_use_workspace_feature(wid,'time')
    and ((scope_code='mine' and m.user_id=(select auth.uid()))
      or (scope_code='review' and m.user_id in (select id from reviewed))
      or (scope_code='direct' and m.user_id in (select id from shared)
        and exists(select 1 from private.workspace_staff_settings s where s.workspace_id=wid
          and s.user_id=m.user_id and s.reports_to=(select auth.uid())))
      or (scope_code='visible' and (m.user_id=(select auth.uid()) or m.user_id in (select id from shared))))
$$;

-- Whose tasks a head, manager or lead may read for the reports. The question about one person uses the same list.
create function private.report_assignees(only_workspace uuid default null) returns table(workspace_id uuid,user_id uuid)
language sql stable security definer set search_path='' as $$
  select m.workspace_id,a from public.workspace_members m
  cross join lateral private.workspace_profile_members(m.workspace_id,null) a
  where m.user_id=(select auth.uid()) and m.role in ('head','manager','lead')
    and (only_workspace is null or m.workspace_id=only_workspace) and private.can_use_workspace_feature(m.workspace_id,'tasks')
$$;
create or replace function private.can_read_report_assignment(wid uuid,assignee uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select wid is not null and assignee in (select user_id from private.report_assignees(wid))
$$;
-- The same rule as before. Membership comes first, because it answers for nearly everybody.
create or replace function private.can_see_task(wid uuid,assignee_id uuid,creator_id uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(
    select 1 from public.workspace_members actor
    left join public.workspace_members candidate on candidate.workspace_id=actor.workspace_id and candidate.user_id=assignee_id
    where actor.workspace_id=wid and actor.user_id=(select auth.uid()) and (
      actor.role in ('owner','admin','md','viewer')
      or actor.user_id in (assignee_id,creator_id)
      or (actor.role in ('head','manager','lead') and
        (assignee_id is null or (actor.department_code is not null and actor.department_code=candidate.department_code
          and private.lower_task_role(actor.role,candidate.role))))
    )
  ) or private.is_platform_admin()
$$;

create function private.my_rosters() returns table(workspace_id uuid,user_id uuid)
language sql stable security definer set search_path='' as $$
  select w,a from private.my_workspaces('team') w cross join lateral private.team_roster_members(w) a
$$;

revoke all on function private.my_workspaces(text),private.shared_time_authors(uuid),private.reviewed_time_authors(uuid),private.visible_time_authors(),
  private.report_assignees(uuid),private.my_rosters() from public,anon,authenticated,service_role;
-- The access rules below run as the person who asks.
grant execute on function private.my_workspaces(text),private.visible_time_authors(),private.report_assignees(uuid),private.my_rosters() to authenticated;

alter policy workspace_read on public.signals using (dismissed_at is null and workspace_id in (select private.my_workspaces('listening')));
alter policy workspace_read on public.sources using (workspace_id in (select private.my_workspaces('listening')));
alter policy workspace_read on public.sync_runs using (workspace_id in (select private.my_workspaces('listening')));
alter policy workspace_read on public.reports using (workspace_id in (select private.my_workspaces('reports')));
alter policy portfolio_read on public.meta_portfolios using (workspace_id in (select private.my_workspaces('portfolio')));
alter policy portfolio_metrics_read on public.meta_daily_metrics using (workspace_id in (select private.my_workspaces('portfolio')));

alter policy feature_projects on public.projects using (workspace_id in (select private.my_workspaces('projects')));
alter policy workspace_read on public.projects using (workspace_id in (select private.my_workspaces()));
alter policy feature_campaigns on public.campaigns using (workspace_id in (select private.my_workspaces('campaigns')));
alter policy workspace_read on public.campaigns using (workspace_id in (select private.my_workspaces()));
alter policy feature_assets on public.workspace_assets using (workspace_id in (select private.my_workspaces('assets')));
alter policy read_ready_asset on public.workspace_assets using (lead_id is null and state='ready' and workspace_id in (select private.my_workspaces()));

alter policy feature_time on public.time_entries using (workspace_id in (select private.my_workspaces('time')));
alter policy read_visible_time on public.time_entries using (
  (user_id=(select auth.uid()) and workspace_id in (select private.my_workspaces()))
  or (state='stopped' and (workspace_id,user_id) in (select v.workspace_id,v.user_id from private.visible_time_authors() v)));
alter policy feature_accounts on public.time_accounts using (workspace_id in (select private.my_workspaces('accounts')));
alter policy time_account_read on public.time_accounts using (
  workspace_id in (select w from private.my_workspaces('accounts') w where private.can_manage_time_accounts(w))
  or exists(select 1 from public.time_account_assignments a where a.workspace_id=time_accounts.workspace_id
    and a.account_id=time_accounts.id and a.user_id=(select auth.uid()))
  or exists(select 1 from public.time_entries e where e.workspace_id=time_accounts.workspace_id and e.account_id=time_accounts.id));
alter policy feature_account_assignments on public.time_account_assignments using (workspace_id in (select private.my_workspaces('accounts')));
alter policy time_account_assignment_read on public.time_account_assignments using (
  workspace_id in (select w from private.my_workspaces('accounts') w where private.can_manage_time_accounts(w))
  or (user_id=(select auth.uid()) and workspace_id in (select private.my_workspaces())));

alter policy feature_team on public.workspace_members using (user_id=(select auth.uid())
  or (workspace_id,user_id) in (select r.workspace_id,r.user_id from private.my_rosters() r));
alter policy workspace_read on public.workspace_members using (workspace_id in (select private.my_workspaces()));

-- One read rule for tasks instead of two.
drop policy read_report_assignments on public.tasks;
alter policy feature_tasks on public.tasks using (workspace_id in (select private.my_workspaces('tasks')));
alter policy workspace_read on public.tasks using (
  ((select private.oauth_client()) is null and private.can_see_task(workspace_id,assignee,created_by))
  or (workspace_id,assignee) in (select r.workspace_id,r.user_id from private.report_assignees() r));
