-- Places where two features decided the same thing differently, found by the check of 31 December 2026.
-- 1. A booked meeting is contact, and without a phone number nobody can call, so neither counts as "not called".
-- 2. A lead that waits for an owner can be rated and tagged, and an imported lead reminds and tells its new owner.
-- 3. Whoever may give a person tasks also reads the name of that person.
-- 4. Posts of competitors do not count for an AI assistant, the same as on every page.
-- 5. An inquiry that still waits for a decision keeps the project of its campaign, like a lead.
set local lock_timeout='4s';

create or replace function pg_temp.patch(fn regprocedure,before_text text,after_text text) returns void language plpgsql as $$
declare body text:=pg_get_functiondef(fn);
begin
  if (length(body)-length(replace(body,before_text,'')))/length(before_text)<>1 then raise exception '% changed near: %',fn,left(before_text,80); end if;
  execute replace(body,before_text,after_text);
end $$;

-- 1.
select pg_temp.patch('private.crm_journey_command(uuid,uuid,jsonb)',$q$'due',nullif(cmd->>'due','')::timestamptz);
    when op='task'$q$,$q$'due',nullif(cmd->>'due','')::timestamptz);
      -- The same as the call result "Meeting scheduled": nobody agrees on a meeting without contact.
      if op='meeting' then w.lead.attempt:=coalesce((w.lead).attempt,w.at); w.lead.connected:=coalesce((w.lead).connected,w.at);
        update public.crm_lead_records set last_contact_at=w.at where workspace_id=wid and id=(w.lead).id; end if;
    when op='task'$q$);
-- Meetings from before this release count too.
update public.crm_lead_records l set attempt=coalesce(l.attempt,m.at),connected=m.at,last_contact_at=greatest(l.last_contact_at,m.latest)
  from (select workspace_id,lead_id,min(occurred_at) at,max(occurred_at) latest from private.crm_activity_log where kind in ('meeting','meeting held') group by 1,2) m
  where m.workspace_id=l.workspace_id and m.lead_id=l.id and l.closed is null and not l.historical and l.connected is null;
