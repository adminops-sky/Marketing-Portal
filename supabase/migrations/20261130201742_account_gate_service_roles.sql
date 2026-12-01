create or replace function public.check_account_approval_request()
returns void language plpgsql stable security invoker set search_path='' as $$
begin
  -- Service and anonymous requests have no access to the private schema.
  -- Leave before preparing the account check as their database role.
  if current_user<>'authenticated' then return; end if;
  if coalesce(current_setting('request.path',true),'') not in (
    '/rpc/my_account_approval','/rpc/can_accept_workspace_invite'
  ) and not private.current_account_is_approved() then
    raise insufficient_privilege using message='This account requires Super Admin approval';
  end if;
end $$;
notify pgrst, 'reload schema';
