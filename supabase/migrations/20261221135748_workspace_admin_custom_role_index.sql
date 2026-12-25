set local lock_timeout = '5s';

create index workspace_admin_custom_role
  on private.workspace_admin_duties(workspace_id, custom_role);
