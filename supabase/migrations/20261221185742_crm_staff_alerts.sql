-- External delivery is additive. Derive the inbox and dispatch candidates from live CRM
-- records so a resolved approval, completed contact or reassignment disappears immediately.
set local lock_timeout='3s';

create table private.crm_alert_policy (
  workspace_id uuid primary key references public.workspaces on delete cascade,
  choices text[] not null,
  revision uuid not null default gen_random_uuid(),
  updated timestamptz not null default clock_timestamp()
);
create table private.crm_alert_preferences (
  workspace_id uuid references public.workspaces on delete cascade,
  actor uuid references auth.users on delete cascade,
  choices text[] not null,
  consent boolean not null default false,
  revision uuid not null default gen_random_uuid(),
  updated timestamptz not null default clock_timestamp(),
  primary key(workspace_id,actor)
);
create table private.crm_alert_dispatch (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid, actor uuid, ref text not null, channel text not null,
  device uuid, status text not null default 'sending' check(status in ('sending','accepted','failed')),
  failure text check(failure in ('rejected','unavailable','unconfirmed')),
  sent_at timestamptz not null default clock_timestamp(),
  foreign key(workspace_id,actor) references private.crm_alert_preferences on delete cascade,
  unique(workspace_id,actor,ref,channel)
);
create index crm_alert_device on private.crm_alert_dispatch(device,sent_at) where device is not null;
alter table private.crm_alert_policy enable row level security;
alter table private.crm_alert_preferences enable row level security;
alter table private.crm_alert_dispatch enable row level security;
revoke all on private.crm_alert_policy,private.crm_alert_preferences,private.crm_alert_dispatch
  from public,anon,authenticated,service_role;

create function private.crm_live_alerts(wid uuid, recipient uuid)
returns table(event text,ref text,at_time timestamptz)
language sql stable set search_path='' as $$
  with viewer as materialized (
    select private.crm_for_member(wid,recipient) v,private.crm_routing_config(wid) cfg,
      private.crm_rules(wid) rules from auth.users u
    where u.id=recipient and u.deleted_at is null
  ), work as materialized (
    select j.*,r.notified_at,v.cfg,v.rules from viewer v
    join public.crm_leads l on l.workspace_id=wid and l.owner_id=recipient
    join private.crm_journeys j on j.workspace_id=wid and j.lead_id=l.id
    left join private.crm_routes r on r.workspace_id=wid and r.lead_id=l.id
    where j.closed is null and not j.historical and j.assigned_at is not null
      and private.crm_visible(v.v,recipient,l.owner_id,l.team)
  ), events as (
    select 'assignment' kind,lead_id id,notified_at stamp from work
      where notified_at is not null and attempt is null
    union all
    select d.kind,w.lead_id,private.crm_review_due(w.assigned_at,w.cfg||jsonb_build_object('minutes',d.minutes))
    from work w cross join lateral (values
      ('attempt',w.attempt,w.rules->'attemptMinutes'),
      ('contact',w.connected,w.rules->'contactMinutes')
    ) d(kind,done,minutes) where done is null
    union all
    select case when v.cfg->>'backup'=recipient::text then 'backup' else 'approval' end,q.id,
      case when v.cfg->>'backup'=recipient::text then q.due else q.created end
    from viewer v join private.crm_assignment_reviews q on q.workspace_id=wid
      join public.crm_leads l on l.workspace_id=wid and l.id=q.lead_id
    where v.v->'permissions' ?& array['approve','assign'] and v.v->>'scope' in ('team','workspace')
      and private.crm_visible(v.v,recipient,l.owner_id,l.team)
      and (v.cfg->>'primary' in ('',recipient::text) or v.cfg->>'backup'=recipient::text)
    union all
    select 'summary',recipient,((statement_timestamp() at time zone (cfg->>'zone'))::date +
      (cfg->>'opens')::time) at time zone (cfg->>'zone')
    from viewer where exists(select from work)
  )
  select kind,concat(kind,'/',id,'/',extract(epoch from stamp)),stamp from events
    where stamp<=clock_timestamp()
$$;
revoke all on function private.crm_live_alerts(uuid,uuid) from public,anon,authenticated,service_role;

