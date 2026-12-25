-- A portal membership alone never grants CRM access. No memberships are seeded.
set local lock_timeout = '3s';

create table public.crm_workspace_access (
  workspace_id uuid not null,
  user_id uuid not null,
  role_code text not null check (role_code in (
    'crm_admin', 'sales_manager', 'team_leader', 'sales_agent', 'marketing', 'management'
  )),
  primary key (workspace_id, user_id),
  foreign key (workspace_id, user_id)
    references public.workspace_members (workspace_id, user_id) on delete cascade
);

alter table public.crm_workspace_access enable row level security;
revoke all on public.crm_workspace_access from public, anon, authenticated, service_role;
grant select on public.crm_workspace_access to authenticated;

create policy require_approved_account on public.crm_workspace_access
  as restrictive for select to authenticated
  using ((select private.current_account_is_approved()));

create policy read_own_crm_access on public.crm_workspace_access
  for select to authenticated
  using (user_id = (select auth.uid()) and (select auth.jwt() ->> 'client_id') is null);
