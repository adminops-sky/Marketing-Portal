create table private.workspace_invites (
  digest bytea primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  email text not null,
  member_role text not null check(member_role in ('admin','manager','lead','member','analyst','viewer')),
  invited_by uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null,
  consumed_at timestamptz
);
create index on private.workspace_invites(workspace_id,email) where consumed_at is null;

create function public.create_workspace_invite(wid uuid, invite_email text, invite_role text)
returns text language plpgsql security definer set search_path='' as $$
declare membership text := private.workspace_role(wid); code text;
begin
  if coalesce(membership,'viewer') not in ('owner','admin') or (invite_role='admin' and membership<>'owner') then
    raise insufficient_privilege;
  end if;
  if invite_email is null or length(invite_email)>254 or invite_email !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$' then
    raise check_violation;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,29));
  delete from private.workspace_invites where workspace_id=wid and consumed_at is null and expires_at<=now();
  if (select count(*) from private.workspace_invites where workspace_id=wid and consumed_at is null)>=50 then
    raise check_violation using message='Invite capacity reached';
  end if;
  update private.workspace_invites set expires_at=now()
    where workspace_id=wid and email=lower(invite_email) and consumed_at is null;
  code := replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
  insert into private.workspace_invites(digest,workspace_id,email,member_role,invited_by,expires_at)
  values (sha256(convert_to(code,'UTF8')),wid,lower(invite_email),invite_role,auth.uid(),now()+interval '48 hours');
  return code;
end $$;

create function public.redeem_workspace_invite(invite_code text)
returns uuid language plpgsql security definer set search_path='' as $$
declare invite private.workspace_invites; actor uuid := auth.uid(); oid uuid;
begin
  if actor is null or invite_code !~ '^[a-f0-9]{64}$' then raise insufficient_privilege; end if;
  select * into invite from private.workspace_invites
    where digest=sha256(convert_to(invite_code,'UTF8')) and expires_at>now() and consumed_at is null for update;
  if not found or not exists (select 1 from auth.users u where u.id=actor and
    lower(u.email)=invite.email and u.email_confirmed_at is not null)
    or not exists (select 1 from public.workspace_members m where m.workspace_id=invite.workspace_id and
      m.user_id=invite.invited_by and (m.role='owner' or (m.role='admin' and invite.member_role<>'admin')))
  then raise insufficient_privilege; end if;
  select organization_id into oid from public.workspaces where id=invite.workspace_id;
  insert into public.organization_members values(oid,actor,'member') on conflict do nothing;
  insert into public.workspace_members values(invite.workspace_id,actor,invite.member_role) on conflict do nothing;
  update private.workspace_invites set consumed_at=now() where digest=invite.digest;
  return invite.workspace_id;
end $$;

create function public.workspace_directory(wid uuid)
returns table(member_id uuid,email text,member_role text) language sql stable security definer set search_path='' as $$
  select u.id,u.email::text,m.role from public.workspace_members m join auth.users u on u.id=m.user_id
    where m.workspace_id=wid and private.workspace_role(wid) is not null
    order by u.email limit 200;
$$;
revoke execute on function public.create_workspace_invite(uuid,text,text),public.redeem_workspace_invite(text),public.workspace_directory(uuid) from public, anon;
grant execute on function public.create_workspace_invite(uuid,text,text),public.redeem_workspace_invite(text),public.workspace_directory(uuid) to authenticated;