create function private.crm_staff_alerts(wid uuid,cmd jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v jsonb:=private.crm_context(wid); uid uuid:=auth.uid(); op text:=cmd->>'kind';
  policy private.crm_alert_policy; pref private.crm_alert_preferences;
  choices text[]; consent boolean; counts jsonb; delivery jsonb;
begin
  if v is null or uid is null then raise insufficient_privilege; end if;
  if op<>'read' then perform pg_advisory_xact_lock(hashtextextended('crm-alerts/'||wid,0)); end if;
  select * into policy from private.crm_alert_policy where workspace_id=wid;
  select * into pref from private.crm_alert_preferences where workspace_id=wid and actor=uid;
  if op in ('policy','preferences') then
    if jsonb_typeof(cmd->'choices') is distinct from 'array' or jsonb_array_length(cmd->'choices')>18
      then raise check_violation; end if;
    choices:=array(select distinct value from jsonb_array_elements_text(cmd->'choices'));
    if exists(select from unnest(choices) c where c is null
      or c !~ '^(assignment|approval|backup|attempt|contact|summary)[.](push|email|whatsapp)$')
      then raise check_violation; end if;
    if op='policy' then
      if (v->'permissions' ? 'settings') is not true then raise insufficient_privilege; end if;
      if cmd->>'revision' is distinct from coalesce(policy.revision::text,'initial') then raise sqlstate 'PT409'; end if;
      insert into private.crm_alert_policy(workspace_id,choices) values(wid,choices)
        on conflict(workspace_id) do update set choices=excluded.choices,revision=excluded.revision,updated=excluded.updated
        returning * into policy;
    else
      if cmd->>'revision' is distinct from coalesce(pref.revision::text,'initial') then raise sqlstate 'PT409'; end if;
      consent:=coalesce(cmd->'consent'='true'::jsonb,false);
      if not consent then choices:=array(select c from unnest(choices) c where c not like '%.whatsapp'); end if;
      insert into private.crm_alert_preferences(workspace_id,actor,choices,consent) values(wid,uid,choices,consent)
        on conflict(workspace_id,actor) do update set choices=excluded.choices,consent=excluded.consent,
          revision=excluded.revision,updated=excluded.updated returning * into pref;
    end if;
  elsif op='retry' then
    delete from private.crm_alert_dispatch where workspace_id=wid and actor=uid
      and (status='failed' or (status='sending' and sent_at<clock_timestamp()-interval '5 minutes'));
  elsif op is distinct from 'read' then raise check_violation;
  end if;
  select jsonb_object_agg(event,n) into counts from (
    select event,count(*) n from private.crm_live_alerts(wid,uid) group by event
  ) current_alerts;
  select jsonb_build_object(
    'failed',count(*) filter(where problem is not null),
    'failure',(array_agg(problem order by sent_at desc) filter(where problem is not null))[1],
    'sending',count(*) filter(where status='sending' and problem is null),
    'accepted',max(sent_at) filter(where status='accepted')
  ) into delivery from (
    select status,sent_at,case when status='sending' and sent_at<clock_timestamp()-interval '5 minutes'
      then 'unconfirmed' when status='failed' then failure end problem
    from private.crm_alert_dispatch where workspace_id=wid and actor=uid
      and sent_at>statement_timestamp()-interval '6 hours'
  ) recent;
  return delivery||jsonb_build_object('manage',v->'permissions' ? 'settings','policy',coalesce(policy.choices,'{}'),
    'preferences',coalesce(pref.choices,'{}'),'consent',coalesce(pref.consent,false),
    'revision',coalesce(policy.revision::text,'initial'),'personalRevision',coalesce(pref.revision::text,'initial'),
    'active',coalesce(counts,'{}'));
end $$;

create function public.crm_staff_alerts(wid uuid,cmd jsonb) returns jsonb
language sql security invoker set search_path='' as $$ select private.crm_staff_alerts(wid,cmd) $$;
revoke all on function public.crm_staff_alerts(uuid,jsonb),private.crm_staff_alerts(uuid,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function public.crm_staff_alerts(uuid,jsonb),private.crm_staff_alerts(uuid,jsonb) to authenticated;

-- Bindings contain workspace ids and enabled channels only. WhatsApp entries
-- additionally identify verified employee ids. No phone numbers enter the CRM.
create function public.claim_crm_staff_alert(bindings jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare candidate record; job uuid;
begin
  for candidate in
    select p.workspace_id,p.actor,a.event,a.ref,ch.channel,
      case ch.channel when 'email' then u.email when 'push' then device.endpoint else '' end address,
      case when ch.channel='push' then device.id end device_id
    from private.crm_alert_preferences p
    join private.crm_alert_policy c using(workspace_id)
    join auth.users u on u.id=p.actor and u.deleted_at is null
    join public.workspace_members m on m.workspace_id=p.workspace_id and m.user_id=p.actor
    left join private.portal_notification_channels pc on pc.viewer=p.actor
    left join lateral (
      select d.id,d.endpoint from private.portal_push_devices d join auth.sessions s on s.id=d.session_id
      where d.viewer=p.actor and s.user_id=p.actor and s.oauth_client_id is null
        and (s.not_after is null or s.not_after>clock_timestamp())
      order by d.created_at desc,d.id limit 1
    ) device on true
    cross join lateral private.crm_live_alerts(p.workspace_id,p.actor) a
    cross join lateral (values ('push'),('email'),('whatsapp')) ch(channel)
    where bindings ? p.workspace_id::text and p.choices && c.choices
      and a.at_time>=greatest(p.updated,c.updated,m.joined_at,clock_timestamp()-interval '6 hours')
      and (a.event||'.'||ch.channel)=any(c.choices) and (a.event||'.'||ch.channel)=any(p.choices)
      and (bindings->p.workspace_id::text) ? (case when ch.channel='whatsapp' then 'whatsapp/'||p.actor else ch.channel end)
      and (case ch.channel when 'email' then pc.email_enabled and u.email_confirmed_at is not null and u.email is not null
        when 'push' then pc.push_enabled and device.id is not null else p.consent end)
      and not exists(select from private.crm_alert_dispatch d where d.workspace_id=p.workspace_id and d.actor=p.actor
        and d.ref=a.ref and d.channel=ch.channel)
    order by a.at_time limit 8
  loop
    if not private.consume_budget(candidate.actor,candidate.workspace_id,'queue') then continue; end if;
    insert into private.crm_alert_dispatch(workspace_id,actor,ref,channel,device)
      values(candidate.workspace_id,candidate.actor,candidate.ref,candidate.channel,candidate.device_id)
      on conflict do nothing returning id into job;
    if job is not null then
      return jsonb_build_object('id',job,'wid',candidate.workspace_id,'actor',candidate.actor,'event',candidate.event,
        'channel',candidate.channel,'address',candidate.address);
    end if;
  end loop;
  return null;
end $$;

create function public.complete_crm_staff_alert(job uuid,result text) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  update private.crm_alert_dispatch
  set status=case when result='accepted' then 'accepted' else 'failed' end,
      failure=case when result='failed' then 'unavailable' when result<>'accepted' then result end
  where id=job and status='sending' and result in ('accepted','failed','unavailable','rejected','unconfirmed');
  return found;
end $$;

-- Push uses an empty payload. A signed-in device may consume a recent wake-up
-- once, provided the event still exists and still belongs to this employee.
create function public.crm_staff_push_target(actor uuid,address text) returns uuid
language sql security definer set search_path='' as $$
  update private.crm_alert_dispatch set device=null where id=(
    select d.id from private.crm_alert_dispatch d
    join private.portal_push_devices b on b.id=d.device and b.viewer=d.actor
    join private.crm_alert_preferences p using(workspace_id,actor)
    join private.crm_alert_policy c using(workspace_id)
    join private.crm_live_alerts(d.workspace_id,d.actor) a on a.ref=d.ref
    where d.actor=$1 and b.endpoint=$2 and d.status<>'failed' and d.sent_at>clock_timestamp()-interval '5 minutes'
      and (a.event||'.push')=any(p.choices) and (a.event||'.push')=any(c.choices)
    order by d.sent_at desc limit 1 for update of d skip locked
  ) returning workspace_id
$$;
revoke all on function public.claim_crm_staff_alert(jsonb),public.complete_crm_staff_alert(uuid,text),
  public.crm_staff_push_target(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.claim_crm_staff_alert(jsonb),public.complete_crm_staff_alert(uuid,text),
  public.crm_staff_push_target(uuid,text) to service_role;
