-- Existing sources remain manual. An explicit schedule records its authorizing administrator.
alter table public.sources
  add column scheduled_by uuid references auth.users(id),
  add column next_collection_at timestamptz,
  add constraint source_schedule_complete check ((scheduled_by is null) = (next_collection_at is null));

alter table public.sync_runs
  add column parent_signal_id uuid,
  add column scheduled boolean not null default false,
  add check (parent_signal_id is null or not resume_collection);

create index sources_next_scheduled on public.sources(workspace_id,next_collection_at,id)
  where next_collection_at is not null and eligibility='approved';
create index sync_runs_source_started on public.sync_runs(source_id,started_at desc) where parent_signal_id is null;
create index sync_runs_started on public.sync_runs(workspace_id,started_at) where started_at is not null;
create index sync_runs_parent on public.sync_runs(parent_signal_id,started_at desc) where parent_signal_id is not null;

create table private.collection_credit_limits (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  provider text not null check (provider in ('creatorcrawl','scrapecreators')),
  daily_credits integer not null check (daily_credits between 0 and 20),
  primary key (workspace_id,provider)
);
