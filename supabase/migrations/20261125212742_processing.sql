create function public.overview(wid uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
  select jsonb_build_object(
    'signals',(select count(*) from public.signals where workspace_id=wid),
    'negative',(select count(*) from public.signals where workspace_id=wid and sentiment='negative'),
    'review_queue',(select count(*) from public.signals where workspace_id=wid and review_status='pending'),
    'open_tasks',(select count(*) from public.tasks where workspace_id=wid and status not in ('done','cancelled')),
    'projects',(select count(*) from public.projects where workspace_id=wid),
    'sources',(select count(*) from public.sources where workspace_id=wid),
    'last_sync',(select max(last_success_at) from public.sources where workspace_id=wid),
    'series',(select jsonb_agg(jsonb_build_object('day',d.day,'total',coalesce(s.total,0)) order by d.day)
      from (select (timezone('UTC', now())::date-i) as day from generate_series(0,6) as i) d
      left join (select timezone('UTC', observed_at)::date as day,count(*) as total from public.signals
        where workspace_id=wid and observed_at >= ((timezone('UTC', now())::date-6)::timestamp at time zone 'UTC') group by 1) s using (day))
  );
$$;
revoke execute on function public.overview(uuid) from public, anon;
grant execute on function public.overview(uuid) to authenticated;

create function public.claim_collection(wid uuid)
returns table(run_id uuid,platform text,reference text)
language plpgsql security definer set search_path='' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(wid::text,17));
  update public.sync_runs set state='failed',finished_at=now()
    where workspace_id=wid and state='running' and started_at<now()-interval '3 minutes';
  update public.sync_runs j set state='failed',finished_at=now()
    where j.workspace_id=wid and j.state='queued' and not exists (
      select 1 from public.sources s join public.workspace_members m
        on m.workspace_id=s.workspace_id and m.user_id=j.requested_by and m.role in ('owner','admin')
      where s.id=j.source_id and s.eligibility='approved' and s.provider='scrapecreators');
  if (select count(*) from public.sync_runs where workspace_id=wid
      and started_at >= (timezone('UTC',now())::date::timestamp at time zone 'UTC')) >= 20
    or exists(select 1 from public.sync_runs where workspace_id=wid and state='running') then return; end if;
  return query
    with next_job as (
      select j.id,s.platform,s.reference from public.sync_runs j join public.sources s on s.id=j.source_id
      where j.workspace_id=wid and j.state='queued' and s.eligibility='approved' and s.provider='scrapecreators'
      order by j.created_at,j.id limit 1 for update of j skip locked
    )
    update public.sync_runs j set state='running',started_at=now()
    from next_job n where j.id=n.id returning j.id,n.platform,n.reference;
end $$;

create function public.finish_collection(rid uuid, result text, charged integer, evidence jsonb)
returns integer language plpgsql security definer set search_path='' as $$
declare run public.sync_runs; saved integer := 0;
begin
  select * into run from public.sync_runs where id=rid and state='running' for update;
  if not found then raise no_data_found; end if;
  if result not in ('complete','partial','restricted','unavailable','credits_exhausted','failed') then raise check_violation; end if;
  if not exists (select 1 from public.sources where id=run.source_id and eligibility='approved') then result := 'failed'; end if;
  if not exists (select 1 from public.workspace_members
    where workspace_id=run.workspace_id and user_id=run.requested_by and role in ('owner','admin')) then result := 'failed'; end if;
  if result in ('complete','partial') then
    if jsonb_array_length(evidence)>100 then raise check_violation; end if;
    insert into public.signals(workspace_id,project_id,source_id,external_id,content,search_text,url,published_at,reactions,comment_count)
    select run.workspace_id,run.project_id,run.source_id,row.external_id,row.content,row.search_text,row.url,row.published_at,row.reactions,row.comment_count
      from jsonb_to_recordset(evidence) as row(external_id text,content text,search_text text,url text,
        published_at timestamptz,reactions bigint,comment_count bigint)
    on conflict (source_id,external_id) do nothing;
    get diagnostics saved=row_count;
    update public.sources set last_success_at=now() where id=run.source_id;
  end if;
  update public.sync_runs set state=result,credits=charged,rows_saved=saved,finished_at=now() where id=rid;
  return saved;
end $$;

revoke execute on function public.claim_collection(uuid),public.finish_collection(uuid,text,integer,jsonb) from public, anon, authenticated;
grant execute on function public.claim_collection(uuid),public.finish_collection(uuid,text,integer,jsonb) to service_role;
