set local lock_timeout='5s';

-- Reuse the query plan across per-row permission checks. Each call still
-- checks this statement's snapshot for the supplied actor.
create or replace function private.account_is_approved(actor uuid)
returns boolean language plpgsql stable security definer set search_path='' as $$
begin
  return exists(select 1 from auth.users u where u.id=actor and u.deleted_at is null
    and (u.banned_until is null or u.banned_until<=statement_timestamp()))
    and not exists(select 1 from private.account_approvals a where a.user_id=actor and a.approved_at is null);
end $$;
