create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 100),
  created_at timestamptz not null default now()
);
create table public.organization_members (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('owner','admin','member')),
  primary key (organization_id,user_id)
);
create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  name text not null check (length(trim(name)) between 1 and 100),
  created_at timestamptz not null default now()
);
create table public.workspace_members (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('owner','admin','manager','lead','member','analyst','viewer')),
  primary key (workspace_id,user_id)
);
create index on public.workspace_members(user_id,workspace_id);

create table public.projects (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id),
  name text not null check (length(trim(name)) between 1 and 100),
  description text not null default '' check (length(description) <= 2000),
  brand text not null default '' check (length(brand) <= 100),
  created_at timestamptz not null default now(),
  unique(workspace_id,id)
);
create table public.sources (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  project_id uuid not null,
  name text not null check (length(trim(name)) between 1 and 100),
  platform text not null check (platform in ('facebook_page','facebook_group','instagram')),
  reference text not null check ((platform='facebook_group' and reference ~ '^[0-9]{3,40}$') or
    (platform<>'facebook_group' and reference ~ '^[a-zA-Z0-9._]{1,80}$')),
  provider text not null default 'scrapecreators' check (provider in ('scrapecreators','fixture')),
  eligibility text not null default 'review_required' check (eligibility in ('review_required','approved','disabled')),
  rights_note text check (length(rights_note) <= 500),
  last_success_at timestamptz,
  created_at timestamptz not null default now(),
  unique(workspace_id,project_id,id),
  unique(workspace_id,project_id,platform,reference,provider),
  foreign key(workspace_id,project_id) references public.projects(workspace_id,id),
  check (eligibility<>'approved' or length(trim(coalesce(rights_note,''))) > 0)
);
create table public.signals (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  project_id uuid not null,
  source_id uuid not null,
  external_id text not null check (length(external_id)<=200),
  content text not null check (length(content)<=10000),
  search_text text not null,
  url text check (url ~ '^https://(www[.]|m[.])?(instagram[.]com|facebook[.]com)/'),
  published_at timestamptz,
  observed_at timestamptz not null default now(),
  reactions bigint check (reactions >= 0),
  comment_count bigint check (comment_count >= 0),
  sentiment text not null default 'unclassified' check (sentiment in ('unclassified','positive','negative','neutral','inquiry','noise','unclear')),
  review_status text not null default 'pending' check (review_status in ('pending','reviewed','important','resolved','ignored','investigate')),
  unique (workspace_id,project_id,id),
  unique (source_id,external_id),
  foreign key(workspace_id,project_id,source_id) references public.sources(workspace_id,project_id,id)
);
create index on public.signals(workspace_id,observed_at desc,id);
create table public.campaigns (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  project_id uuid not null,
  name text not null check (length(trim(name)) between 1 and 100),
  objective text not null default '' check (length(objective)<=1000),
  starts_on date,
  ends_on date,
  status text not null default 'planned' check (status in ('planned','active','finished','archived')),
  unique(workspace_id,project_id,id),
  foreign key(workspace_id,project_id) references public.projects(workspace_id,id),
  check (ends_on >= starts_on)
);
create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  project_id uuid not null,
  campaign_id uuid,
  signal_id uuid,
  title text not null check (length(trim(title)) between 1 and 160),
  description text not null default '' check (length(description)<=3000),
  assignee uuid,
  created_by uuid not null references auth.users(id),
  status text not null default 'todo' check (status in ('backlog','todo','doing','review','changes','approved','done','cancelled')),
  priority text not null default 'normal' check (priority in ('low','normal','high','urgent')),
  due_on date,
  created_at timestamptz not null default now(),
  unique(workspace_id,id),
  foreign key(workspace_id,project_id) references public.projects(workspace_id,id),
  foreign key(workspace_id,project_id,campaign_id) references public.campaigns(workspace_id,project_id,id),
  foreign key(workspace_id,project_id,signal_id) references public.signals(workspace_id,project_id,id),
  foreign key(workspace_id,assignee) references public.workspace_members(workspace_id,user_id)
);
create index on public.tasks(workspace_id,status,due_on);
create index on public.tasks(workspace_id,assignee);
create table public.time_entries (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id),
  user_id uuid not null references auth.users(id),
  task_id uuid,
  note text not null default '' check (length(note)<=300),
  started_at timestamptz not null default now(),
  resumed_at timestamptz,
  ended_at timestamptz,
  elapsed_seconds integer not null default 0 check (elapsed_seconds>=0),
  state text not null check (state in ('running','paused','stopped')),
  foreign key(workspace_id,task_id) references public.tasks(workspace_id,id),
  check ((state='running')=(resumed_at is not null)),
  check ((state='stopped')=(ended_at is not null))
);
create unique index time_one_active_per_user on public.time_entries(user_id) where state in ('running','paused');
create index on public.time_entries(workspace_id,user_id,started_at desc);
create table public.sync_runs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  project_id uuid not null,
  source_id uuid not null,
  requested_by uuid not null references auth.users(id),
  state text not null default 'queued' check (state in ('queued','running','complete','partial','restricted','unavailable','credits_exhausted','failed')),
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  credits integer check (credits>=0),
  rows_saved integer not null default 0 check(rows_saved>=0),
  foreign key(workspace_id,project_id,source_id) references public.sources(workspace_id,project_id,id)
);
create unique index sync_one_pending_per_source on public.sync_runs(source_id) where state in ('queued','running');
create index on public.sync_runs(workspace_id,created_at desc);
create table public.reports (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id),
  created_by uuid not null references auth.users(id),
  title text not null check (length(trim(title)) between 1 and 100),
  period_start date not null,
  period_end date not null check (period_end>=period_start and period_end-period_start<=92),
  snapshot jsonb not null,
  created_at timestamptz not null default now()
);
create index on public.reports(workspace_id,created_at desc);

