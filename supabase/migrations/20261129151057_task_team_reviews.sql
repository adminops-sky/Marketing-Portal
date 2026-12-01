alter table public.tasks
  add column review_rating smallint check (review_rating between 1 and 5),
  add column review_note text check (length(review_note) <= 1000),
  add column reviewed_at timestamptz;

create function private.lower_task_role(actor text, target text)
returns boolean language sql immutable set search_path='' as $$
  select case actor
    when 'owner' then target <> 'owner'
    when 'admin' then target in ('head','manager','lead','member','analyst')
    when 'md' then target='head'
    when 'head' then target in ('manager','lead','member','analyst')
    when 'manager' then target in ('lead','member','analyst')
    when 'lead' then target in ('member','analyst')
    else false end
$$;
revoke all on function private.lower_task_role(text,text) from public,anon,authenticated;

create or replace function private.can_assign_team_member(wid uuid, assignee_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select private.can_use_workspace_feature(wid,'tasks') and exists(
    select 1 from public.workspace_members actor
    left join public.workspace_members candidate on candidate.workspace_id=actor.workspace_id and candidate.user_id=assignee_id
    where actor.workspace_id=wid and actor.user_id=(select auth.uid())
      and actor.role in ('owner','admin','md','head','manager','lead')
      and (assignee_id is null or (candidate.user_id is not null and (
        actor.role in ('owner','admin') or candidate.user_id=actor.user_id or
        (private.lower_task_role(actor.role,candidate.role) and
          (actor.role='md' or (actor.department_code is not null and actor.department_code=candidate.department_code)))
      )))
  )
$$;

create function private.can_see_task(wid uuid, assignee_id uuid, creator_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(
    select 1 from public.workspace_members actor
    left join public.workspace_members candidate on candidate.workspace_id=actor.workspace_id and candidate.user_id=assignee_id
    where actor.workspace_id=wid and actor.user_id=(select auth.uid()) and (
      actor.role in ('owner','admin','md','viewer')
      or actor.user_id in (assignee_id,creator_id)
      or (actor.role in ('head','manager','lead') and
        (assignee_id is null or (actor.department_code is not null and actor.department_code=candidate.department_code
          and private.lower_task_role(actor.role,candidate.role))))
    )
  )
$$;
revoke all on function private.can_see_task(uuid,uuid,uuid) from public,anon;
grant execute on function private.can_see_task(uuid,uuid,uuid) to authenticated;
alter policy workspace_read on public.tasks using (
  private.oauth_client() is null and private.can_see_task(workspace_id,assignee,created_by)
);

create or replace function public.assign_workspace_task(wid uuid,tid uuid,assignee_id uuid)
returns void language plpgsql security definer set search_path='' as $$
declare item public.tasks;
begin
  if not private.can_assign_team_member(wid,null) then raise insufficient_privilege; end if;
  if assignee_id is not null and not exists(
    select 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=assignee_id
  ) then raise foreign_key_violation; end if;
  select * into item from public.tasks t where t.workspace_id=wid and t.id=tid for update;
  if not found then raise no_data_found; end if;
  perform 1 from public.workspace_members where workspace_id=wid and user_id in (auth.uid(),assignee_id,item.assignee)
    order by user_id for share;
  if not private.can_assign_team_member(wid,item.assignee) or not private.can_assign_team_member(wid,assignee_id)
    then raise insufficient_privilege; end if;
  if item.assignee is not distinct from assignee_id then return; end if;
  if not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429'; end if;
  update public.tasks set assignee=assignee_id,review_rating=null,review_note=null,reviewed_at=null
    where workspace_id=wid and id=tid;
end $$;

create or replace function public.move_task(wid uuid, tid uuid, new_status text)
returns void language plpgsql security definer set search_path='' as $$
declare item public.tasks; actor uuid:=auth.uid(); actor_role text;
begin
  if not private.can_use_workspace_feature(wid,'tasks') then raise insufficient_privilege; end if;
  select * into item from public.tasks where workspace_id=wid and id=tid for update;
  if not found then raise no_data_found; end if;
  perform 1 from public.workspace_members where workspace_id=wid and user_id in (actor,item.assignee)
    order by user_id for share;
  select role into actor_role from public.workspace_members where workspace_id=wid and user_id=actor;
  if not private.can_assign_team_member(wid,item.assignee) and
    not coalesce(actor_role not in ('viewer','md') and item.assignee=actor and new_status in ('todo','doing','review'),false)
    then raise insufficient_privilege; end if;
  if item.status=new_status then return; end if;
  if new_status is null or not (
    (item.status='backlog' and new_status in ('todo','cancelled')) or
    (item.status='todo' and new_status in ('backlog','doing','cancelled')) or
    (item.status='doing' and new_status in ('todo','review','done','cancelled')) or
    (item.status='review' and new_status in ('changes','approved','cancelled')) or
    (item.status='changes' and new_status in ('doing','review','cancelled')) or
    (item.status='approved' and new_status in ('done','changes'))
  ) then raise check_violation using message='This task cannot move to the selected status'; end if;
  update public.tasks set status=new_status,
    review_rating=case when new_status='changes' then null else review_rating end,
    review_note=case when new_status='changes' then null else review_note end,
    reviewed_at=case when new_status='changes' then null else reviewed_at end
    where id=tid and workspace_id=wid;
end $$;

create function public.review_workspace_task(wid uuid,tid uuid,expected_assignee uuid,stars integer,feedback text,request_changes boolean)
returns void language plpgsql security definer set search_path='' as $$
declare item public.tasks; actor uuid:=auth.uid(); note text:=trim(coalesce(feedback,''));
begin
  if not private.can_use_workspace_feature(wid,'tasks') then raise insufficient_privilege; end if;
  select * into item from public.tasks where workspace_id=wid and id=tid for update;
  if not found then raise no_data_found; end if;
  if item.assignee is distinct from expected_assignee then raise sqlstate 'PT409'; end if;
  perform 1 from public.workspace_members where workspace_id=wid and user_id in (actor,item.assignee)
    order by user_id for share;
  if item.assignee is null or item.assignee=actor or not private.can_assign_team_member(wid,item.assignee)
    or not exists (
      select 1 from public.workspace_members caller join public.workspace_members target on target.workspace_id=caller.workspace_id
      where caller.workspace_id=wid and caller.user_id=actor and target.user_id=item.assignee
        and private.lower_task_role(caller.role,target.role)
    ) then raise insufficient_privilege; end if;
  if request_changes is null or length(note)>1000
    or (request_changes and note='')
    or (not request_changes and (stars is null or stars not between 1 and 5))
    then raise check_violation; end if;
  if item.status not in ('review','approved','done') or (request_changes and item.status not in ('review','approved'))
    then raise sqlstate 'PT409'; end if;
  if not private.consume_budget(actor,wid,'mutation') then raise sqlstate 'PT429'; end if;
  update public.tasks set status=case when request_changes then 'changes' when item.status='review' then 'approved' else item.status end,
    review_rating=case when request_changes then null else stars end,review_note=nullif(note,''),reviewed_at=now()
    where workspace_id=wid and id=tid;
end $$;

create function public.task_progress(wid uuid, department text, only_mine boolean)
returns table(assignee uuid,active bigint,in_review bigint,finished bigint,rated bigint,rating_points bigint)
language sql stable security invoker set search_path='' as $$
  select t.assignee,count(*) filter(where t.status in ('backlog','todo','doing','changes')),
    count(*) filter(where t.status='review'),count(*) filter(where t.status in ('approved','done')),
    count(t.review_rating),coalesce(sum(t.review_rating),0)
  from public.tasks t where t.workspace_id=wid and t.status<>'cancelled'
    and (not only_mine or t.assignee=(select auth.uid()))
    and (department is null or t.assignee in (select private.department_task_assignees(wid,department)))
  group by t.assignee
$$;
revoke all on function public.review_workspace_task(uuid,uuid,uuid,integer,text,boolean),
  public.task_progress(uuid,text,boolean) from public,anon;
grant execute on function public.review_workspace_task(uuid,uuid,uuid,integer,text,boolean),
  public.task_progress(uuid,text,boolean) to authenticated;
