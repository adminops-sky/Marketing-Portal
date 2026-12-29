-- Supabase gives an invited account a random password at the moment its email is verified. Nobody knows that password,
-- but it made the account look finished, so people joined without choosing one. Until the email is verified nobody can
-- choose a password for the account, so any password written before then is dropped and the portal asks for one.
-- The time check covers a double click: the second verification started before the first one finished.
set local lock_timeout='4s';

create trigger drop_temporary_password before update of encrypted_password on auth.users for each row
  when (old.invited_at is not null and coalesce(new.encrypted_password,'')<>''
    and (new.email_confirmed_at is null or old.email_confirmed_at>now()))
  execute function private.clear_unconfirmed_password();
