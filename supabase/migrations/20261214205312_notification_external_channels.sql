set local lock_timeout = '5s';

create table private.portal_notification_channels (
  viewer uuid primary key references auth.users(id) on delete cascade,
  email_enabled boolean not null default false,
  push_enabled boolean not null default false
);
create table private.portal_push_devices (
  id uuid primary key default gen_random_uuid(),
  viewer uuid not null references auth.users(id) on delete cascade,
  session_id uuid not null references auth.sessions(id) on delete cascade,
  endpoint text not null unique check (length(endpoint) between 30 and 2048 and endpoint like 'https://%'),
  created_at timestamptz not null default statement_timestamp()
);
create index portal_push_device_viewer on private.portal_push_devices(viewer);
create index portal_push_device_session on private.portal_push_devices(session_id);

create table private.portal_notification_deliveries (
  id uuid primary key default gen_random_uuid(),
  event_id bigint not null,
  viewer uuid not null,
  channel text not null check (channel in ('email','push')),
  destination uuid not null,
  status text not null default 'queued' check (status in ('queued','sending','accepted','failed','expired','cancelled')),
  attempts integer not null default 0 check (attempts between 0 and 5),
  due_at timestamptz default statement_timestamp(),
  lease uuid,
  failure text check (failure in ('rate_limited','transient','permanent','expired','cancelled')),
  foreign key (event_id,viewer) references private.portal_notification_recipients(event_id,user_id) on delete cascade,
  unique (event_id,viewer,channel,destination)
);
create index portal_notification_delivery_due on private.portal_notification_deliveries(channel,due_at,id) where due_at is not null;
alter table private.portal_notification_channels enable row level security;
alter table private.portal_push_devices enable row level security;
alter table private.portal_notification_deliveries enable row level security;
revoke all on private.portal_notification_channels,private.portal_push_devices,private.portal_notification_deliveries
  from public,anon,authenticated,service_role;

create function private.notification_channel_preferences(muted_areas text[],email_choice boolean,push_choice boolean)
returns table(email_enabled boolean,push_enabled boolean)
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid();
begin
  if actor is null or private.oauth_client() is not null or not private.current_account_is_approved()
    then raise insufficient_privilege; end if;
  if email_choice is not null and push_choice is not null then
    perform public.notification_preferences(muted_areas);
    insert into private.portal_notification_channels values(actor,email_choice,push_choice)
    on conflict(viewer) do update set email_enabled=excluded.email_enabled,push_enabled=excluded.push_enabled;
  elsif muted_areas is not null or email_choice is not null or push_choice is not null then raise check_violation;
  end if;
  return query select coalesce(p.email_enabled,false),coalesce(p.push_enabled,false)
    from (select actor as viewer) caller left join private.portal_notification_channels p using(viewer);
end $$;

create function public.notification_channel_preferences(muted_areas text[],email_choice boolean,push_choice boolean)
returns table(email_enabled boolean,push_enabled boolean)
language sql security invoker set search_path='' as $$
  select * from private.notification_channel_preferences(muted_areas,email_choice,push_choice)
$$;

