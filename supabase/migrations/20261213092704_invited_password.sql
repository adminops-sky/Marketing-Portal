-- A verified invitation can establish a session before the user sets a password.
-- Keep the administrator's approval intact while withholding workspace access.
create or replace function private.my_account_approval()
returns text language sql stable security definer set search_path='' as $$
  select coalesce((
    select case
      when u.invited_at is not null and coalesce(u.encrypted_password,'')='' then 'password-required'
      when private.account_is_approved(u.id) then 'approved'
      else 'pending'
    end from auth.users u where u.id=(select auth.uid())
  ),'missing')
$$;

create or replace function private.current_account_is_approved()
returns boolean language sql stable security definer set search_path='' as $$
  select private.my_account_approval()='approved'
$$;
