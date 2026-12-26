-- An account belongs to the person who controls its mailbox. These rules stop anyone else from holding its password.
set local lock_timeout='4s';

-- 1. Creating an account chooses its first password and marks the address as confirmed, so only Super Admins may do it.
-- Workspace Admins keep the email invitation, where the invited person chooses the password.
create or replace function private.prepare_platform_user_creation(wid uuid,requested_role text,department text)
returns void language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=(select auth.uid());
  caller text:=private.platform_user_scope(wid,true);
begin
  if not private.is_platform_admin() then raise insufficient_privilege; end if;
  perform private.platform_user_role(wid,caller,requested_role,department);
  if not private.consume_budget(actor,coalesce(wid,'00000000-0000-0000-0000-000000000000'::uuid),'credential')
    then raise sqlstate 'PT429'; end if;
end $$;

-- 2. Anyone can register an address they do not own. If that address is invited before it is confirmed, the password
-- chosen at registration is cleared, so the invited person must set their own before the account opens.
create function private.clear_unconfirmed_password() returns trigger
language plpgsql set search_path='' as $$
begin
  new.encrypted_password:='';
  return new;
end $$;
revoke all on function private.clear_unconfirmed_password() from public,anon,authenticated;
create trigger clear_unconfirmed_password before update of invited_at on auth.users for each row
  when (old.email_confirmed_at is null and new.invited_at is distinct from old.invited_at
    and coalesce(old.encrypted_password,'')<>'')
  execute function private.clear_unconfirmed_password();

-- 3. The password budget takes a limit, so one network can also be limited across many addresses.
drop function public.take_password_budget(uuid);
create function public.take_password_budget(actor_id uuid,max_requests integer default 10)
returns boolean language plpgsql security definer set search_path='' as $$
declare counted integer;
begin
  if actor_id is null then return false; end if;
  insert into private.api_rate_buckets as b(actor,workspace_id,operation,window_start,requests)
  values (
    actor_id,'00000000-0000-0000-0000-000000000000','password',
    date_bin(interval '5 minutes',statement_timestamp(),timestamptz '2000-01-01 00:00:00+00'),1
  )
  on conflict (actor,workspace_id,operation,window_start)
    do update set requests=b.requests+1 where b.requests<max_requests
  returning requests into counted;
  return counted is not null;
end $$;
revoke all on function public.take_password_budget(uuid,integer) from public,anon,authenticated;
grant execute on function public.take_password_budget(uuid,integer) to service_role;
