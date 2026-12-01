-- Feature overrides are private, workspace-scoped preferences. Membership and
-- role checks remain the authority for row ownership and privileged operations.
create table private.workspace_feature_overrides (
  workspace_id uuid not null,
  user_id uuid not null,
  settings jsonb not null check (jsonb_typeof(settings) = 'object'),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null,
  primary key (workspace_id,user_id),
  foreign key (workspace_id,user_id) references public.workspace_members(workspace_id,user_id) on delete cascade
);
alter table private.workspace_feature_overrides enable row level security;
revoke all on private.workspace_feature_overrides from public,anon,authenticated,service_role;

create function private.workspace_feature_names()
returns text[] language sql immutable set search_path='' as $$
  select array['portfolio','listening','reports','projects','tasks','campaigns','time','accounts',
    'assets','integrations','team','staff']::text[]
$$;

create function private.workspace_feature_for(wid uuid, actor uuid, feature_name text)
returns boolean language sql stable security definer set search_path='' as $$
  select coalesce((
    select case
      when m.role='owner' then true
      when feature_name='staff' and m.role<>'admin' then false
      else coalesce((o.settings->>feature_name)::boolean, case
        when feature_name='listening' then m.role='admin'
          or (m.department_code='DG' and m.role in ('head','manager','lead','analyst'))
        when feature_name in ('portfolio','reports') then m.role in ('admin','md')
          or (m.department_code='DG' and m.role in ('head','manager','lead','analyst'))
        else true
      end)
    end
    from public.workspace_members m
    left join private.workspace_feature_overrides o
      on o.workspace_id=m.workspace_id and o.user_id=m.user_id
    where m.workspace_id=wid and m.user_id=actor and feature_name=any(private.workspace_feature_names())
  ),false)
$$;

create function private.can_use_workspace_feature(wid uuid, feature_name text)
returns boolean language sql stable security definer set search_path='' as $$
  select private.oauth_client() is null and private.workspace_feature_for(wid,(select auth.uid()),feature_name)
$$;

create function private.workspace_feature_access(wid uuid)
returns table(feature text, allowed boolean)
language sql stable security definer set search_path='' as $$
  select f.feature,private.workspace_feature_for(wid,(select auth.uid()),f.feature)
  from unnest(private.workspace_feature_names()) f(feature)
  where private.workspace_role(wid) is not null
$$;

create function private.can_edit_workspace_features(wid uuid, target uuid)
returns boolean language sql stable set search_path='' as $$
  select target is distinct from (select auth.uid())
    and private.can_use_workspace_feature(wid,'staff')
    and exists (
      select 1 from public.workspace_members actor join public.workspace_members member
        on actor.workspace_id=member.workspace_id
      where actor.workspace_id=wid and actor.user_id=(select auth.uid()) and member.user_id=target
        and member.role<>'owner'
        and (actor.role='owner' or (actor.role='admin' and member.role not in ('admin','md')))
    )
$$;

create function private.staff_feature_access(wid uuid, member uuid)
returns table(feature text,allowed boolean,override boolean)
language sql stable security definer set search_path='' as $$
  select f.feature,private.workspace_feature_for(wid,member,f.feature),(o.settings->>f.feature)::boolean
  from unnest(private.workspace_feature_names()) f(feature)
  left join private.workspace_feature_overrides o on o.workspace_id=wid and o.user_id=member
  where private.can_edit_workspace_features(wid,member)
$$;

