set local lock_timeout = '5s';

alter table public.tasks
  alter column project_id drop not null,
  add column client_account_id uuid,
  add constraint tasks_client_account_fk foreign key (workspace_id,client_account_id)
    references public.time_accounts(workspace_id,id),
  add constraint tasks_one_destination check (
    num_nonnulls(project_id,client_account_id)=1
    and (project_id is not null or (signal_id is null and campaign_id is null))
  );

create index tasks_client_account_idx on public.tasks(workspace_id,client_account_id)
  where client_account_id is not null;

grant insert (client_account_id) on public.tasks to authenticated;

alter policy task_create on public.tasks with check (
  private.can_assign_team_member(workspace_id,assignee) and created_by=(select auth.uid())
  and (signal_id is null or exists (
    select 1 from public.signals s where s.id=tasks.signal_id
      and s.workspace_id=tasks.workspace_id and s.project_id=tasks.project_id
  ))
  and (client_account_id is null or exists (
    select 1 from public.time_accounts a where a.id=tasks.client_account_id
      and a.workspace_id=tasks.workspace_id and a.archived_at is null
  ))
);

notify pgrst, 'reload schema';
