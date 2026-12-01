alter table public.workspace_members
  add column display_name text not null default '' check (length(display_name)<=80),
  add column job_title text not null default '' check (length(job_title)<=100);

alter table private.workspace_invites
  add column display_name text not null default '' check (length(display_name)<=80),
  add column job_title text not null default '' check (length(job_title)<=100),
  add column department_code text check (department_code in ('AM','CR','DG','PR'));

create function private.personnel_role(wid uuid)
returns text language sql stable security definer set search_path='' as $$
  select role from public.workspace_members where workspace_id=wid and user_id=(select auth.uid())
    and role in ('owner','admin','md') and private.oauth_client() is null
$$;
revoke all on function private.personnel_role(uuid) from public,anon,authenticated;

create function public.workspace_people(wid uuid)
returns table(member_id uuid,email text,member_role text,department_code text,display_name text,job_title text)
language sql stable security definer set search_path='' as $$
  select m.user_id,u.email::text,m.role,m.department_code,
    coalesce(nullif(m.display_name,''),left(u.raw_user_meta_data->>'display_name',80),''),
    coalesce(nullif(m.job_title,''),left(u.raw_user_meta_data->>'job_title',100),'')
  from public.workspace_members m join auth.users u on u.id=m.user_id
  where m.workspace_id=wid and private.workspace_role(wid) is not null
  order by u.email,m.user_id limit 200
$$;

create function public.update_workspace_person(wid uuid, member uuid, requested_role text, department text, display_name text, job_title text)
returns void language plpgsql security definer set search_path='' as $$
declare caller text:=private.personnel_role(wid); current_role text;
begin
  if caller is null or member=auth.uid() then raise insufficient_privilege; end if;
  select role into current_role from public.workspace_members where workspace_id=wid and user_id=member for update;
  if not found or current_role='owner' or requested_role='owner' or
    (caller<>'owner' and (current_role in ('admin','md') or requested_role in ('admin','md')))
    then raise insufficient_privilege; end if;
  if requested_role is null or (requested_role='head' and department is null) then
    raise check_violation using message='Department heads require a department'; end if;
  if not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429'; end if;
  update public.workspace_members m set role=requested_role,department_code=department,
    display_name=trim(coalesce(update_workspace_person.display_name,'')),
    job_title=trim(coalesce(update_workspace_person.job_title,''))
    where m.workspace_id=wid and m.user_id=member;
end $$;

create or replace function public.update_workspace_member_role(wid uuid, member uuid, requested_role text)
returns void language plpgsql security definer set search_path='' as $$
declare target public.workspace_members;
begin
  if private.personnel_role(wid) is null then raise insufficient_privilege; end if;
  select * into target from public.workspace_members where workspace_id=wid and user_id=member for update;
  if not found then raise insufficient_privilege; end if;
  perform public.update_workspace_person(wid,member,requested_role,target.department_code,target.display_name,target.job_title);
end $$;

create function public.create_workspace_person_invite(wid uuid,invite_email text,invite_role text,department text,invite_name text default '',invite_title text default '')
returns text language plpgsql security definer set search_path='' as $$
declare caller text:=private.personnel_role(wid); code text; normalized_email text:=lower(trim(invite_email));
begin
  if caller is null or invite_role='owner' or (caller<>'owner' and invite_role in ('admin','md')) then raise insufficient_privilege; end if;
  if normalized_email is null or length(normalized_email)>254 or normalized_email !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'
    or (invite_role='head' and department is null) then raise check_violation; end if;
  if not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429'; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,29));
  if exists(select 1 from public.workspace_members m join auth.users u on u.id=m.user_id where m.workspace_id=wid and lower(u.email)=normalized_email)
    then raise unique_violation; end if;
  update private.workspace_invites set expires_at=now() where workspace_id=wid and email=normalized_email and consumed_at is null and expires_at>now();
  if (select count(*) from private.workspace_invites where workspace_id=wid and consumed_at is null and expires_at>now())>=50 then raise check_violation; end if;
  code:=replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
  insert into private.workspace_invites(digest,workspace_id,email,member_role,invited_by,expires_at,display_name,job_title,department_code)
  values(sha256(convert_to(code,'UTF8')),wid,normalized_email,invite_role,auth.uid(),now()+interval '48 hours',
    trim(coalesce(invite_name,'')),trim(coalesce(invite_title,'')),case when invite_role='md' then null else department end);
  return code;
end $$;

create or replace function public.create_workspace_invite(wid uuid,invite_email text,invite_role text)
returns text language sql set search_path='' as $$
  select public.create_workspace_person_invite(wid,invite_email,invite_role,null)
$$;