-- The app validates the HTTPS provider URL and supplies a verified session identity.
create function public.portal_push_device(actor uuid,session_key uuid,address text,operation text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if operation not in ('lookup','bind','remove') or operation is null or address is null
    or length(address)>2048 or address not like 'https://%' then raise check_violation; end if;
  if operation='remove' then
    delete from private.portal_push_devices p where p.viewer=actor and p.session_id=session_key and p.endpoint=address;
    return true;
  end if;
  if not private.account_is_approved(actor) or not exists(select 1 from auth.sessions s
    where s.id=session_key and s.user_id=actor and s.oauth_client_id is null and (s.not_after is null or s.not_after>statement_timestamp()))
    or not exists(select 1 from private.portal_notification_channels c where c.viewer=actor and c.push_enabled)
    then return false; end if;
  if operation='lookup' then
    return exists(select 1 from private.portal_push_devices p where p.viewer=actor and p.session_id=session_key and p.endpoint=address);
  end if;
  perform pg_advisory_xact_lock(hashtextextended(actor::text,94));
  if exists(select 1 from private.portal_push_devices p where p.viewer=actor and p.session_id=session_key and p.endpoint=address)
    then return true; end if;
  delete from private.portal_push_devices p using auth.sessions s where p.viewer=actor and s.id=p.session_id and s.not_after<=statement_timestamp();
  if (select count(*) from private.portal_push_devices p where p.viewer=actor)>=10 then return false; end if;
  insert into private.portal_push_devices(viewer,session_id,endpoint) values(actor,session_key,address)
    on conflict(endpoint) do nothing;
  return found;
end $$;

create function private.queue_notification_deliveries()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into private.portal_notification_deliveries(event_id,viewer,channel,destination)
  select r.event_id,r.user_id,d.channel,d.destination
  from new_recipients r join private.portal_notification_events e on e.id=r.event_id
  join private.portal_notification_channels p on p.viewer=r.user_id
  cross join lateral (
    select 'email',r.user_id where p.email_enabled
    union all
    select 'push',device.id from private.portal_push_devices device where p.push_enabled and device.viewer=r.user_id
  ) d(channel,destination)
  where e.area not in ('account','permissions','invitation')
    and e.happened_at>statement_timestamp()-interval '6 hours'
    and not exists(select 1 from private.inbox_preferences m where m.viewer=r.user_id and e.area=any(m.muted))
  on conflict do nothing;
  return null;
end $$;
create trigger queue_notification_deliveries after insert on private.portal_notification_recipients
  referencing new table as new_recipients for each statement execute function private.queue_notification_deliveries();

-- Service workers have no end-user JWT. Evaluate the recorded recipient against
-- current scope directly. Never change the request identity to send a notification.
create function private.notification_delivery_allowed(event_key bigint,actor uuid)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare event private.portal_notification_events; platform boolean; role_name text; feature text;
begin
  select e.* into event from private.portal_notification_events e
    join private.portal_notification_recipients r on r.event_id=e.id and r.user_id=actor
    where e.id=event_key and e.recipient_scoped and e.actor_id is distinct from actor
      and e.happened_at>statement_timestamp()-interval '6 hours'
      and e.area not in ('account','permissions','invitation')
      and not exists(select from private.inbox_preferences p where p.viewer=actor and e.area=any(p.muted))
      and not exists(select from private.portal_notification_reads m where m.user_id=actor and m.event_id=e.id);
  if not found or private.account_is_approved(actor) is not true then return false; end if;
  platform:=private.is_platform_admin_actor(actor);
  if platform then role_name:='owner';
  else
    select m.role into role_name from public.workspace_members m
      where m.workspace_id=event.workspace_id and m.user_id=actor and m.joined_at<=event.happened_at;
  end if;
  if role_name is null then return false; end if;
  if event.area='workspace' then return role_name in ('owner','admin'); end if;
  if event.area='staff' and event.subject_id=actor then return true; end if;
  feature:=case event.area when 'staff' then 'staff' when 'task' then 'tasks' when 'project' then 'projects'
    when 'campaign' then 'campaigns' when 'source' then 'listening' when 'signal' then 'listening'
    when 'collection' then 'listening' when 'report' then 'reports' when 'report_draft' then 'reports'
    when 'file' then 'assets' when 'time' then 'time' when 'client' then 'accounts'
    when 'segmentation' then 'listening' when 'integration' then 'integrations' end;
  if feature is null or private.workspace_feature_for(event.workspace_id,actor,feature) is not true then return false; end if;
  if event.area='staff' or (event.area='integration' and event.detail_code in ('google_failed','google_recovered'))
    then return role_name in ('owner','admin'); end if;
  if event.area='task' then
    return (event.action='removed' and event.subject_id=actor) is true or exists(
      select from public.tasks t where t.workspace_id=event.workspace_id and t.id=event.resource_id
        and (actor in (t.assignee,t.created_by) or platform or (role_name in ('owner','admin','md') and exists(
          select from public.workspace_members m where m.workspace_id=t.workspace_id and m.user_id=t.assignee
            and private.account_is_approved(m.user_id)))));
  end if;
  if event.area='time' then
    if event.action='submitted' and coalesce(event.detail_code,'') not in ('target','shortfall') then
      return actor<>event.subject_id and exists(
        select from public.workspace_members m left join public.workspace_members r
          on r.workspace_id=m.workspace_id and r.user_id=actor
        where m.workspace_id=event.workspace_id and m.user_id=event.subject_id and (platform
          or (r.role in ('owner','md') and m.role='head')
          or (r.role='head' and r.department_code=m.department_code and m.role in ('member','analyst','lead','manager'))));
    end if;
    return event.subject_id=actor;
  end if;
  if event.area='report' and event.action='assigned' then
    return event.subject_id=actor and private.workspace_feature_write_for(event.workspace_id,actor,'reports')
      and private.report_draft_update_allowed(event.workspace_id,actor)
      and exists(select from private.report_review_assignments a where a.workspace_id=event.workspace_id
        and a.report_id=event.resource_id and a.reviewer=actor and a.notification_event_id=event.id);
  end if;
  if event.area='client' then
    return role_name in ('owner','admin','md') or exists(select from public.time_account_assignments a
      where a.workspace_id=event.workspace_id and a.account_id=event.resource_id and a.user_id=actor);
  end if;
  if event.area='collection' then return event.subject_id=actor or role_name in ('owner','admin','md','head','manager','analyst'); end if;
  if event.area='report_draft' then return event.subject_id=actor or role_name in ('owner','admin','md','manager','analyst'); end if;
  if event.area in ('integration','segmentation') then return role_name in ('owner','admin','manager','analyst'); end if;
  return true;
end $$;

create function public.claim_notification_deliveries(enable_email boolean,enable_push boolean)
returns table(id uuid,claim uuid,channel text,address text,attempts integer)
language plpgsql security definer set search_path='' as $$
declare job record; next_claim uuid; next_due timestamptz;
begin
  for job in
    select d.id,d.event_id,d.viewer,d.channel,d.attempts,d.destination,
      lower(u.email) as email, p.endpoint,
      (d.channel='email' and c.email_enabled and u.email_confirmed_at is not null and u.email is not null)
        or (d.channel='push' and c.push_enabled and s.id is not null) as enabled
    from private.portal_notification_deliveries d
    join auth.users u on u.id=d.viewer
    left join private.portal_notification_channels c on c.viewer=d.viewer
    left join private.portal_push_devices p on d.channel='push' and p.id=d.destination and p.viewer=d.viewer
    left join auth.sessions s on s.id=p.session_id and s.user_id=d.viewer and s.oauth_client_id is null
      and (s.not_after is null or s.not_after>statement_timestamp())
    where d.due_at<=statement_timestamp() and ((d.channel='email' and enable_email) or (d.channel='push' and enable_push))
    order by d.due_at,d.id limit 8 for update of d skip locked
  loop
    if job.enabled is not true or private.notification_delivery_allowed(job.event_id,job.viewer) is not true then
      update private.portal_notification_deliveries d set status='cancelled',failure='cancelled',lease=null,due_at=null where d.id=job.id;
    elsif job.attempts>=5 then
      update private.portal_notification_deliveries d set status='failed',failure='transient',lease=null,due_at=null where d.id=job.id;
    elsif not private.consume_budget(job.viewer,case when job.channel='email' then
       '00000000-0000-0000-0000-000000000001'::uuid else '00000000-0000-0000-0000-000000000002'::uuid end,'queue') then
      next_due:=date_trunc('minute',statement_timestamp())+interval '1 minute';
      update private.portal_notification_deliveries d set status='queued',lease=null,due_at=next_due where d.id=job.id;
    else
      next_claim:=gen_random_uuid();
      update private.portal_notification_deliveries d set status='sending',lease=next_claim,
        due_at=statement_timestamp()+interval '2 minutes',attempts=d.attempts+1 where d.id=job.id;
      return query select job.id,next_claim,job.channel,
        case when job.channel='email' then job.email else job.endpoint end,job.attempts+1;
    end if;
  end loop;
end $$;

create function public.complete_notification_delivery(job uuid,claim uuid,result text,delay_seconds integer)
returns boolean language plpgsql security definer set search_path='' as $$
declare device uuid; delivery_channel text; retry_at timestamptz;
begin
  if result is null or result not in ('accepted','rate_limited','transient','permanent','expired','cancelled')
    or (delay_seconds is not null and (delay_seconds not between 60 and 3600 or result not in ('rate_limited','transient')))
    then raise check_violation; end if;
  if delay_seconds is not null then retry_at:=statement_timestamp()+make_interval(secs=>delay_seconds); end if;
  update private.portal_notification_deliveries d set
    status=case when retry_at is not null then 'queued'
      when result in ('accepted','expired','cancelled') then result else 'failed' end,
    due_at=retry_at,lease=null,failure=case when result<>'accepted' then result end
  where d.id=job and d.lease=claim and d.status='sending' and (d.attempts<5 or retry_at is null)
  returning destination,channel into device,delivery_channel;
  if not found then return false; end if;
  if result='expired' and delivery_channel='push' then delete from private.portal_push_devices where id=device; end if;
  return true;
end $$;

create function private.dispatch_portal_deliveries()
returns void language plpgsql security definer set search_path='' as $$
declare origin text; credential text;
begin
  if not exists(select 1 from private.staff_invitation_deliveries where sealed_code is not null and due_at<=statement_timestamp())
    and not exists(select 1 from private.portal_notification_deliveries d
      join private.portal_notification_events e on e.id=d.event_id
      where d.due_at<=statement_timestamp() and e.happened_at>statement_timestamp()-interval '6 hours') then return; end if;
  select decrypted_secret into origin from vault.decrypted_secrets where name='jupiter_portal_delivery_origin';
  select decrypted_secret into credential from vault.decrypted_secrets where name='jupiter_portal_delivery_secret';
  if origin='https://marketing-portal-brown.vercel.app' and char_length(credential)>=32 then
    perform net.http_post(url:=origin||'/api/internal/delivery',
      headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||credential),
      body:='{}'::jsonb,timeout_milliseconds:=65000);
  end if;
end $$;

revoke all on function private.notification_channel_preferences(text[],boolean,boolean),
  public.notification_channel_preferences(text[],boolean,boolean), public.portal_push_device(uuid,uuid,text,text),
  private.queue_notification_deliveries(), private.notification_delivery_allowed(bigint,uuid),
  public.claim_notification_deliveries(boolean,boolean), public.complete_notification_delivery(uuid,uuid,text,integer),
  private.dispatch_portal_deliveries() from public,anon,authenticated,service_role;
grant execute on function private.notification_channel_preferences(text[],boolean,boolean),
  public.notification_channel_preferences(text[],boolean,boolean) to authenticated;
grant execute on function public.portal_push_device(uuid,uuid,text,text),
  public.claim_notification_deliveries(boolean,boolean),public.complete_notification_delivery(uuid,uuid,text,integer) to service_role;

-- Schedule delivery separately after configuring and testing the application worker.
notify pgrst,'reload schema';
