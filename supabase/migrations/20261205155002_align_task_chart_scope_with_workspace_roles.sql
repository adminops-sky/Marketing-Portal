-- Reporting hierarchy follows the member's workspace role, even when a section overrides their access level.
create or replace function private.task_progress_statuses(wid uuid, department text, only_mine boolean)
returns table(assignee uuid,active bigint,in_review bigint,finished bigint,rated bigint,rating_points bigint,statuses jsonb)
language sql stable security definer set search_path='' as $$
  with caller as materialized (
    select (select m.role from public.workspace_members m where m.workspace_id=wid and m.user_id=auth.uid()) as role,
      private.is_platform_admin() as platform
    where auth.uid() is not null and private.oauth_client() is null
      and private.current_account_is_approved() and private.can_use_workspace_feature(wid,'tasks')
  ), roster as materialized (
    select member from private.workspace_reporting_members(wid) member
  ), counts as (
    select t.assignee,t.status,count(*) as total,count(t.review_rating) as ratings,coalesce(sum(t.review_rating),0) as points
    from public.tasks t cross join caller c
    where t.workspace_id=wid and (not only_mine or t.assignee=(select auth.uid()))
      and (department is null or t.assignee in (select private.department_task_assignees(wid,department)))
      and (case when c.role in ('owner','admin','md','head','manager','lead') or c.platform
        then t.assignee in (select member from roster)
        else private.can_see_task(wid,t.assignee,t.created_by) end)
    group by t.assignee,t.status
  )
  select assignee,coalesce(sum(total) filter(where status in ('backlog','todo','doing','changes')),0)::bigint,
    coalesce(sum(total) filter(where status='review'),0)::bigint,
    coalesce(sum(total) filter(where status in ('approved','done')),0)::bigint,
    coalesce(sum(ratings) filter(where status<>'cancelled'),0)::bigint,
    coalesce(sum(points) filter(where status<>'cancelled'),0)::bigint,jsonb_object_agg(status,total)
  from counts group by assignee
$$;
