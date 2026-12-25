set local lock_timeout = '3s';
alter policy read_own_crm_access on public.crm_workspace_access
  using (user_id = (select auth.uid()) and ((select auth.jwt()) ->> 'client_id') is null);
