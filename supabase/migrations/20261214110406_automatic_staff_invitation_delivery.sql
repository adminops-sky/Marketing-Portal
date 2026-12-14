set local lock_timeout = '5s';

alter table private.staff_invitation_deliveries
  drop constraint staff_invitation_deliveries_status_check,
  add constraint staff_invitation_deliveries_status_check
    check (status in ('queued','sending','accepted','failed','rate_limited','cancelled')),
  add column sealed_code text,
  add column attempts integer not null default 0 check (attempts between 0 and 5),
  add column due_at timestamptz,
  add column lease uuid,
  add column failure text check (failure in ('rate_limited','transient','permanent','cancelled'));

create index staff_invitation_delivery_due on private.staff_invitation_deliveries(due_at,id)
  where sealed_code is not null;

create function private.enqueue_staff_invitation_delivery(wid uuid,invite_code text,sealed text)
returns boolean language plpgsql security definer set search_path='' as $$
declare reserved uuid;
begin
  if sealed is null or sealed !~ '^[A-Za-z0-9_-]{123}$' then raise check_violation; end if;
  select delivery_id into reserved from private.reserve_staff_invitation_delivery(wid,invite_code);
  if reserved is null then return false; end if;
  update private.staff_invitation_deliveries set sealed_code=sealed,status='queued',due_at=statement_timestamp()
    where id=reserved;
  return true;
end $$;

create function public.enqueue_staff_invitation_delivery(wid uuid,invite_code text,sealed text)
returns boolean language sql security invoker set search_path='' as $$
  select private.enqueue_staff_invitation_delivery(wid,invite_code,sealed)
$$;

create function private.claim_staff_invitation_deliveries()
returns table(id uuid, lease uuid, recipient text, sealed text, digest text, attempts integer)
language sql security definer set search_path='' as $$
  with due as materialized (
    select d.id,i.email,i.expires_at,
      (i.digest=d.version_digest and i.cancelled_at is null and i.consumed_at is null
        and i.expires_at>statement_timestamp() and private.invitation_issuer_valid(i)
        and (private.is_platform_admin_actor(d.requested_by)
          or (d.requested_by=i.invited_by and not i.grants_platform_admin))
        and private.eligible_staff_supervisor(i.workspace_id,i.reports_to,
          case when i.grants_platform_admin then 'super_admin' else i.member_role end)) is true as permitted
    from private.staff_invitation_deliveries d join private.workspace_invites i on i.invitation_id=d.invitation_id
    where d.sealed_code is not null and d.due_at<=statement_timestamp()
    order by d.due_at,d.id limit 2 for update of d skip locked
  )
  update private.staff_invitation_deliveries d set
    status=case when not due.permitted then 'cancelled' when d.attempts>=5 then 'failed' else 'sending' end,
    attempts=case when due.permitted and d.attempts<5 then d.attempts+1 else d.attempts end,
    sealed_code=case when due.permitted and d.attempts<5 then d.sealed_code end,
    lease=case when due.permitted and d.attempts<5 then gen_random_uuid() end,
    due_at=case when due.permitted and d.attempts<5 then least(due.expires_at,statement_timestamp()+interval '2 minutes') end,
    finished_at=case when not due.permitted or d.attempts>=5 then statement_timestamp() end,
    failure=case when not due.permitted then 'cancelled' when d.attempts>=5 then 'transient' else d.failure end
  from due where d.id=due.id
  returning d.id,d.lease,case when d.lease is not null then due.email end,d.sealed_code,encode(d.version_digest,'hex'),d.attempts
$$;

create function public.claim_staff_invitation_deliveries()
returns table(id uuid, lease uuid, recipient text, sealed text, digest text, attempts integer)
language sql security definer set search_path='' as $$
  select c.* from private.claim_staff_invitation_deliveries() c where c.lease is not null
$$;

create function private.complete_staff_invitation_delivery(job uuid,claim uuid,result text,delay_seconds integer)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if result is null or result not in ('accepted','rate_limited','transient','permanent','cancelled')
    or (delay_seconds is not null and (delay_seconds not between 60 and 3600 or result not in ('rate_limited','transient')))
    then raise check_violation; end if;
  update private.staff_invitation_deliveries d set
    status=case when result in ('accepted','rate_limited','cancelled') then result
      when retry.at is not null then 'queued' else 'failed' end,
    lease=null,due_at=retry.at,finished_at=statement_timestamp(),
    sealed_code=case when retry.at is not null then d.sealed_code end,
    failure=case when result<>'accepted' then result end
  from private.workspace_invites i
  cross join lateral (select case when statement_timestamp()+make_interval(secs=>delay_seconds)<i.expires_at
    then statement_timestamp()+make_interval(secs=>delay_seconds) end as at) retry
  where d.id=job and d.lease=claim and d.status='sending' and i.invitation_id=d.invitation_id
    and (d.attempts<5 or delay_seconds is null);
  return found;
end $$;

