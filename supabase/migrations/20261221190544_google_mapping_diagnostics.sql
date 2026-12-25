-- Add the portal's read columns independently of retiring Tag Manager.
set local lock_timeout='4s';
alter table public.google_report_mappings
  add column if not exists last_error_code text check(last_error_code ~ '^[A-Za-z]{1,32}$'),
  add column if not exists last_request_id text check(last_request_id ~ '^[A-Za-z0-9_-]{1,100}$');
grant select(last_error_code,last_request_id) on public.google_report_mappings to authenticated;