create function private.workspace_invite_is_eligible(invite private.workspace_invites)
returns boolean language sql stable set search_path='' as $$
  select private.oauth_client() is null and invite.expires_at>now() and invite.consumed_at is null
    and exists(select 1 from auth.users u where u.id=(select auth.uid()) and lower(u.email)=invite.email and u.email_confirmed_at is not null)
    and exists(select 1 from public.workspace_members m where m.workspace_id=invite.workspace_id and m.user_id=invite.invited_by
      and (m.role='owner' or (m.role in ('admin','md') and invite.member_role not in ('admin','md'))))
$$;
revoke all on function private.workspace_invite_is_eligible(private.workspace_invites) from public,anon,authenticated;

create function public.can_accept_workspace_invite(invite_code text)
returns boolean language sql stable security definer set search_path='' as $$
  select coalesce(invite_code ~ '^[a-f0-9]{64}$' and exists(
    select 1 from private.workspace_invites i where i.digest=sha256(convert_to(invite_code,'UTF8'))
      and private.workspace_invite_is_eligible(i)
  ),false)
$$;

create or replace function public.redeem_workspace_invite(invite_code text)
returns uuid language plpgsql security definer set search_path='' as $$
declare invitation private.workspace_invites; actor uuid:=auth.uid(); oid uuid;
begin
  if actor is null or invite_code is null or invite_code !~ '^[a-f0-9]{64}$' then raise insufficient_privilege; end if;
  select * into invitation from private.workspace_invites where digest=sha256(convert_to(invite_code,'UTF8')) for update;
  if not found or not private.workspace_invite_is_eligible(invitation) then raise insufficient_privilege; end if;
  select organization_id into oid from public.workspaces where id=invitation.workspace_id;
  insert into public.organization_members(organization_id,user_id,role) values(oid,actor,'member') on conflict do nothing;
  insert into public.workspace_members(workspace_id,user_id,role,department_code,display_name,job_title)
    values(invitation.workspace_id,actor,invitation.member_role,invitation.department_code,invitation.display_name,invitation.job_title) on conflict do nothing;
  update private.workspace_invites set consumed_at=now() where digest=invitation.digest;
  return invitation.workspace_id;
end $$;

revoke execute on function public.workspace_people(uuid), public.update_workspace_person(uuid,uuid,text,text,text,text),
  public.create_workspace_person_invite(uuid,text,text,text,text,text),public.can_accept_workspace_invite(text) from public,anon;
grant execute on function public.workspace_people(uuid), public.update_workspace_person(uuid,uuid,text,text,text,text),
  public.create_workspace_person_invite(uuid,text,text,text,text,text),public.can_accept_workspace_invite(text) to authenticated;

create function private.can_assign_team_member(wid uuid, assignee_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select private.oauth_client() is null and exists(
    select 1 from public.workspace_members actor
    where actor.workspace_id=wid and actor.user_id=(select auth.uid())
      and actor.role in ('owner','admin','head','manager','lead')
      and (assignee_id is null or exists(
        select 1 from public.workspace_members candidate
        where candidate.workspace_id=wid and candidate.user_id=assignee_id
          and (actor.role in ('owner','admin') or (candidate.department_code=actor.department_code and candidate.role not in ('owner','admin','md')))
      ))
  )
$$;
revoke all on function private.can_assign_team_member(uuid,uuid) from public,anon;
grant execute on function private.can_assign_team_member(uuid,uuid) to authenticated;

alter policy task_create on public.tasks with check (private.can_assign_team_member(workspace_id,assignee) and created_by=(select auth.uid()));

create or replace function public.assign_workspace_task(wid uuid,tid uuid,assignee_id uuid)
returns void language plpgsql security definer set search_path='' as $$
declare current_assignee uuid;
begin
  if not private.can_assign_team_member(wid,null) then raise insufficient_privilege; end if;
  if assignee_id is not null and not exists(select 1 from public.workspace_members where workspace_id=wid and user_id=assignee_id) then raise foreign_key_violation; end if;
  if not private.can_assign_team_member(wid,assignee_id) then raise insufficient_privilege; end if;
  if not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429'; end if;
  select t.assignee into current_assignee from public.tasks t where t.workspace_id=wid and t.id=tid for update;
  if not found then raise no_data_found; end if;
  perform 1 from public.workspace_members where workspace_id=wid and user_id in (auth.uid(),assignee_id,current_assignee)
    order by user_id for share;
  if not private.can_assign_team_member(wid,current_assignee) or not private.can_assign_team_member(wid,assignee_id)
    then raise insufficient_privilege; end if;
  update public.tasks set assignee=assignee_id where workspace_id=wid and id=tid;
end $$;