create function public.complete_staff_invitation_delivery(job uuid,claim uuid,result text,delay_seconds integer)
returns boolean language sql security definer set search_path='' as $$
  select private.complete_staff_invitation_delivery(job,claim,result,delay_seconds)
$$;

-- Legacy callers can complete only the synchronous deliveries they reserved.
create or replace function private.finish_staff_invitation_delivery(delivery uuid,result text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if result is null or result not in ('accepted','failed','rate_limited') then raise check_violation; end if;
  update private.staff_invitation_deliveries set status=result,finished_at=statement_timestamp()
  where id=delivery and auth.uid() is not null and private.oauth_client() is null
    and requested_by=auth.uid() and status='sending' and sealed_code is null and lease is null;
  if not found then raise insufficient_privilege; end if;
end $$;

revoke all on function private.enqueue_staff_invitation_delivery(uuid,text,text),public.enqueue_staff_invitation_delivery(uuid,text,text),
  private.claim_staff_invitation_deliveries(),public.claim_staff_invitation_deliveries(),
  private.complete_staff_invitation_delivery(uuid,uuid,text,integer),public.complete_staff_invitation_delivery(uuid,uuid,text,integer)
  from public,anon,authenticated,service_role;
grant execute on function private.enqueue_staff_invitation_delivery(uuid,text,text),
  public.enqueue_staff_invitation_delivery(uuid,text,text) to authenticated;
grant execute on function public.claim_staff_invitation_deliveries(),
  public.complete_staff_invitation_delivery(uuid,uuid,text,integer) to service_role;

create or replace function private.rotate_staff_setup_invitation(wid uuid,target uuid)
returns text language plpgsql security definer set search_path='' as $$
declare invite private.workspace_invites; code text; now_at timestamptz:=statement_timestamp();
begin
  if auth.uid() is null then raise insufficient_privilege; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,38));
  select * into invite from private.workspace_invites i where i.workspace_id=wid and i.invitation_id=target for update;
  if not found or invite.cancelled_at is not null or invite.consumed_at is not null
    or private.can_cancel_staff_invitation(invite) is not true or private.invitation_issuer_valid(invite) is not true
    then raise insufficient_privilege; end if;
  if exists(select 1 from private.workspace_invites i
    where i.workspace_id=wid and i.email=invite.email and i.invitation_id<>target
      and i.cancelled_at is null and i.consumed_at is null and i.expires_at>now_at)
    then raise sqlstate 'PT409' using message='A newer invitation is active'; end if;
  if invite.email_requested_at>now_at-interval '1 minute'
    or exists(select 1 from private.staff_invitation_deliveries d
      where d.invitation_id=target and d.version_digest=invite.digest and d.status='rate_limited'
        and greatest(d.finished_at+interval '5 minutes',d.due_at)>now_at)
    then raise sqlstate 'PT429'; end if;
  if not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429'; end if;
  code:=replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
  update private.workspace_invites set digest=sha256(convert_to(code,'UTF8')),
    email_requested_at=now_at,expires_at=now_at+interval '1 hour'
    where invitation_id=target;
  return code;
end $$;

-- Keep the original lifecycle RPC available for clients deployed before delivery tracking.
create function private.staff_invitation_delivery_lifecycle(wid uuid)
returns table(workspace_id uuid,workspace_name text,email text,display_name text,member_role text,department_code text,
  status text,updated_at timestamptz,expires_at timestamptz,reports_to uuid,supervisor_name text,can_cancel boolean,
  inviter_name text,invitation_id uuid,delivery_status text,can_resend boolean)
language sql stable security definer set search_path='' as $$
  select visible.*,case when d.status='rate_limited' and d.due_at is not null then 'retrying'
    when d.status='queued' and d.attempts>0 then 'retrying'
    else d.status end,
    (i.cancelled_at is null and i.consumed_at is null
      and private.can_cancel_staff_invitation(i) and private.invitation_issuer_valid(i)) is true
  from private.staff_invitation_lifecycle(wid) visible
  join private.workspace_invites i on i.invitation_id=visible.invitation_id
  left join private.staff_invitation_deliveries d on d.invitation_id=i.invitation_id and d.version_digest=i.digest
  order by visible.updated_at desc,visible.invitation_id
$$;
create function public.staff_invitation_delivery_lifecycle(wid uuid)
returns table(workspace_id uuid,workspace_name text,email text,display_name text,member_role text,department_code text,
  status text,updated_at timestamptz,expires_at timestamptz,reports_to uuid,supervisor_name text,can_cancel boolean,
  inviter_name text,invitation_id uuid,delivery_status text,can_resend boolean)
language sql stable security invoker set search_path='' as $$
  select * from private.staff_invitation_delivery_lifecycle(wid)
$$;
revoke all on function private.staff_invitation_delivery_lifecycle(uuid),public.staff_invitation_delivery_lifecycle(uuid)
  from public,anon,authenticated,service_role;
grant execute on function private.staff_invitation_delivery_lifecycle(uuid),public.staff_invitation_delivery_lifecycle(uuid)
  to authenticated;

notify pgrst,'reload schema';
