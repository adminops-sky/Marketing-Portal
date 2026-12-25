-- Stable references for individual permission changes and activity events, even at equal timestamps.
set local lock_timeout = '3s';

alter table private.crm_history add column id uuid primary key default gen_random_uuid();
alter table private.crm_activity add column id uuid primary key default gen_random_uuid();
