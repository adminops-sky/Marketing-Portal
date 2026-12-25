set local lock_timeout='3s';
-- Personal tasks and the dated series already come from their period reports.
-- Use the same RLS as the original overview and scan each visible source once.
create function public.personal_dashboard_totals(wid uuid,show_listening boolean,show_projects boolean)
returns jsonb language sql stable security invoker set search_path='' as $$
  select jsonb_build_object(
    'projects',case when show_projects then (select count(*) from public.projects where workspace_id=wid) end,
    'sources',case when show_listening then (select count(*) from public.sources where workspace_id=wid) end
  ) || case when show_listening then (
    select jsonb_build_object('signals',count(*),
      'negative',count(*) filter(where sentiment in ('negative','sarcasm')),
      'review_queue',count(*) filter(where review_status='pending'))
    from public.signals where workspace_id=wid
  ) else '{}'::jsonb end
  from public.workspaces where id=wid and (select auth.uid()) is not null
$$;
revoke all on function public.personal_dashboard_totals(uuid,boolean,boolean) from public,anon,authenticated,service_role;
grant execute on function public.personal_dashboard_totals(uuid,boolean,boolean) to authenticated;
notify pgrst,'reload schema';