create function private.workspace_role(wid uuid)
returns text language sql stable security definer set search_path='' as $$
  select role from public.workspace_members where workspace_id=wid and user_id=(select auth.uid());
$$;
revoke all on function private.workspace_role(uuid) from public;
grant execute on function private.workspace_role(uuid) to authenticated;

create function private.in_org(oid uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.organization_members where organization_id=oid and user_id=(select auth.uid()));
$$;
revoke all on function private.in_org(uuid) from public;
grant execute on function private.in_org(uuid) to authenticated;

do $$
declare tab text;
begin
  foreach tab in array array['organizations','organization_members','workspaces','workspace_members','projects','sources','signals','campaigns','tasks','time_entries','sync_runs','reports'] loop
    execute format('alter table public.%I enable row level security',tab);
    execute format('revoke all on public.%I from public, anon, authenticated',tab);
    execute format('grant select on public.%I to authenticated',tab);
  end loop;
  foreach tab in array array['projects','sources','signals','campaigns','tasks','sync_runs','reports','workspace_members'] loop
    execute format('create policy workspace_read on public.%I for select to authenticated using (private.workspace_role(workspace_id) is not null)',tab);
  end loop;
end $$;
create policy read_org on public.organizations for select to authenticated using (private.in_org(id));
create policy read_org_members on public.organization_members for select to authenticated using (private.in_org(organization_id));
create policy read_workspace on public.workspaces for select to authenticated using (private.workspace_role(id) is not null);
create policy read_own_time on public.time_entries for select to authenticated using ((select auth.uid())=user_id and private.workspace_role(workspace_id) is not null);

grant insert (workspace_id,name,description,brand) on public.projects to authenticated;
grant insert (workspace_id,project_id,name,objective,starts_on,ends_on) on public.campaigns to authenticated;
grant insert (workspace_id,project_id,name,platform,reference) on public.sources to authenticated;
grant insert (workspace_id,project_id,campaign_id,signal_id,title,description,assignee,created_by,priority,due_on) on public.tasks to authenticated;
create policy project_create on public.projects for insert to authenticated with check (private.workspace_role(workspace_id) in ('owner','admin','manager'));
create policy campaign_create on public.campaigns for insert to authenticated with check (private.workspace_role(workspace_id) in ('owner','admin','manager'));
create policy source_create on public.sources for insert to authenticated with check (private.workspace_role(workspace_id) in ('owner','admin','manager','analyst'));
create policy task_create on public.tasks for insert to authenticated with check (private.workspace_role(workspace_id) in ('owner','admin','manager','lead') and created_by=(select auth.uid()));

create function public.create_workspace(workspace_name text)
returns uuid language plpgsql security definer set search_path='' as $$
declare oid uuid; wid uuid; actor uuid := auth.uid();
begin
  if actor is null then raise insufficient_privilege; end if;
  insert into public.organizations(name) values (trim(workspace_name)) returning id into oid;
  insert into public.organization_members values (oid,actor,'owner');
  insert into public.workspaces(organization_id,name) values (oid,trim(workspace_name)) returning id into wid;
  insert into public.workspace_members values (wid,actor,'owner');
  return wid;
end $$;

create function public.move_task(wid uuid, tid uuid, new_status text)
returns void language plpgsql security definer set search_path='' as $$
declare task public.tasks; actor uuid := auth.uid(); membership text := private.workspace_role(wid);
begin
  if membership is null then raise insufficient_privilege; end if;
  select * into task from public.tasks where workspace_id=wid and id=tid for update;
  if not found then raise no_data_found; end if;
  if membership not in ('owner','admin','manager','lead') and
    (membership <> 'member' or task.assignee is distinct from actor or new_status not in ('todo','doing','review')) then
    raise insufficient_privilege;
  end if;
  if task.status=new_status then return; end if;
  if not (
    (task.status='backlog' and new_status in ('todo','cancelled')) or
    (task.status='todo' and new_status in ('backlog','doing','cancelled')) or
    (task.status='doing' and new_status in ('todo','review','done','cancelled')) or
    (task.status='review' and new_status in ('changes','approved','cancelled')) or
    (task.status='changes' and new_status in ('doing','review','cancelled')) or
    (task.status='approved' and new_status in ('done','changes'))
  ) then raise check_violation using message='This task cannot move to the selected status'; end if;
  update public.tasks set status=new_status where id=tid and workspace_id=wid;
