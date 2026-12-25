set local lock_timeout='4s';

-- A meeting booked inside its reminder window is eligible from booking time.
-- Existing tasks retain their original window so upgrades never replay old alerts.
alter table private.crm_tasks add column schedule_changed_at timestamptz;
alter table private.crm_tasks alter column schedule_changed_at set default clock_timestamp();
create function private.crm_schedule_changed() returns trigger language plpgsql set search_path='' as $$
begin
  new.schedule_changed_at:=clock_timestamp();
  return new;
end $$;
revoke all on function private.crm_schedule_changed() from public,anon,authenticated,service_role;
create trigger crm_schedule_changed before update of due,ends,state on private.crm_tasks
for each row when ((old.due,old.ends,old.state) is distinct from (new.due,new.ends,new.state))
execute function private.crm_schedule_changed();

alter function private.crm_desk(uuid) rename to crm_channel_desk;
revoke all on function private.crm_channel_desk(uuid) from public,anon,authenticated,service_role;
create function private.crm_desk(wid uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select private.crm_channel_desk(wid)||jsonb_build_object('zone',private.crm_routing_config(wid)->>'zone')
$$;
revoke all on function private.crm_desk(uuid) from public,anon,authenticated,service_role;
grant execute on function private.crm_desk(uuid) to authenticated;

create or replace function private.crm_live_alerts(wid uuid, recipient uuid)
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
    left join private.crm_people p on p.workspace_id=wid and p.id=j.person_id
    left join private.crm_routes r on r.workspace_id=wid and r.lead_id=l.id
    where p.opt_out is not true and j.closed is null and not j.historical and j.assigned_at is not null
      and private.crm_visible(v.v,recipient,l.owner_id,l.team)
  ), events as (
    select 'assignment' kind,lead_id id,notified_at stamp from work
      where notified_at is not null and (attempt is null or notified_at>attempt)
        and (connected is null or notified_at>connected)
        and not exists(select from private.crm_activity a where a.workspace_id=wid and a.lead_id=work.lead_id
          and a.occurred_at>=work.notified_at and (a.kind='call' or
            (a.kind='whatsapp' and a.event->>'outcome' in ('Sent','Reply'))))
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
  ), scheduled as (
    select t.id,t.due,t.ends,t.schedule_changed_at,
      case when t.kind='followup' then 'followup'
        when t.state='held' then 'feedback'
        when t.ends<=statement_timestamp() then 'attendance' else 'meeting' end as kind
    from work w join private.crm_tasks t on t.workspace_id=wid and t.lead_id=w.lead_id
    where (t.state='scheduled' and t.due<=statement_timestamp()+
      case when t.kind='meeting' then interval '15 minutes' else interval '0' end)
      or (t.kind='meeting' and t.state='held')
  )
  select kind,concat(kind,'/',id,'/',extract(epoch from stamp)),stamp from events
    where stamp<=clock_timestamp()
  union all
  -- Device opens and delivery retries recheck this exact occurrence and its current owner.
  select kind,concat(kind,'/',id,'/',extract(epoch from due),'/',extract(epoch from ends)),
    greatest(schedule_changed_at,case kind when 'meeting' then due-interval '15 minutes'
      when 'followup' then due when 'attendance' then ends else due end)
  from scheduled
$$;
revoke all on function private.crm_live_alerts(uuid,uuid) from public,anon,authenticated,service_role;

create or replace function private.crm_staff_alerts(wid uuid,cmd jsonb) returns jsonb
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
    if jsonb_typeof(cmd->'choices') is distinct from 'array' or jsonb_array_length(cmd->'choices')>30
      then raise check_violation; end if;
    choices:=array(select distinct value from jsonb_array_elements_text(cmd->'choices'));
    if exists(select from unnest(choices) c where c is null
      or c !~ '^(assignment|approval|backup|attempt|contact|meeting|followup|attendance|feedback|summary)[.](push|email|whatsapp)$')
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