-- The report gives this first contact to the person who booked.
select pg_temp.patch('private.crm_report(uuid,jsonb,boolean)',$q$a.kind in ('call','whatsapp','qualified',$q$,$q$a.kind in ('call','whatsapp','meeting','qualified',$q$);
select pg_temp.patch('private.crm_report(uuid,jsonb,boolean)',$q$then d.outcome=case when x.first then 'Sent' else 'Reply' end else false end$q$,
  $q$then d.outcome=case when x.first then 'Sent' else 'Reply' end else d.kind='meeting' end$q$);
select pg_temp.patch('private.crm_report(uuid,jsonb,boolean)',$q$from done where kind<>'whatsapp'$q$,$q$from done where kind not in ('whatsapp','meeting')$q$);
select pg_temp.patch('public.process_crm_deadlines()',$q$and not p.opt_out$q$,$q$and not p.opt_out and p.phone<>''$q$);
select pg_temp.patch('private.crm_remind(timestamptz)',$q$and p.id=l.person_id and not p.opt_out
$q$,$q$and p.id=l.person_id and not p.opt_out and p.phone<>''
$q$);
select pg_temp.patch('private.crm_lead_risk(uuid,uuid,jsonb)',$q$l.attempt is null then$q$,$q$l.attempt is null and p.phone<>'' then$q$);
select pg_temp.patch('private.crm_find(uuid,text,jsonb,integer)',$q$and j.attempt is null as needs_attempt$q$,$q$and c.phone<>'' and j.attempt is null as needs_attempt$q$);
select pg_temp.patch('private.crm_find(uuid,text,jsonb,integer)',$q$and j.connected is null as needs_contact$q$,$q$and c.phone<>'' and j.connected is null as needs_contact$q$);
select pg_temp.patch('private.crm_save_profile(private.crm_change,jsonb)',$q$    update private.crm_people set name=$q$,
  $q$    -- The time for the first call starts with the number, for every open lead of this person.
    if (w.person).phone='' and coalesce(cmd->>'phone','')<>'' then
      update public.crm_lead_records set assigned_at=w.at where workspace_id=w.wid and person_id=(w.lead).person_id and assigned_at is not null and attempt is null and closed is null;
      if (w.lead).assigned_at is not null and (w.lead).attempt is null and (w.lead).closed is null then w.lead.assigned_at:=w.at; end if;
    end if;
    update private.crm_people set name=$q$);
-- The number can also come with an inquiry that a manager gives to the contact.
select pg_temp.patch('private.crm_ingest_row(uuid,text,text,boolean,jsonb,text,uuid)',$q$      if opt then update private.crm_people set opt_out=true where workspace_id=wid and id=pid; end if;
$q$,$q$      if opt then update private.crm_people set opt_out=true where workspace_id=wid and id=pid; end if;
      update private.crm_people set phone=phone_arg where workspace_id=wid and id=pid and phone='' and phone_arg<>'';
      if found then update public.crm_lead_records set assigned_at=clock_timestamp()
        where workspace_id=wid and person_id=pid and assigned_at is not null and attempt is null and closed is null; end if;
$q$);
-- A WhatsApp reply from before the number was typed still belongs to the owner of that time.
select pg_temp.patch('private.crm_wa(uuid,jsonb)',$q$and j.assigned_at<=r.happened_at+$q$,
  $q$and least(j.assigned_at,(select o.started_at from private.crm_lead_owners o where o.workspace_id=wid and o.lead_id=l.id and o.ended_at is null))<=r.happened_at+$q$);
select pg_temp.patch('private.crm_wa_apply(private.crm_wa_receipts,uuid,uuid,uuid)',$q$and j.assigned_at<=receipt.happened_at+$q$,
  $q$and least(j.assigned_at,(select o.started_at from private.crm_lead_owners o where o.workspace_id=wid and o.lead_id=l.id and o.ended_at is null))<=receipt.happened_at+$q$);

-- 2.
select pg_temp.patch('private.crm_routed_command(uuid,uuid,jsonb)',$q$('create','configure','profile','note') and$q$,$q$('create','configure','profile','note','rating','tags','task') and$q$);
-- A rule can ask for the rating, and a request is decided only with the current rules. With an owner the request stays the same, so that a call still ends it.
select pg_temp.patch('private.crm_routed_command(uuid,uuid,jsonb)',$q$  elsif op='transfer' then
    stamp:=clock_timestamp();$q$,$q$  elsif op='rating' and exists(select from public.crm_lead_records where workspace_id=wid and id=lid and owner_id is null) then
    perform private.crm_refresh_reviews(wid,(select person_id from public.crm_lead_records where workspace_id=wid and id=lid));
  elsif op='transfer' then
    stamp:=clock_timestamp();$q$);
-- An imported lead has no row here until somebody gives it away. The row brings the notice.
select pg_temp.patch('private.crm_routed_command(uuid,uuid,jsonb)',$q$    update private.crm_routes set notified_at=stamp where workspace_id=wid and lead_id=lid;$q$,
  $q$    insert into private.crm_routes(workspace_id,lead_id,notified_at) values(wid,lid,stamp)
      on conflict(workspace_id,lead_id) do update set notified_at=excluded.notified_at;$q$);
-- The import itself says nothing, and nobody has to call within a time. What people do with the lead afterwards is said like for every other.
select pg_temp.patch('private.crm_inbox_eligible(uuid,uuid,uuid,text)',$q$ and not j.historical$q$,'');
-- A row of an old file that joins a lead is no new inquiry.
select pg_temp.patch('private.follow_lead_activity()',$q$if new.kind='linked inquiry' then$q$,$q$if new.kind='linked inquiry' and new.event->>'historical' is distinct from 'true' then$q$);
-- The page offers another owner only for a lead that can change hands now.
select pg_temp.patch('private.crm_waiting_matches(uuid,jsonb)',$q$'closed',l.closed,'owner',o.name)$q$,$q$'closed',l.closed,'pending',l.pending,'owner',o.name)$q$);

-- 3.
select pg_temp.patch('public.workspace_people(uuid)',$q$from private.crm_team_people(wid) c
$q$,$q$from private.crm_team_people(wid) c
    union select private.task_assignees(wid)
$q$);

-- 4.
select pg_temp.patch('private.read_agent_workspace(text,uuid,text)',$q$dismissed_at is null and source_id in (select private.sources_for(wid,actor))$q$,
  $q$dismissed_at is null and source_id in (select id from public.sources where id in (select private.sources_for(wid,actor)) and listening_purpose<>'competitor')$q$);
select pg_temp.patch('private.read_agent_workspace(text,uuid,text)',$q$review_status='pending' and source_id in (select private.sources_for(wid,actor))$q$,
  $q$review_status='pending' and source_id in (select id from public.sources where id in (select private.sources_for(wid,actor)) and listening_purpose<>'competitor')$q$);
select pg_temp.patch('public.read_agent_signal_topics(text,uuid)',$q$from public.signals s where s.workspace_id=wid and s.source_id in$q$,
  $q$from public.signals s join public.sources src on src.id=s.source_id and src.listening_purpose<>'competitor' where s.workspace_id=wid and s.source_id in$q$);

-- 5.
select pg_temp.patch('private.delete_workspace_project(uuid,uuid,text)',$q$exists(select 1 from private.crm_lead_sources s where s.workspace_id=wid
          and (s.campaign=$q$,$q$exists(select 1 from (select l.campaign from private.crm_lead_sources l where l.workspace_id=wid
          union all select d.input->>'campaign' from private.crm_disputes d where d.workspace_id=wid and d.decision is null
          union all select e.input->>'campaign' from private.crm_submissions e where e.workspace_id=wid and e.state in ('review','failed')) s
          where (s.campaign=$q$);

notify pgrst,'reload schema';