create function private.set_staff_feature_access(wid uuid,member uuid,overrides jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid:=(select auth.uid()); stopped_at timestamptz;
begin
  if not private.can_edit_workspace_features(wid,member) then raise insufficient_privilege; end if;
  if jsonb_typeof(overrides) is distinct from 'object' then raise check_violation using message='Invalid feature settings'; end if;
  if exists (
    select 1 from jsonb_each(overrides) e where not (e.key=any(private.workspace_feature_names()))
      or jsonb_typeof(e.value)<>'boolean'
  ) then raise check_violation using message='Invalid feature setting'; end if;

  -- Time operations lock the person before locking related rows. Preserve
  -- that order while serializing staff edits with the existing workspace lock.
  perform pg_advisory_xact_lock(hashtextextended(wid::text,38));
  if overrides->'time'='false'::jsonb then
    perform pg_advisory_xact_lock(hashtextextended(member::text,5));
  end if;
  perform 1 from public.workspace_members m where m.workspace_id=wid and m.user_id in (actor,member)
    order by m.user_id for update;
  if not private.can_edit_workspace_features(wid,member) then raise insufficient_privilege; end if;
  if not private.consume_budget(actor,wid,'mutation') then raise sqlstate 'PT429'; end if;

  -- Closing an existing timer avoids blocking this person from starting a
  -- timer in an unrelated workspace after Time is revoked here.
  if overrides->'time'='false'::jsonb then
    stopped_at:=clock_timestamp();
    update public.time_entries e set
      elapsed_seconds=e.elapsed_seconds + coalesce(greatest(0,floor(extract(epoch from stopped_at-e.resumed_at)))::integer,0),
      resumed_at=null,ended_at=greatest(stopped_at,e.started_at),state='stopped'
    where e.workspace_id=wid and e.user_id=member and e.state in ('running','paused');
  end if;

  if overrides='{}'::jsonb then
    delete from private.workspace_feature_overrides o where o.workspace_id=wid and o.user_id=member;
  else
    insert into private.workspace_feature_overrides (workspace_id,user_id,settings,updated_by)
    values(wid,member,overrides,actor)
    on conflict (workspace_id,user_id) do update set
      settings=excluded.settings,updated_by=excluded.updated_by,updated_at=now();
  end if;
end $$;

create function public.workspace_feature_access(wid uuid)
returns table(feature text,allowed boolean)
language sql stable security invoker set search_path='' as $$
  select * from private.workspace_feature_access(wid)
$$;

create function public.staff_feature_access(wid uuid,member uuid)
returns table(feature text,allowed boolean,override boolean)
language sql stable security invoker set search_path='' as $$
  select * from private.staff_feature_access(wid,member)
$$;

create function public.set_staff_feature_access(wid uuid,member uuid,overrides jsonb)
returns void language sql security invoker set search_path='' as $$
  select private.set_staff_feature_access(wid,member,overrides)
$$;

revoke all on function private.workspace_feature_names(),private.can_edit_workspace_features(uuid,uuid),
  private.workspace_feature_for(uuid,uuid,text) from public,anon,authenticated,service_role;
revoke all on function private.can_use_workspace_feature(uuid,text),private.workspace_feature_access(uuid),
  private.staff_feature_access(uuid,uuid),private.set_staff_feature_access(uuid,uuid,jsonb),
  public.workspace_feature_access(uuid),public.staff_feature_access(uuid,uuid),
  public.set_staff_feature_access(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function private.can_use_workspace_feature(uuid,text),private.workspace_feature_access(uuid),
  private.staff_feature_access(uuid,uuid),private.set_staff_feature_access(uuid,uuid,jsonb),
  public.workspace_feature_access(uuid),public.staff_feature_access(uuid,uuid),
  public.set_staff_feature_access(uuid,uuid,jsonb) to authenticated;

-- Listening and portfolio overrides grant reads. Legacy mutation predicates
-- still require the role and department that originally authorized the action.
create or replace function private.can_open_listening(wid uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select private.can_use_workspace_feature(wid,'listening') and private.is_listening_member(wid,(select auth.uid()))
$$;
create or replace function private.can_read_listening_reports(wid uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select private.can_use_workspace_feature(wid,'reports')
$$;

alter policy workspace_read on public.sources using ((select private.can_use_workspace_feature(workspace_id,'listening')));
alter policy workspace_read on public.signals using ((select private.can_use_workspace_feature(workspace_id,'listening')));
alter policy workspace_read on public.sync_runs using ((select private.can_use_workspace_feature(workspace_id,'listening')));
alter policy portfolio_read on public.meta_portfolios using ((select private.can_use_workspace_feature(workspace_id,'portfolio')));
alter policy portfolio_metrics_read on public.meta_daily_metrics using ((select private.can_use_workspace_feature(workspace_id,'portfolio')));

create policy feature_projects on public.projects as restrictive for all to authenticated
  using ((select private.can_use_workspace_feature(workspace_id,'projects')));
create policy feature_tasks on public.tasks as restrictive for all to authenticated
  using ((select private.can_use_workspace_feature(workspace_id,'tasks')));
create policy feature_campaigns on public.campaigns as restrictive for all to authenticated
  using ((select private.can_use_workspace_feature(workspace_id,'campaigns')));
create policy feature_time on public.time_entries as restrictive for all to authenticated
  using ((select private.can_use_workspace_feature(workspace_id,'time')));
create policy feature_accounts on public.time_accounts as restrictive for all to authenticated
  using ((select private.can_use_workspace_feature(workspace_id,'accounts')));
create policy feature_account_assignments on public.time_account_assignments as restrictive for all to authenticated
  using ((select private.can_use_workspace_feature(workspace_id,'accounts')));
create policy feature_assets on public.workspace_assets as restrictive for all to authenticated
  using ((select private.can_use_workspace_feature(workspace_id,'assets')));
create policy feature_team on public.workspace_members as restrictive for select to authenticated
  using (user_id=(select auth.uid()) or (select private.can_use_workspace_feature(workspace_id,'team')));
create policy feature_departments on public.workspace_departments as restrictive for insert to authenticated
  with check ((select private.can_use_workspace_feature(workspace_id,'staff')));

-- Time/account and staff role checks also protect their service-facing RPCs.
create or replace function private.personnel_role(wid uuid)
returns text language sql stable security definer set search_path='' as $$
  select private.workspace_role(wid) where private.can_use_workspace_feature(wid,'staff')
$$;
create or replace function private.can_manage_time_accounts(wid uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select private.can_use_workspace_feature(wid,'accounts') and exists (
    select 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=(select auth.uid())
      and m.role in ('owner','admin','md')
  )
$$;
create or replace function private.can_review_time(wid uuid,author uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select private.can_use_workspace_feature(wid,'time') and author<>(select auth.uid()) and exists (
    select 1 from public.workspace_members r join public.workspace_members a on a.workspace_id=r.workspace_id
    where r.workspace_id=wid and r.user_id=(select auth.uid()) and a.user_id=author
      and ((r.role in ('owner','md') and a.role='head')
        or (r.role='head' and r.department_code=a.department_code and a.role in ('member','analyst','lead','manager')))
  )
$$;

-- Related selectors can still label assigned tasks, without exposing the Team
-- directory's contact or job title fields to a member denied that feature.
create or replace function public.workspace_people(wid uuid)
returns table(member_id uuid,email text,member_role text,department_code text,display_name text,job_title text)
language sql stable security definer set search_path='' as $$
  with features as (
    select private.can_use_workspace_feature(wid,'team') as team,
      private.can_use_workspace_feature(wid,'tasks') as tasks
  )
  select m.user_id,case when f.team or m.user_id=(select auth.uid()) then u.email::text end,m.role,m.department_code,
    coalesce(nullif(m.display_name,''),left(u.raw_user_meta_data->>'display_name',80),''),
    case when f.team or m.user_id=(select auth.uid()) then
      coalesce(nullif(m.job_title,''),left(u.raw_user_meta_data->>'job_title',100),'') else '' end
  from public.workspace_members m join auth.users u on u.id=m.user_id cross join features f
  where m.workspace_id=wid and (f.team or f.tasks)
  order by u.email,m.user_id limit 200
$$;

create or replace function public.workspace_directory(wid uuid)
returns table(member_id uuid,email text,member_role text)
language sql stable security definer set search_path='' as $$
  select m.user_id,u.email::text,m.role from public.workspace_members m join auth.users u on u.id=m.user_id
  where m.workspace_id=wid and private.can_use_workspace_feature(wid,'team')
  order by u.email limit 200
$$;

create or replace function public.collection_ready_for_provider(wid uuid,provider_name text)
returns boolean language sql stable security definer set search_path='' as $$
  select private.can_use_workspace_feature(wid,'listening') and private.has_collection_lease(wid,provider_name)
    and exists (select 1 from private.workspace_provider_credentials c where c.workspace_id=wid and c.provider=provider_name)
$$;
create or replace function public.collection_ready(wid uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select private.can_use_workspace_feature(wid,'listening') and private.has_collection_lease(wid,'scrapecreators')
$$;

create or replace function public.collection_credit_limits(wid uuid)
returns table(provider text,daily_credits integer)
language sql stable security definer set search_path='' as $$
  select providers.name,coalesce(l.daily_credits,0)
  from (values ('creatorcrawl'),('scrapecreators')) providers(name)
  left join private.collection_credit_limits l on l.workspace_id=wid and l.provider=providers.name
  where private.can_use_workspace_feature(wid,'integrations') and private.workspace_role(wid) in ('owner','admin')
$$;

create or replace function public.set_collection_credit_limit(wid uuid,provider_name text,credits integer)
returns void language plpgsql security definer set search_path='' as $$
begin
  if not private.can_use_workspace_feature(wid,'integrations')
    or coalesce(private.workspace_role(wid),'') not in ('owner','admin') then raise insufficient_privilege; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,17));
  insert into private.collection_credit_limits values (wid,provider_name,credits)
    on conflict (workspace_id,provider) do update set daily_credits=excluded.daily_credits;
  if credits=0 then
    update public.sync_runs r set state='failed',finished_at=now() from public.sources s
    where r.workspace_id=wid and r.state='queued' and s.id=r.source_id and s.provider=provider_name;
  end if;
end $$;

create or replace function public.collection_monthly_usage(wid uuid)
returns table(account_id uuid,account_name text,quota integer,used integer,period_start timestamptz)
language sql stable security definer set search_path='' as $$
  with period as (select date_trunc('month',now(),'UTC') as start_at),
    limits as (
      select null::uuid as account_id,w.name as account_name,w.monthly_credit_quota as quota,
        w.credits_used_current_period as used,w.quota_period_start,false as archived
      from public.workspaces w where w.id=wid
      union all
      select a.id,a.name,a.monthly_credit_quota,a.credits_used_current_period,a.quota_period_start,a.archived_at is not null
      from public.time_accounts a where a.workspace_id=wid and private.can_use_workspace_feature(wid,'accounts')
    )
  select l.account_id,l.account_name,l.quota,case when l.quota_period_start=p.start_at then l.used else 0 end,p.start_at
  from limits l cross join period p
  where private.can_use_workspace_feature(wid,'integrations')
    and private.workspace_role(wid) in ('owner','admin') and (not l.archived or l.used>0)
  order by l.account_id is not null,l.account_name,l.account_id
$$;

create or replace function public.integration_settings(wid uuid)
returns table(provider text,app_id text,updated_at timestamptz)
language sql stable security definer set search_path='' as $$
  select c.provider,c.app_id,c.updated_at from private.workspace_provider_credentials c
  where c.workspace_id=wid and private.can_use_workspace_feature(wid,'integrations')
    and private.workspace_role(wid) in ('owner','admin') order by c.provider
$$;

create or replace function public.agent_workspace_grants(wid uuid)
returns table(oauth_client_id text,resource_uri text,expires_at timestamptz)
language sql stable security definer set search_path='' as $$
  select g.oauth_client_id,g.resource_uri,g.expires_at from private.agent_workspace_grants g
    where g.workspace_id=wid and g.user_id=(select auth.uid()) and g.expires_at>now()
      and private.can_use_workspace_feature(wid,'integrations')
    order by g.expires_at desc limit 20
$$;

create or replace function private.workspace_invite_is_eligible(invite private.workspace_invites)
returns boolean language sql stable set search_path='' as $$
  select private.oauth_client() is null and invite.expires_at>now() and invite.consumed_at is null
    and exists(select 1 from auth.users u where u.id=(select auth.uid()) and lower(u.email)=invite.email and u.email_confirmed_at is not null)
    and exists(select 1 from public.workspace_members m where m.workspace_id=invite.workspace_id and m.user_id=invite.invited_by
      and (m.role='owner' or (m.role in ('admin','md') and invite.member_role not in ('admin','md')))
      and (case when m.role='md' then private.workspace_feature_for(m.workspace_id,m.user_id,'team')
        else private.workspace_feature_for(m.workspace_id,m.user_id,'staff') end))
$$;

-- Delegated tokens inherit revocations, while explicit allows never broaden the
-- authorization capabilities already granted to the connector.
create or replace function private.report_agent_grants(resource text)
returns table(wid uuid, access_level text) language sql stable set search_path='' as $$
  select g.workspace_id,case when private.is_listening_member(g.workspace_id,g.user_id)
    and private.workspace_feature_for(g.workspace_id,g.user_id,'reports')
    and private.workspace_feature_for(g.workspace_id,g.user_id,'listening') then g.report_access else 'none' end
  from private.agent_workspace_grants g join public.workspace_members m
    on m.workspace_id=g.workspace_id and m.user_id=g.user_id
  where private.matches_mcp_resource(resource) and g.user_id=(select auth.uid()) and g.oauth_client_id=private.oauth_client()
    and g.resource_uri=resource and g.expires_at>now()
    and private.workspace_feature_for(g.workspace_id,g.user_id,'integrations')
$$;

create or replace function public.read_agent_workspace(resource text,wid uuid,section text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare payload jsonb; actor uuid:=(select auth.uid());
begin
  if not private.matches_mcp_resource(resource) then raise insufficient_privilege; end if;
  if section<>'workspaces' and not private.workspace_feature_for(wid,actor,'integrations') then raise insufficient_privilege; end if;
  if section='projects' and not private.workspace_feature_for(wid,actor,'projects') then raise insufficient_privilege; end if;
  payload:=private.read_agent_workspace(resource,wid,section);
  if section='workspaces' then
    return (select coalesce(jsonb_agg(value order by ordinality),'[]'::jsonb)
      from jsonb_array_elements(payload) with ordinality r(value,ordinality)
      where private.workspace_feature_for((value->>'id')::uuid,actor,'integrations'));
  end if;
  if section='overview' then
    if not private.workspace_feature_for(wid,actor,'projects') then payload:=payload-'projects'; end if;
    if not private.workspace_feature_for(wid,actor,'tasks') then payload:=payload-'open_tasks'; end if;
    if not private.is_listening_member(wid,actor) or not private.workspace_feature_for(wid,actor,'listening') then
      payload:=payload-'collected_signals'-'unreviewed_signals';
    end if;
  end if;
  return payload;
end $$;

create or replace function public.get_meta_graph_token(wid uuid,actor_id uuid)
returns table(user_token text,revision uuid,expires_at timestamptz)
language sql stable security definer set search_path='' as $$
  select v.decrypted_secret,c.revision,c.user_token_expires_at
  from private.workspace_meta_credentials c join vault.decrypted_secrets v on v.id=c.user_secret_id
  where c.workspace_id=wid and private.workspace_feature_for(wid,actor_id,'portfolio') and exists(
    select 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=actor_id and m.role in ('owner','admin')
  )
$$;

-- Inject one guard into existing PL/pgSQL RPCs. Signatures, return types,
-- language, defaults, privileges and existing validation remain identical.
do $migration$
declare binding record; definition text; guarded text;
begin
  for binding in select * from (values
    ('public.move_task(uuid,uuid,text)', 'private.can_use_workspace_feature(wid,''tasks'')'),
    ('public.assign_workspace_task(uuid,uuid,uuid)', 'private.can_use_workspace_feature(wid,''tasks'')'),
    ('public.review_source(uuid,uuid,text,text)', 'private.can_use_workspace_feature(wid,''listening'')'),
    ('public.queue_source(uuid,uuid)', 'private.can_use_workspace_feature(wid,''listening'')'),
    ('public.set_source_time_account(uuid,uuid,uuid)',
      'private.can_use_workspace_feature(wid,''listening'') and (aid is null or private.can_use_workspace_feature(wid,''accounts''))'),
    ('public.create_report(uuid,text,date,date)', 'private.can_use_workspace_feature(wid,''reports'')'),
    ('public.review_report_draft(uuid,uuid,uuid,text)', 'private.can_use_workspace_feature(wid,''reports'')'),
    ('public.grant_agent_report_access(uuid,text,text,text)', 'private.can_use_workspace_feature(wid,''reports'') or access_level=''none'''),
    ('public.reserve_workspace_asset(uuid,text,text,integer)', 'private.can_use_workspace_feature(wid,''assets'')'),
    ('public.finish_workspace_asset(uuid,uuid,boolean)', 'private.can_use_workspace_feature(wid,''assets'')'),
    ('public.save_workspace_credential(uuid,text,text,text)', 'private.can_use_workspace_feature(wid,''integrations'')'),
    ('public.remove_workspace_credential(uuid,text)', 'private.can_use_workspace_feature(wid,''integrations'')'),
    ('public.set_collection_monthly_quota(uuid,uuid,integer)',
      'private.can_use_workspace_feature(wid,''integrations'') and (aid is null or private.can_use_workspace_feature(wid,''accounts''))'),
    ('public.grant_agent_workspace(uuid,text,text)', 'private.can_use_workspace_feature(wid,''integrations'')'),
    ('public.time_account_options(uuid)', 'private.can_use_workspace_feature(wid,''time'') or private.can_use_workspace_feature(wid,''accounts'')'),
    ('private.require_time_account(uuid,uuid,uuid)', 'private.can_use_workspace_feature(wid,''time'')'),
    ('public.timer_command(uuid,text,uuid,text)', 'private.can_use_workspace_feature(wid,''time'')'),
    ('public.add_time_note(uuid,uuid,text)', 'private.can_use_workspace_feature(wid,''time'')'),
    ('public.review_time_entry(uuid,uuid,text,integer,text)', 'private.can_use_workspace_feature(wid,''time'')'),
    ('public.approve_time_entries(uuid,uuid[],integer)', 'private.can_use_workspace_feature(wid,''time'')'),
    ('public.delete_own_time_entry(uuid,uuid)', 'private.can_use_workspace_feature(wid,''time'')'),
    ('public.correct_reviewed_time_entry(uuid,uuid,text,text,date,time without time zone,time without time zone,text)',
      'private.can_use_workspace_feature(wid,''time'')'),
    ('public.set_member_department(uuid,uuid,text)',
      'private.can_use_workspace_feature(wid,''staff'') or (private.can_use_workspace_feature(wid,''team'') and exists (select 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=(select auth.uid()) and m.role=''md''))'),
    ('public.take_meta_oauth_budget(uuid)', 'private.can_use_workspace_feature(wid,''portfolio'')'),
    ('public.take_meta_page_budget(uuid)', 'private.can_use_workspace_feature(wid,''portfolio'')'),
    ('public.set_meta_graph_token(uuid,uuid,text,timestamp with time zone)',
      'private.workspace_feature_for(wid,actor_id,''portfolio'')'),
    ('public.select_meta_page(uuid,uuid,uuid,text,text,text,text,text)',
      'private.workspace_feature_for(wid,actor_id,''portfolio'')')
  ) v(signature,predicate)
  loop
    select pg_get_functiondef(to_regprocedure(binding.signature)) into definition;
    guarded:=regexp_replace(definition,'(^[[:blank:]]*begin[[:blank:]]*$)',
      E'\\1\n  if not ('||binding.predicate||') then raise insufficient_privilege; end if;', 'in');
    if guarded is null or guarded=definition then
      raise exception 'Could not apply workspace feature guard to %',binding.signature;
    end if;
    execute guarded;
  end loop;
end $migration$;

-- Both functions use the same per-person advisory lock as feature revocation.
-- A timer request that was already waiting must recheck the feature once it
-- acquires that lock, so it cannot create a new timer after its revocation.
do $migration$
declare signature text; definition text; guarded text;
begin
  foreach signature in array array['private.timer_command(uuid,text,uuid,text)','private.require_time_account(uuid,uuid,uuid)']
  loop
    select pg_get_functiondef(to_regprocedure(signature)) into definition;
    guarded:=regexp_replace(definition,'(^[[:blank:]]*perform pg_advisory_xact_lock[^\n]*;$)',
      E'\\1\n  if not private.can_use_workspace_feature(wid,''time'') then raise insufficient_privilege; end if;', 'in');
    if guarded is null or guarded=definition then raise exception 'Could not guard timer lock for %',signature; end if;
    execute guarded;
  end loop;
end $migration$;

-- Apply the feature to the worker's existing authorization checkpoints.
-- A disabled requester cannot queue new scheduled runs or claim paid work.
-- Finishing an in-flight run still records the provider's actual cost.
do $migration$
declare binding record; definition text; guarded text;
begin
  for binding in select * from (values
    ('public.enqueue_due_collections(uuid)', 'm.role in (''owner'',''admin'')',
      'm.role in (''owner'',''admin'') and private.workspace_feature_for(m.workspace_id,m.user_id,''listening'')'),
    ('private.claim_budgeted_collection(uuid,text,boolean,boolean,uuid)', 'm.role in (''owner'',''admin'')',
      'm.role in (''owner'',''admin'') and private.workspace_feature_for(m.workspace_id,m.user_id,''listening'')'),
    ('public.finish_collection(uuid,text,integer,jsonb)', 'and role in (''owner'',''admin'') for share;',
      'and role in (''owner'',''admin'') and private.workspace_feature_for(run.workspace_id,run.requested_by,''listening'') for share;')
  ) v(signature,old_predicate,new_predicate)
  loop
    select pg_get_functiondef(to_regprocedure(binding.signature)) into definition;
    guarded:=replace(definition,binding.old_predicate,binding.new_predicate);
    if guarded is null or guarded=definition then raise exception 'Missing collection guard for %',binding.signature; end if;
    execute guarded;
  end loop;
end $migration$;
