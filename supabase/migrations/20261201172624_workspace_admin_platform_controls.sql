create function private.workspace_admin_scope()
returns uuid[] language sql stable set search_path='' as $$
  select coalesce(array_agg(m.workspace_id),'{}'::uuid[])
  from public.workspace_members m
  where m.user_id=(select auth.uid()) and m.role='admin'
    and private.oauth_client() is null and private.current_account_is_approved()
    and private.can_manage_workspace_feature(m.workspace_id,'staff')
$$;

-- Approval unlocks the account itself. Keep shared accounts outside an Admin's
-- queue unless every active membership and invitation is in their scope.
create function private.workspace_admin_can_approve(member uuid, account_email text, scope uuid[])
returns boolean language sql stable set search_path='' as $$
  with invitations as (
    select i.workspace_id,i.member_role,i.invited_by
    from private.workspace_invites i
    where i.email=lower(account_email) and i.consumed_at is null and i.expires_at>now()
  )
  select not exists(select 1 from private.platform_administrators p where p.user_id=member)
    and not exists(
      select 1 from public.workspace_members m where m.user_id=member
      and (not (m.workspace_id=any(scope)) or m.role in ('owner','admin','md'))
    )
    and not exists(
      select 1 from invitations i where not (i.workspace_id=any(scope)) or i.member_role in ('admin','md')
    )
    and (
      exists(select 1 from public.workspace_members m where m.user_id=member and m.workspace_id=any(scope))
      or exists(
        select 1 from invitations i join public.workspace_members inviter
          on inviter.workspace_id=i.workspace_id and inviter.user_id=i.invited_by
        where i.workspace_id=any(scope) and inviter.role in ('owner','admin','md')
          and private.workspace_feature_for(i.workspace_id,inviter.user_id,case when inviter.role='md' then 'team' else 'staff' end)
      )
    )
$$;

revoke all on function private.workspace_admin_scope(),private.workspace_admin_can_approve(uuid,text,uuid[])
  from public,anon,authenticated,service_role;

create or replace function private.pending_account_approvals(page_offset integer)
returns table(user_id uuid,email text,requested_at timestamptz,email_confirmed boolean,total bigint)
language plpgsql stable security definer set search_path='' as $$
declare global_access boolean:=private.is_platform_admin(); scope uuid[];
begin
  if not global_access then
    scope:=private.workspace_admin_scope();
    if cardinality(scope)=0 then raise insufficient_privilege; end if;
  end if;
  if page_offset is null or page_offset<0 then raise check_violation; end if;
  return query
    select u.id,u.email::text,a.requested_at,u.email_confirmed_at is not null,count(*) over ()
    from private.account_approvals a join auth.users u on u.id=a.user_id
    where a.approved_at is null and u.email is not null
      and (global_access or private.workspace_admin_can_approve(u.id,u.email::text,scope))
    order by (u.email_confirmed_at is not null) desc,a.requested_at,u.id
    offset page_offset limit 30;
end $$;

create or replace function private.approve_account(member uuid)
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid:=(select auth.uid()); account auth.users%rowtype; scope uuid[];
begin
  if private.is_platform_admin() then
    perform 1 from private.platform_administrators a where a.user_id=actor for share;
    if not found then raise insufficient_privilege; end if;
    select * into account from auth.users u where u.id=member for share;
  else
    scope:=private.workspace_admin_scope();
    if cardinality(scope)=0 then raise insufficient_privilege; end if;
    select * into account from auth.users u where u.id=member for update;
    if not found or not private.workspace_admin_can_approve(member,account.email::text,scope) then
      raise insufficient_privilege;
    end if;
    perform 1 from public.workspace_members m
      where (m.user_id=actor and m.workspace_id=any(scope)) or m.user_id=member
      order by m.workspace_id,m.user_id for share;
    scope:=private.workspace_admin_scope();
    if not private.workspace_admin_can_approve(member,account.email::text,scope) then raise insufficient_privilege; end if;
  end if;
  if account.email_confirmed_at is null then raise sqlstate 'PT409' using message='The account must confirm its email first'; end if;
  update private.account_approvals set approved_at=statement_timestamp(),approved_by=actor
    where user_id=member and approved_at is null;
end $$;

create or replace function private.platform_user_events(category text, person text, before_event bigint)
returns table(event_id bigint,happened_at timestamptz,event_code text,actor_email text,user_email text,same_user boolean,workspace_name text)
language plpgsql stable security definer set search_path='' as $$
declare global_access boolean:=private.is_platform_admin(); scope uuid[];
begin
  if not global_access then
    scope:=private.workspace_admin_scope();
    if cardinality(scope)=0 then raise insufficient_privilege; end if;
  end if;
  if category is null or category not in ('all','sign-in','account','staff') or length(coalesce(person,''))>254
    or (before_event is not null and before_event<1) then raise check_violation; end if;

  return query
  with scoped_people as (
    select m.user_id,min(m.joined_at) as joined_at
    from public.workspace_members m
    where m.workspace_id=any(scope) and not exists(
      select 1 from public.workspace_members outside_scope
      where outside_scope.user_id=m.user_id and not (outside_scope.workspace_id=any(scope))
    ) and not exists(select 1 from private.platform_administrators p where p.user_id=m.user_id)
    group by m.user_id
  )
  select e.id,e.happened_at,e.event_code,actor.email::text,subject.email::text,
    coalesce(e.actor_id=e.subject_id,false),w.name
  from private.user_events e
  left join auth.users actor on actor.id=e.actor_id
  left join auth.users subject on subject.id=e.subject_id
  left join public.workspaces w on w.id=e.workspace_id
  where (global_access or e.workspace_id=any(scope) or (
      e.workspace_id is null and exists(
        select 1 from scoped_people p where p.user_id=e.subject_id and p.joined_at<=e.happened_at
      )
    ))
    and (category='all' or e.event_group=category)
    and (before_event is null or e.id<before_event)
    and (coalesce(person,'')='' or strpos(lower(coalesce(subject.email::text,'')),lower(person))>0
      or strpos(lower(coalesce(actor.email::text,'')),lower(person))>0)
  order by e.id desc limit 31;
end $$;

notify pgrst,'reload schema';
