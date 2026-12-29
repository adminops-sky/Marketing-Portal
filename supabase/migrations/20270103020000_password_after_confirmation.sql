-- Anyone can register an address they do not own, and Supabase keeps their password when the real owner confirms the email.
-- Confirming the email now drops the password chosen before it, so the owner of the address chooses one.
-- invited_at together with an empty password is what makes the portal ask for a password.
-- An account that a Super Admin creates is confirmed in the same transaction and keeps its password.
-- Apply this before the website that asks only for an email at registration.
create function private.drop_password_before_confirmation() returns trigger
language plpgsql set search_path='' as $$
begin
  new.encrypted_password:='';
  new.invited_at:=coalesce(new.invited_at,now());
  return new;
end $$;
revoke all on function private.drop_password_before_confirmation() from public,anon,authenticated;
create trigger drop_password_before_confirmation before update of email_confirmed_at on auth.users for each row
  when (old.email_confirmed_at is null and new.email_confirmed_at is not null and old.created_at<now())
  execute function private.drop_password_before_confirmation();
