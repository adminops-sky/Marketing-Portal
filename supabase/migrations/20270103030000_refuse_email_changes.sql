-- The portal has no screen for changing a sign-in email, but Supabase lets any signed-in account ask for it directly.
-- Someone could move their own account, with their password and session, to an address that was just invited, if the
-- invited person opens the confirmation email. The request is now refused before it is stored, so its link never works.
-- Changing an email from the Supabase dashboard writes the address itself and still works.
-- Supabase also fills the field when an administrator soft-deletes an account, so a deletion is let through.
create function private.refuse_email_change() returns trigger
language plpgsql set search_path='' as $$
begin
  raise insufficient_privilege using message='Sign-in emails cannot be changed';
end $$;
revoke all on function private.refuse_email_change() from public,anon,authenticated;
create trigger refuse_email_change before update of email_change on auth.users for each row
  when (coalesce(new.email_change,'')<>'' and new.deleted_at is null)
  execute function private.refuse_email_change();
