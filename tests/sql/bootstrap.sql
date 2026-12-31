create role authenticator nologin;
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema auth;
grant usage on schema auth to anon,authenticated,service_role;
create schema extensions;
create extension pgcrypto with schema extensions;
create schema vault;
create table vault.secrets(id uuid primary key default gen_random_uuid(),name text,secret text);
create view vault.decrypted_secrets as select id,name,secret as decrypted_secret from vault.secrets;
create function vault.create_secret(secret text, name text, description text, key_id uuid) returns uuid
language sql as 'insert into vault.secrets(secret,name) values ($1,$2) returning id';
create function vault.update_secret(id uuid, secret text, name text, description text, key_id uuid) returns void
language sql as 'update vault.secrets set secret=$2 where id=$1';
create table auth.users(
  id uuid primary key default gen_random_uuid(), email text unique, raw_user_meta_data jsonb default '{}',
  raw_app_meta_data jsonb default '{}', email_confirmed_at timestamptz, encrypted_password text, invited_at timestamptz, email_change text,
  created_at timestamptz default now(), updated_at timestamptz default now(), last_sign_in_at timestamptz,
  banned_until timestamptz, deleted_at timestamptz
);
create table auth.sessions(id uuid primary key default gen_random_uuid(),user_id uuid references auth.users(id) on delete cascade, created_at timestamptz default now(), oauth_client_id uuid, not_after timestamptz);
create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true),'')::jsonb,'{}'::jsonb) $$;
create function auth.uid() returns uuid language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claim.sub',true),''),auth.jwt()->>'sub')::uuid $$;
create function auth.role() returns text language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claim.role',true),''),auth.jwt()->>'role') $$;
create function auth.email() returns text language sql stable as $$ select auth.jwt()->>'email' $$;
alter default privileges in schema public grant select,insert,update,delete,truncate,references,trigger on tables to anon,authenticated,service_role;
alter default privileges in schema public grant usage,select,update on sequences to anon,authenticated,service_role;
alter default privileges in schema public grant execute on functions to anon,authenticated,service_role;
-- Fixtures name a person's CRM role and teams in one row. This saves the role and turns the names into team records, as the app does.
create schema tests;
create table tests.crm_access(workspace_id uuid,user_id uuid,role_code text,teams text[],custom_role_id uuid);
create function tests.save_crm_access() returns trigger language plpgsql as $$ begin
  insert into public.crm_workspace_access(workspace_id,user_id,role_code,custom_role_id)
    values(new.workspace_id,new.user_id,new.role_code,new.custom_role_id) on conflict do nothing;
  insert into private.teams(workspace_id,name) select new.workspace_id,unnest(new.teams) on conflict do nothing;
  delete from private.team_members where workspace_id=new.workspace_id and user_id=new.user_id;
  insert into private.team_members(workspace_id,team_id,user_id)
    select workspace_id,id,new.user_id from private.teams where workspace_id=new.workspace_id and name=any(new.teams);
  return null;
end $$;
create trigger save_crm_access before insert on tests.crm_access for each row execute function tests.save_crm_access();
