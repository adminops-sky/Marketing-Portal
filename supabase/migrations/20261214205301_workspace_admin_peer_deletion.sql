set local lock_timeout='5s';

-- Extend account deletion to peer Admins while retaining the existing authorization and cross-workspace checks.
do $migration$
declare
  definition text := pg_get_functiondef('private.delete_staff_account(uuid,uuid,text)'::regprocedure);
  original text := $old$or (caller_role in ('admin','md') and target_role in ('owner','admin','md'))$old$;
  updated text := $new$or (caller_role='md' and target_role in ('owner','admin','md'))
    or (caller_role='admin' and target_role in ('owner','md'))$new$;
begin
  if not strpos(definition,original)>0 then raise exception 'Expected staff account deletion role check'; end if;
  execute replace(definition,original,updated);
end $migration$;

-- Change the deletion flag only. Editing a peer Admin's role still follows the existing policy.
do $migration$
declare
  definition text := pg_get_functiondef('private.platform_user_accounts(uuid)'::regprocedure);
  original text := $old$else can_manage and a.user_id is null and u.id<>actor and d.member_role<>'owner'
        and (caller<>'admin' or d.member_role not in ('admin','md')) end,$old$;
  updated text := $new$else can_manage and a.user_id is null and u.id<>actor and d.member_role<>'owner'
        and (caller<>'admin' or d.member_role<>'md')
        and (caller<>'admin' or d.member_role<>'admin' or (
          not private.account_has_other_workspace_data(wid,u.id,u.email)
          and not exists(select 1 from public.organization_members org
            join public.workspaces current_workspace on current_workspace.id=wid
            where org.user_id=u.id and (org.role='owner' or org.organization_id<>current_workspace.organization_id))
        )) end,$new$;
begin
  if not strpos(definition,original)>0 then raise exception 'Expected Manage Users deletion flag'; end if;
  execute replace(definition,original,updated);
end $migration$;
