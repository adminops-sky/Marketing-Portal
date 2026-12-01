create function public.task_review_analytics(wid uuid,only_mine boolean)
returns table(active bigint,in_review bigint,finished bigint,rated bigint,rating_points bigint,ratings bigint[])
language sql stable security invoker set search_path='' as $$
  select count(*) filter(where t.status in ('backlog','todo','doing','changes')),
    count(*) filter(where t.status='review'), count(*) filter(where t.status in ('approved','done')),
    count(t.review_rating),coalesce(sum(t.review_rating),0),array[
      count(*) filter(where t.review_rating=1),count(*) filter(where t.review_rating=2),
      count(*) filter(where t.review_rating=3),count(*) filter(where t.review_rating=4),
      count(*) filter(where t.review_rating=5)
    ]
  from public.tasks t
  where t.workspace_id=wid and t.status<>'cancelled' and (not only_mine or t.assignee=(select auth.uid()))
$$;

revoke all on function public.task_review_analytics(uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function public.task_review_analytics(uuid,boolean) to authenticated;
notify pgrst,'reload schema';
