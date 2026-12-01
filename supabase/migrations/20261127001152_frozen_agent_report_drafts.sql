-- Existing consents cover project names and overview counts only.
alter table private.agent_workspace_grants add column report_access text not null default 'none'
  check (report_access in ('none','read','draft'));

create or replace function public.grant_agent_workspace(wid uuid,client_identifier text,resource text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if private.workspace_role(wid) is null then raise insufficient_privilege; end if;
  if resource !~ '^https?://[^/?#]+/api/mcp$' then raise check_violation; end if;
  if not private.consume_budget(auth.uid(),wid,'credential') then raise sqlstate 'PT429' using message='Connector authorization limit reached'; end if;
  insert into private.agent_workspace_grants(user_id,workspace_id,oauth_client_id,resource_uri,expires_at) values(auth.uid(),wid,client_identifier,resource,now()+interval '90 days')
    on conflict(user_id,workspace_id,oauth_client_id,resource_uri) do update set expires_at=excluded.expires_at, report_access='none';
end $$;

create function public.grant_agent_report_access(wid uuid, client_identifier text, resource text, access_level text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if access_level is null or access_level not in ('none','read','draft') then raise check_violation; end if;
  if access_level <> 'none' and not private.can_open_listening(wid) then raise insufficient_privilege; end if;
  perform public.grant_agent_workspace(wid,client_identifier,resource);
  update private.agent_workspace_grants g set report_access=access_level
    where g.user_id=auth.uid() and g.workspace_id=wid and g.oauth_client_id=client_identifier and g.resource_uri=resource;
end $$;

create function private.report_agent_grants(resource text)
returns table(wid uuid, access_level text) language sql stable set search_path='' as $$
  select g.workspace_id, case when private.is_listening_member(g.workspace_id,g.user_id) then g.report_access else 'none' end
  from private.agent_workspace_grants g join public.workspace_members m
    on m.workspace_id=g.workspace_id and m.user_id=g.user_id
  where g.user_id=(select auth.uid()) and g.oauth_client_id=private.oauth_client()
    and g.resource_uri=resource and g.expires_at>now()
$$;

create function public.report_agent_capabilities(resource text)
returns text language sql stable security definer set search_path='' as $$
  select case when bool_or(access_level='draft') then 'draft' when bool_or(access_level='read') then 'read'
    when count(*)>0 then 'workspace' else 'none' end from private.report_agent_grants(resource)
$$;

create table public.report_drafts (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.reports(id) on delete cascade,
  requested_by uuid not null references auth.users(id),
  oauth_client_id text not null,
  request_id uuid not null,
  narrative text not null check (length(trim(narrative)) between 1 and 4000),
  metric_refs text[] not null check (cardinality(metric_refs) between 1 and 3 and
    metric_refs <@ array['signals','negative','reviewed']::text[] and array_position(metric_refs,null) is null),
  state text not null default 'pending' check (state in ('pending','approved','rejected')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users(id),
  check ((state='pending' and reviewed_at is null and reviewed_by is null) or
    (state<>'pending' and reviewed_at is not null and reviewed_by is not null)),
  unique(requested_by,oauth_client_id,request_id)
);
create unique index report_current_draft on public.report_drafts(report_id) where state in ('pending','approved');
create index report_drafts_history on public.report_drafts(report_id,created_at desc);
alter table public.report_drafts enable row level security;
revoke all on public.report_drafts from public,anon,authenticated;
grant select on public.report_drafts to authenticated;
create policy report_draft_read on public.report_drafts for select to authenticated using (
  exists(select 1 from public.reports r where r.id=report_id and (state='approved' or
    (private.can_open_listening(r.workspace_id) and private.workspace_role(r.workspace_id) in ('owner','admin','manager'))))
);

create function private.require_agent_report(resource text, workspace uuid, write_access boolean)
returns void language plpgsql set search_path='' as $$
begin
  if not exists(select 1 from private.report_agent_grants(resource) g where g.wid=workspace and
    (g.access_level='draft' or (not write_access and g.access_level='read'))) then raise insufficient_privilege; end if;
  if not private.consume_budget(auth.uid(),'00000000-0000-0000-0000-000000000000','mcp') then
    raise sqlstate 'PT429' using message='Connector request limit reached'; end if;
end $$;

create function public.list_agent_reports(resource text, wid uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  perform private.require_agent_report(resource,wid,false);
  return (select coalesce(jsonb_agg(to_jsonb(rows) order by created_at desc,snapshot_id),'[]'::jsonb) from (
    select r.id as snapshot_id,r.title,r.created_at,r.period_start,r.period_end from public.reports r
    where r.workspace_id=wid order by r.created_at desc,r.id limit 30
  ) rows);
end $$;

create function public.get_agent_report(resource text, wid uuid, snapshot_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
  perform private.require_agent_report(resource,wid,false);
  select jsonb_build_object('contract_version',1,'snapshot_id',r.id,'title',r.title,
    'period_start',r.period_start,'period_end',r.period_end,'frozen_at',r.created_at,'snapshot',r.snapshot)
    into strict result from public.reports r where r.id=snapshot_id and r.workspace_id=wid;
  return result;
end $$;

create function public.save_agent_report(resource text,wid uuid,snapshot_id uuid,request_key uuid,body text,metrics text[])
returns jsonb language plpgsql security definer set search_path='' as $$
declare draft public.report_drafts;
begin
  perform private.require_agent_report(resource,wid,true);
  -- Serialize submissions against the immutable snapshot, including retries.
  perform 1 from public.reports where id=snapshot_id and workspace_id=wid for update;
  if not found then raise no_data_found; end if;
  select * into draft from public.report_drafts where requested_by=auth.uid()
    and oauth_client_id=private.oauth_client() and request_id=request_key;
  if found then
    if (draft.report_id,draft.narrative,draft.metric_refs) is distinct from (snapshot_id,trim(body),metrics)
      then raise check_violation using message='Request already used for different content'; end if;
  else
    insert into public.report_drafts(report_id,requested_by,oauth_client_id,request_id,narrative,metric_refs)
    values(snapshot_id,auth.uid(),private.oauth_client(),request_key,trim(body),metrics) returning * into draft;
  end if;
  return jsonb_build_object('snapshot_id',draft.report_id,'draft_id',draft.id,'state',draft.state);
end $$;

create function public.review_report_draft(wid uuid,snapshot_id uuid,draft_id uuid,decision text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if not private.can_open_listening(wid) or private.workspace_role(wid) not in ('owner','admin','manager')
    then raise insufficient_privilege; end if;
  if decision is null or decision not in ('approved','rejected') then raise check_violation; end if;
  update public.report_drafts d set state=decision,reviewed_at=now(),reviewed_by=auth.uid()
    from public.reports r where r.workspace_id=wid and r.id=snapshot_id and r.id=d.report_id and d.id=draft_id and d.state='pending';
  if not found then raise no_data_found; end if;
end $$;

revoke all on function private.report_agent_grants(text),private.require_agent_report(text,uuid,boolean) from public,anon,authenticated;
revoke all on function public.grant_agent_report_access(uuid,text,text,text),public.report_agent_capabilities(text),
  public.list_agent_reports(text,uuid),public.get_agent_report(text,uuid,uuid),public.save_agent_report(text,uuid,uuid,uuid,text,text[]),
  public.review_report_draft(uuid,uuid,uuid,text) from public,anon;
grant execute on function public.grant_agent_report_access(uuid,text,text,text),public.report_agent_capabilities(text),
  public.list_agent_reports(text,uuid),public.get_agent_report(text,uuid,uuid),public.save_agent_report(text,uuid,uuid,uuid,text,text[]),
  public.review_report_draft(uuid,uuid,uuid,text) to authenticated;

alter table public.reports add column agent_client_id text, add column agent_request_id uuid,
  add constraint report_agent_request unique(created_by,agent_client_id,agent_request_id),
  add check ((agent_client_id is null)=(agent_request_id is null));

create function private.freeze_report(wid uuid,label text,first_day date,last_day date,client text,request_key uuid)
returns uuid language plpgsql set search_path='' as $$
declare saved public.reports;
begin
  if first_day is null or last_day is null or last_day-first_day not between 0 and 92 or
    label is null or length(trim(label)) not between 1 and 100 then raise check_violation; end if;
  with source_counts as (
    select s.id,s.name,s.provider,count(*) as signals,count(*) filter(where i.sentiment='negative') as negative,
      count(*) filter(where i.review_status<>'pending') as reviewed
    from public.signals i join public.sources s on s.id=i.source_id and s.workspace_id=i.workspace_id
    where i.workspace_id=wid and i.observed_at>=first_day::timestamp at time zone 'UTC'
      and i.observed_at<(last_day+1)::timestamp at time zone 'UTC'
    group by s.id
  )
  insert into public.reports(workspace_id,created_by,title,period_start,period_end,agent_client_id,agent_request_id,snapshot)
    select wid,auth.uid(),trim(label),first_day,last_day,client,request_key,
      jsonb_build_object('version',2,'basis','observed UTC','sources',coalesce(jsonb_agg(to_jsonb(sc) order by sc.name,sc.id),'[]'),
        'signals',coalesce(sum(signals),0),'negative',coalesce(sum(negative),0),'reviewed',coalesce(sum(reviewed),0))
      from source_counts sc
    on conflict on constraint report_agent_request do nothing returning * into saved;
  if not found then
    select * into strict saved from public.reports r where r.created_by=auth.uid() and r.agent_client_id=client and r.agent_request_id=request_key;
    if (saved.workspace_id,saved.title,saved.period_start,saved.period_end) is distinct from (wid,trim(label),first_day,last_day)
      then raise check_violation using message='Request already used for different snapshot'; end if;
  end if;
  return saved.id;
end $$;

create or replace function private.create_report(wid uuid,label text,first_day date,last_day date)
returns uuid language plpgsql security definer set search_path='' as $$
begin
  if coalesce(private.workspace_role(wid),'viewer') not in ('owner','admin','manager','analyst') then raise insufficient_privilege; end if;
  return private.freeze_report(wid,label,first_day,last_day,null,null);
end $$;

create function public.freeze_agent_report(resource text,wid uuid,request_key uuid,label text,first_day date,last_day date)
returns jsonb language plpgsql security definer set search_path='' as $$
declare sid uuid;
begin
  perform private.require_agent_report(resource,wid,true);
  if request_key is null then raise check_violation; end if;
  sid:=private.freeze_report(wid,label,first_day,last_day,private.oauth_client(),request_key);
  return jsonb_build_object('snapshot_id',sid,'contract_version',1);
end $$;

revoke all on function private.freeze_report(uuid,text,date,date,text,uuid) from public,anon,authenticated;
revoke all on function public.freeze_agent_report(text,uuid,uuid,text,date,date) from public,anon;
grant execute on function public.freeze_agent_report(text,uuid,uuid,text,date,date) to authenticated;
