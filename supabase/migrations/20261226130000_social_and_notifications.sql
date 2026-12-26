-- Social connections recover by themselves, repeat messages stay on one lead, and notifications say who did what.
set local lock_timeout='4s';

create function pg_temp.patch(fn regprocedure,before_text text,after_text text) returns void language plpgsql as $$
declare body text:=pg_get_functiondef(fn);
begin
  if strpos(body,before_text)=0 then raise exception '% changed near: %',fn,left(before_text,80); end if;
  execute replace(body,before_text,after_text);
end $$;

-- 1. Background work. Open leads need deadlines and follow-up automation even when no invitation or alert is due.
select pg_temp.patch('private.dispatch_portal_deliveries()',$q$  if not exists(select 1 from private.staff_invitation_deliveries$q$,
  $q$  if not exists(select from private.crm_journeys j where j.closed is null and not j.historical)
    and not exists(select from private.crm_submissions s where s.state='failed' and s.input ? 'fetchFailed')
    and not exists(select 1 from private.staff_invitation_deliveries$q$);
select pg_temp.patch('private.dispatch_portal_deliveries()',$q$origin='https://marketing-portal-brown.vercel.app'$q$,
  $q$origin ~ '^https://[a-z0-9.-]+$'$q$);

create function private.dispatch_social_snapshots() returns void
language plpgsql security definer set search_path='' as $$
declare origin text; credential text;
begin
  if not exists(select from private.social_accounts a where not a.demo and a.due_at<=now())
    and not exists(select from public.pending_meta_snapshots(1)) then return; end if;
  select decrypted_secret into origin from vault.decrypted_secrets where name='jupiter_portal_delivery_origin';
  select decrypted_secret into credential from vault.decrypted_secrets where name='jupiter_meta_snapshot_secret';
  if origin ~ '^https://[a-z0-9.-]+$' and char_length(credential)>=32 then
    perform net.http_post(url:=origin||'/api/internal/meta/snapshots',
      headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||credential),
      body:='{}'::jsonb,timeout_milliseconds:=65000);
  end if;
end $$;
revoke all on function private.dispatch_social_snapshots() from public,anon,authenticated,service_role;
-- Schedule both dispatchers separately after the application worker is configured (see deployment.md).

-- 2. Lead forms Facebook announced but did not hand over are asked for again for three days, waiting longer each time.
create function public.claim_crm_form_retries() returns table(wid uuid,channel text,account text,input jsonb)
language sql security definer set search_path='' as $$
  update private.crm_submissions s set decided_at=now() from (
    select f.id from private.crm_submissions f where f.state='failed' and f.input ? 'fetchFailed' and f.arrived>now()-interval '3 days'
      and coalesce(f.decided_at,f.arrived)+greatest(interval '5 minutes',f.decided_at-f.arrived)<=now()
    order by f.arrived limit 5 for update skip locked) due
  where s.id=due.id returning s.workspace_id,s.channel,s.account,s.input
$$;
revoke all on function public.claim_crm_form_retries() from public,anon,authenticated;
grant execute on function public.claim_crm_form_retries() to service_role;

-- 3. The same sender keeps one open lead. A 'sender' receipt remembers which one.
select pg_temp.patch('private.crm_capture_submission(private.crm_submissions,jsonb,uuid)',$q$        result:='skipped';
      else$q$,$q$        result:='skipped';
      elsif exists(select from private.crm_receipts r join private.crm_journeys j on j.workspace_id=r.workspace_id and j.lead_id=r.lead_id
          join public.crm_leads l on l.workspace_id=r.workspace_id and l.id=r.lead_id
        where r.workspace_id=e.workspace_id and r.source=lower(src) and r.account=e.account and r.ref=author
          and r.record_type='sender' and j.closed is null) then
        select r.lead_id into lid from private.crm_receipts r where r.workspace_id=e.workspace_id and r.source=lower(src)
          and r.account=e.account and r.ref=author and r.record_type='sender';
        insert into private.crm_receipts(workspace_id,source,account,ref,record_type,lead_id)
          values(e.workspace_id,lower(src),e.account,e.ref,'lead',lid);
        insert into private.crm_activity(workspace_id,lead_id,author_id,occurred_at,kind,event)
          values(e.workspace_id,lid,coalesce(actor,e.workspace_id),coalesce(nullif(item->>'received','')::timestamptz,e.arrived),'linked inquiry',
            jsonb_build_object('source',src,'account',e.account,'reference',e.ref,'automated',true,'channel',e.channel));
        result:='updated';
      else$q$);
select pg_temp.patch('private.crm_capture_submission(private.crm_submissions,jsonb,uuid)',$q$          values(e.workspace_id,lower(src),e.account,e.ref,'lead',lid);
        insert into private.crm_activity(workspace_id,lead_id,author_id,occurred_at,kind,event)
          values(e.workspace_id,lid,coalesce(actor,e.workspace_id),received,'intake',$q$,
$q$          values(e.workspace_id,lower(src),e.account,e.ref,'lead',lid),(e.workspace_id,lower(src),e.account,author,'sender',lid)
          on conflict(workspace_id,source,account,ref,record_type) do update set lead_id=excluded.lead_id,dispute_id=null;
        insert into private.crm_activity(workspace_id,lead_id,author_id,occurred_at,kind,event)
          values(e.workspace_id,lid,coalesce(actor,e.workspace_id),received,'intake',$q$);

create function public.social_meta_accounts(wid uuid,actor_id uuid) returns table(provider text,external_id text)
language sql stable security definer set search_path='' as $$
  select a.provider,a.external_id from private.social_accounts a
    where a.workspace_id=wid and not a.demo and a.provider<>'tiktok' and private.social_operator(wid,actor_id)
$$;
revoke all on function public.social_meta_accounts(uuid,uuid) from public,anon,authenticated;
grant execute on function public.social_meta_accounts(uuid,uuid) to service_role;

-- 4. A staff alert the provider was too busy to take is tried again while it is still current.
select pg_temp.patch('public.claim_crm_staff_alert(jsonb)',$q$        and d.ref=a.ref and d.channel=ch.channel)$q$,
  $q$        and d.ref=a.ref and d.channel=ch.channel
        and (d.failure is distinct from 'unavailable' or d.sent_at>clock_timestamp()-interval '10 minutes'))$q$);
select pg_temp.patch('public.claim_crm_staff_alert(jsonb)',$q$      on conflict do nothing returning id into job;$q$,
  $q$      on conflict do nothing returning id into job;
    if job is null then
      update private.crm_alert_dispatch d set status='sending',failure=null,sent_at=clock_timestamp(),device=candidate.device_id
        where d.workspace_id=candidate.workspace_id and d.actor=candidate.actor and d.ref=candidate.ref and d.channel=candidate.channel
          and d.failure='unavailable' and d.sent_at<=clock_timestamp()-interval '10 minutes' returning d.id into job;
    end if;$q$);

-- 5. New notifications. One unread notice per kind is enough for a queue that keeps growing.
create function private.notify_crm_admins(wid uuid,kind text) returns void
language sql security definer set search_path='' as $$
  insert into private.portal_notification_events(workspace_id,area,action,actor_id,subject_id)
  select wid,'crm',kind,auth.uid(),m.user_id from public.workspace_members m
  where m.workspace_id=wid and m.user_id is distinct from auth.uid()
    and not exists(select from private.portal_notification_events e where e.subject_id=m.user_id and e.workspace_id=wid
      and e.area='crm' and e.action=kind and e.happened_at>now()-interval '30 days'
      and not exists(select from private.portal_notification_reads r where r.user_id=m.user_id and r.event_id=e.id))
    and (private.crm_for_member(wid,m.user_id)->>'administrator')::boolean
$$;
create function private.notify_integration(wid uuid,kind text,item uuid) returns void
language sql security definer set search_path='' as $$
  insert into private.portal_notification_events(workspace_id,area,action,resource_id,detail_code)
  select wid,'integration','updated',item,kind where not exists(select from private.portal_notification_events e
    where e.workspace_id=wid and e.area='integration' and e.detail_code=kind and e.resource_id=item and e.happened_at>now()-interval '6 days')
$$;
create function private.capture_waiting_notice() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  case tg_table_name
    when 'crm_disputes' then
      if not new.historical then perform private.notify_crm_admins(new.workspace_id,'duplicate'); end if;
    when 'crm_submissions' then
      -- Deferred: automatic capture moves a submission through 'review' before it becomes a lead.
      if exists(select from private.crm_submissions s where s.id=new.id and s.state in ('review','failed')) then perform private.notify_crm_admins(new.workspace_id,'capture'); end if;
    when 'crm_targets' then
      insert into private.portal_notification_events(workspace_id,area,action,actor_id,subject_id,resource_id,event_day)
        values(new.workspace_id,'crm','target',auth.uid(),new.owner,new.id,new.month);
    when 'crm_lead_records' then
      insert into private.portal_notification_events(workspace_id,area,action,actor_id,subject_id,resource_id)
        select new.workspace_id,'crm','transferred',auth.uid(),old.owner_id,new.id
        where old.owner_id is distinct from auth.uid()
          and exists(select from public.workspace_members m where m.workspace_id=new.workspace_id and m.user_id=old.owner_id);
    when 'social_accounts' then perform private.notify_integration(new.workspace_id,'social_failed',new.id);
    else perform private.notify_integration(new.workspace_id,'social_failed',new.workspace_id);
  end case;
  return null;
end $$;
revoke all on function private.notify_crm_admins(uuid,text),private.notify_integration(uuid,text,uuid),private.capture_waiting_notice()
  from public,anon,authenticated,service_role;
create trigger notice_duplicate after insert on private.crm_disputes for each row execute function private.capture_waiting_notice();
create constraint trigger notice_capture after insert or update of state on private.crm_submissions
  deferrable initially deferred for each row execute function private.capture_waiting_notice();
create trigger notice_target after insert or update of amount on private.crm_targets
  for each row when (new.owner is not null) execute function private.capture_waiting_notice();
create trigger notice_transfer after update of owner_id on public.crm_lead_records
  for each row when (old.owner_id is distinct from new.owner_id and old.owner_id is not null and new.deleted_at is null)
  execute function private.capture_waiting_notice();
create trigger notice_social after update of status on private.social_accounts
  for each row when (new.status='access' and not new.demo) execute function private.capture_waiting_notice();
create trigger notice_portfolio after update of status on public.meta_portfolios
  for each row when (new.status='access') execute function private.capture_waiting_notice();

-- Moving a meeting or follow-up replaces its earlier notification.
create trigger inbox_crm_reschedule after update of due on private.crm_tasks
  for each row when (old.due is distinct from new.due) execute function private.capture_crm_inbox();
select pg_temp.patch('private.capture_crm_inbox()',$q$resource_id,event_day,crm_occurrence)$q$,$q$resource_id,event_day,crm_occurrence,detail_code)$q$);
select pg_temp.patch('private.capture_crm_inbox()',$q$new.lead_id,scheduled,occurrence$q$,
  $q$new.lead_id,scheduled,occurrence,case when tg_op='UPDATE' and tg_table_name='crm_tasks' then kind||'_moved' end$q$);