end $$;

create function public.timer_command(wid uuid, command text, tid uuid, entry_note text)
returns void language plpgsql security definer set search_path='' as $$
declare entry public.time_entries; actor uuid := auth.uid(); stamp timestamptz := clock_timestamp();
begin
  if coalesce(private.workspace_role(wid),'viewer')='viewer' then raise insufficient_privilege; end if;
  perform pg_advisory_xact_lock(hashtextextended(actor::text,5));
  if command='start' then
    insert into public.time_entries(workspace_id,user_id,task_id,note,started_at,resumed_at,state)
    values (wid,actor,tid,coalesce(entry_note,''),stamp,stamp,'running');
    return;
  end if;
  select * into entry from public.time_entries where workspace_id=wid and user_id=actor and state in ('running','paused') for update;
  if not found then raise no_data_found; end if;
  if command='resume' and entry.state='paused' then
    update public.time_entries set state='running',resumed_at=stamp where id=entry.id;
  elsif command='stop' or (command='pause' and entry.state='running') then
    update public.time_entries set
      elapsed_seconds=entry.elapsed_seconds + coalesce(greatest(0,floor(extract(epoch from stamp-entry.resumed_at)))::int,0),
      resumed_at=null,
      ended_at=case when command='stop' then stamp end,
      state=case when command='stop' then 'stopped' else 'paused' end
    where id=entry.id;
  else raise check_violation using message='This timer command does not match the active timer'; end if;
end $$;

create function public.review_signal(wid uuid, sid uuid, review text, polarity text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if coalesce(private.workspace_role(wid),'viewer') not in ('owner','admin','manager','lead','analyst') then raise insufficient_privilege; end if;
  update public.signals set review_status=review,sentiment=polarity where workspace_id=wid and id=sid;
  if not found then raise no_data_found; end if;
end $$;

create function public.review_source(wid uuid, sid uuid, decision text, rights text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if coalesce(private.workspace_role(wid),'viewer') not in ('owner','admin') then raise insufficient_privilege; end if;
  update public.sources set eligibility=decision,rights_note=nullif(trim(rights),'') where workspace_id=wid and id=sid and provider='scrapecreators';
  if not found then raise no_data_found; end if;
end $$;

create function public.queue_source(wid uuid, sid uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare source public.sources; rid uuid;
begin
  if coalesce(private.workspace_role(wid),'viewer') not in ('owner','admin') then raise insufficient_privilege; end if;
  select * into source from public.sources where id=sid and workspace_id=wid and provider='scrapecreators' and eligibility='approved' for update;
  if not found then raise check_violation using message='This source is not approved'; end if;
  select id into rid from public.sync_runs where source_id=sid and state in ('queued','running');
  if found then return rid; end if;
  insert into public.sync_runs(workspace_id,project_id,source_id,requested_by)
  values (wid,source.project_id,sid,auth.uid()) returning id into rid;
  return rid;
end $$;

create function public.create_report(wid uuid, label text, first_day date, last_day date)
returns uuid language plpgsql security definer set search_path='' as $$
declare rid uuid; content jsonb;
begin
  if coalesce(private.workspace_role(wid),'viewer') not in ('owner','admin','manager','analyst') then raise insufficient_privilege; end if;
  select jsonb_build_object(
    'version',1,'basis','observed UTC',
    'sources',coalesce(jsonb_agg(distinct jsonb_build_object('id',src.id,'name',src.name,'provider',src.provider))
      filter (where src.id is not null),'[]'::jsonb),
    'signals',count(*),'negative',count(*) filter(where si.sentiment='negative'),
    'reviewed',count(*) filter(where si.review_status<>'pending')
  ) into content
  from public.signals si join public.sources src on si.source_id=src.id
  where si.workspace_id=wid
    and si.observed_at >= first_day::timestamp at time zone 'UTC'
    and si.observed_at < (last_day+1)::timestamp at time zone 'UTC';
  insert into public.reports(workspace_id,created_by,title,period_start,period_end,snapshot)
  values(wid,auth.uid(),trim(label),first_day,last_day,content) returning id into rid;
  return rid;
end $$;

revoke execute on function public.create_workspace(text),public.move_task(uuid,uuid,text),
public.timer_command(uuid,text,uuid,text),public.review_signal(uuid,uuid,text,text),
public.review_source(uuid,uuid,text,text),public.queue_source(uuid,uuid),public.create_report(uuid,text,date,date)
from public, anon;
grant execute on function public.create_workspace(text),public.move_task(uuid,uuid,text),
public.timer_command(uuid,text,uuid,text),public.review_signal(uuid,uuid,text,text),
public.review_source(uuid,uuid,text,text),public.queue_source(uuid,uuid),public.create_report(uuid,text,date,date)
to authenticated;