select pg_temp.patch('private.portal_notification_visible(private.portal_notification_events,uuid,text,boolean,boolean)',
  $q$    if event.action='approval' and not exists($q$,$q$    if event.action in ('duplicate','capture') then
      return (private.crm_for_member(event.workspace_id,viewer)->>'administrator')::boolean is true; end if;
    if event.action in ('target','transferred') then return private.crm_for_member(event.workspace_id,viewer) is not null; end if;
    if event.action in ('meeting','followup') and exists(select from private.portal_notification_events newer
      where newer.area='crm' and newer.workspace_id=event.workspace_id and newer.resource_id=event.resource_id
        and newer.subject_id=viewer and newer.action=event.action and newer.crm_occurrence=event.crm_occurrence and newer.id>event.id)
      then return false; end if;
    if event.action='approval' and not exists($q$);
select pg_temp.patch('private.portal_notification_visible(private.portal_notification_events,uuid,text,boolean,boolean)',
  $q$('google_failed','google_recovered')$q$,$q$('google_failed','google_recovered','social_failed','social_expiring')$q$);
select pg_temp.patch('private.capture_notification_recipients()',
  $q$('google_failed','google_recovered')$q$,$q$('google_failed','google_recovered','social_failed','social_expiring')$q$);
select pg_temp.patch('private.inbox_reminders()',$q$
  insert into private.portal_notification_events(workspace_id,area,action,subject_id,resource_id,detail_code,event_day)
    select t.workspace_id,'time'$q$,$q$
  perform private.notify_integration(c.workspace_id,'social_expiring',c.workspace_id) from private.workspace_meta_credentials c
    where c.user_token_expires_at between now() and now()+interval '7 days';

  insert into private.portal_notification_events(workspace_id,area,action,subject_id,resource_id,detail_code,event_day)
    select t.workspace_id,'time'$q$);

-- 6. The feed names the record and the person behind each change. A previous owner gets no link to the lead.
select pg_temp.patch('private.portal_notification_feed(text,bigint,text,text,timestamptz,timestamptz)',$q$'leadId',l.id$q$,
  $q$'leadId',case when e.action<>'transferred' then l.id end$q$);
select pg_temp.patch('private.portal_notification_feed(text,bigint,text,text,timestamptz,timestamptz)',$q$      'topics',e.topic_labels,$q$,
  $q$      'topics',e.topic_labels,
      'actor',(select coalesce(nullif(m.display_name,''),nullif(left(btrim(u.raw_user_meta_data->>'display_name'),80),''))
        from auth.users u left join public.workspace_members m on m.workspace_id=e.workspace_id and m.user_id=u.id
        where u.id=e.actor_id),
      'record',case e.area
        when 'project' then (select x.name from public.projects x where x.workspace_id=e.workspace_id and x.id=e.resource_id)
        when 'campaign' then (select x.name from public.campaigns x where x.workspace_id=e.workspace_id and x.id=e.resource_id)
        when 'source' then (select x.name from public.sources x where x.workspace_id=e.workspace_id and x.id=e.resource_id)
        when 'report' then (select x.title from public.reports x where x.workspace_id=e.workspace_id and x.id=e.resource_id)
        when 'file' then (select x.object_name from public.workspace_assets x where x.workspace_id=e.workspace_id and x.id=e.resource_id)
        when 'client' then (select x.name from public.time_accounts x where x.workspace_id=e.workspace_id and x.id=e.resource_id)
        when 'invitation' then case when e.invitation_email is distinct from verified_email then e.invitation_email end
        when 'staff' then (select x.display_name from public.workspace_members x where x.workspace_id=e.workspace_id and x.user_id=e.subject_id)
        when 'permissions' then (select x.display_name from public.workspace_members x where x.workspace_id=e.workspace_id and x.user_id=e.subject_id)
        when 'integration' then (select x.display_name from private.social_accounts x where x.workspace_id=e.workspace_id and x.id=e.resource_id)
      end,$q$);
-- The inbox filters by groups of types, and the bell keeps showing recent notifications after they are read.
select pg_temp.patch('private.portal_notification_feed_candidates(uuid,text,boolean,boolean,bigint,text,integer,text,timestamptz,timestamptz)',
  'e.area=area_filter',$q$e.area=any(string_to_array(area_filter,','))$q$);
select pg_temp.patch('private.portal_notification_feed(text,bigint,text,text,timestamptz,timestamptz)',
  $q$case when mode='bell' then 'unread' else read_filter end,$q$,'read_filter,');
drop function pg_temp.patch(regprocedure,text,text);
