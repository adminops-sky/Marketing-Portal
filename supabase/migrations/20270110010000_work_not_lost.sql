-- Three places where work was lost or put in the wrong place.
-- 1. Hours count on the day an entry starts, so a timer goes on in a new entry on a later day. A corrected note keeps the hours.
-- 2. What somebody types for a known person is kept: in the history of the lead it joins, and for whoever decides about it.
-- 3. A collection that has to wait for another one is taken by the scheduler.
set local lock_timeout='4s';

create or replace function pg_temp.patch(fn regprocedure,before_text text,after_text text) returns void language plpgsql as $$
declare body text:=pg_get_functiondef(fn);
begin
  if (length(body)-length(replace(body,before_text,'')))/length(before_text)<>1 then raise exception '% changed near: %',fn,left(before_text,80); end if;
  execute replace(body,before_text,after_text);
end $$;

-- 1.
select pg_temp.patch('private.change_live_timer(uuid,text,uuid,uuid,text,text,uuid)',$q$resumed boolean := false;$q$,
  $q$resumed boolean := false; today date:=(clock_timestamp() at time zone 'Africa/Cairo')::date;$q$);
select pg_temp.patch('private.change_live_timer(uuid,text,uuid,uuid,text,text,uuid)',$q$    if not found then raise foreign_key_violation using message='Select a visible task from this workspace'; end if;$q$,
  $q$    if not found then raise foreign_key_violation using message='Select a visible task from this workspace'; end if;
    stamp:=clock_timestamp();
    -- Hours count on the day their entry starts, and an entry has one note and one work type. An active timer that does not fit is saved,
    -- and the new time gets its own entry. A timer that runs past midnight stays one entry.
    update public.time_entries e set state='stopped',resumed_at=null,ended_at=stamp,
        elapsed_seconds=e.elapsed_seconds+coalesce(greatest(0,floor(extract(epoch from stamp-e.resumed_at)))::int,0)
      where e.workspace_id=wid and e.user_id=actor and e.task_id=tid and e.state in ('running','paused')
        and not (e.entry_kind=kind and coalesce(entry_note,'') in ('',e.note)
          and (e.state='running' or (e.started_at at time zone 'Africa/Cairo')::date=today));$q$);
select pg_temp.patch('private.change_live_timer(uuid,text,uuid,uuid,text,text,uuid)',$q$          and e.state='stopped' and e.review_status='pending' and e.entry_source='timer'$q$,
  $q$          and e.state='stopped' and e.review_status='pending' and e.entry_source='timer'
          and (e.started_at at time zone 'Africa/Cairo')::date=today and e.entry_kind=kind and coalesce(entry_note,'') in ('',e.note)$q$);
select pg_temp.patch('private.change_live_timer(uuid,text,uuid,uuid,text,text,uuid)',$q$      stamp:=clock_timestamp();
      if resumed then$q$,
  $q$      if resumed then$q$);
select pg_temp.patch('private.change_live_timer(uuid,text,uuid,uuid,text,text,uuid)',$q$      raise sqlstate 'PT409' using message='The active timer changed';
    end if;$q$,
  $q$      raise sqlstate 'PT409' using message='The active timer changed';
    end if;
    -- A timer that was paused on an earlier day goes on in an entry of today, with the same checks as a start.
    if command='resume' and entry.task_id is not null and (entry.started_at at time zone 'Africa/Cairo')::date<today then
      return private.change_live_timer(wid,'start',null,entry.task_id,entry.note,entry.entry_kind,null);
    end if;$q$);
select pg_temp.patch('private.log_cairo_time(uuid,uuid,text,text,date,time,time,uuid)',$q$  original public.time_entries;$q$,
  $q$  original public.time_entries; kept boolean;$q$);
select pg_temp.patch('private.log_cairo_time(uuid,uuid,text,text,date,time,time,uuid)',$q$  if kind is null or kind not in ('task','meeting') or work_date is null$q$,
  $q$  -- The form sends back the first day with the first start and the last end. Unchanged, they keep the hours, also when the entry ended on another day.
  select * into original from public.time_entries where workspace_id=wid and user_id=actor and id=editing;
  kept:=coalesce(date_trunc('second',original.started_at at time zone 'Africa/Cairo')=work_date+start_local
    and date_trunc('second',original.ended_at at time zone 'Africa/Cairo')::time=end_local,false);
  if kind is null or kind not in ('task','meeting') or work_date is null$q$);
select pg_temp.patch('private.log_cairo_time(uuid,uuid,text,text,date,time,time,uuid)',$q$    or start_local>=end_local or end_local>='24:00'::time$q$,
  $q$    or (start_local>=end_local and not kept) or end_local>='24:00'::time$q$);
select pg_temp.patch('private.log_cairo_time(uuid,uuid,text,text,date,time,time,uuid)',$q$  if starts at time zone 'Africa/Cairo' <> work_date+start_local or ends$q$,
  $q$  if kept then starts:=original.started_at; ends:=original.ended_at;
  elsif starts at time zone 'Africa/Cairo' <> work_date+start_local or ends$q$);
select pg_temp.patch('public.correct_reviewed_time_entry(uuid,uuid,text,text,date,time,time,text)',$q$starts timestamptz; ends timestamptz; overlap_found boolean;$q$,
  $q$starts timestamptz; ends timestamptz; overlap_found boolean; kept boolean;$q$);
select pg_temp.patch('public.correct_reviewed_time_entry(uuid,uuid,text,text,date,time,time,text)',$q$  if kind is null or kind not in ('task','meeting') or work_date is null$q$,
  $q$  -- As in `log_cairo_time`: unchanged times keep the hours.
  kept:=coalesce(date_trunc('second',original.started_at at time zone 'Africa/Cairo')=work_date+start_local
    and date_trunc('second',original.ended_at at time zone 'Africa/Cairo')::time=end_local,false);
  if kind is null or kind not in ('task','meeting') or work_date is null$q$);
select pg_temp.patch('public.correct_reviewed_time_entry(uuid,uuid,text,text,date,time,time,text)',$q$    or start_local>=end_local or end_local>='24:00'::time$q$,
  $q$    or (start_local>=end_local and not kept) or end_local>='24:00'::time$q$);
select pg_temp.patch('public.correct_reviewed_time_entry(uuid,uuid,text,text,date,time,time,text)',$q$  if starts at time zone 'Africa/Cairo'<>work_date+start_local or ends$q$,
  $q$  if kept then starts:=original.started_at; ends:=original.ended_at;
  elsif starts at time zone 'Africa/Cairo'<>work_date+start_local or ends$q$);

-- 2.
select pg_temp.patch('private.crm_intake_command(uuid,uuid,jsonb)',$q$actor uuid:=auth.uid(); seen boolean; client_arg uuid;$q$,
  $q$actor uuid:=auth.uid(); seen boolean; client_arg uuid; rules jsonb; typed jsonb:=coalesce(cmd->'values','{}');$q$);
select pg_temp.patch('private.crm_intake_command(uuid,uuid,jsonb)',$q$    entry:=jsonb_strip_nulls(entry||jsonb_build_object('ref',token,'client',client_arg,'interest',cmd->>'interest','campaign',cmd->>'campaign','form',cmd->>'form','received',now()));$q$,
  $q$    if typed<>'{}' then
      -- Refused like the answers of a new lead. `crm_filter` looks at nothing but what was typed, so a refusal says nothing about the known lead.
      rules:=private.crm_rules(wid);
      if private.crm_filter(rules,v,typed)<>typed then raise insufficient_privilege; end if;
      begin
        perform private.crm_profile(wid,m.lead,v,rules,typed); raise sqlstate 'P1001';
      exception when sqlstate 'P1001' then null; end;
    end if;
    entry:=jsonb_strip_nulls(entry||jsonb_build_object('ref',token,'client',client_arg,'interest',cmd->>'interest','campaign',cmd->>'campaign','form',cmd->>'form','received',now(),'fields',nullif(typed,'{}')));
    if octet_length(entry::text)>32768 then raise check_violation using message='Shorten the answers'; end if;$q$);
select pg_temp.patch('private.crm_ingest_row(uuid,text,text,boolean,jsonb,text,uuid)',$q$outcome text; closed_at timestamptz; deal_arg jsonb; milestone record;$q$,
  $q$outcome text; closed_at timestamptz; deal_arg jsonb; milestone record; typed jsonb; answer record;$q$);
select pg_temp.patch('private.crm_ingest_row(uuid,text,text,boolean,jsonb,text,uuid)',$q$      where value not in ('null'::jsonb,'""'::jsonb);$q$,
  $q$      where value not in ('null'::jsonb,'""'::jsonb);
    typed:=changes;$q$);
select pg_temp.patch('private.crm_ingest_row(uuid,text,text,boolean,jsonb,text,uuid)',$q$          perform private.crm_profile(wid,lid,viewer,cfg,changes);$q$,
  $q$          if asked is null then perform private.crm_profile(wid,lid,viewer,cfg,changes);
          else
            -- These answers were checked when they arrived, so whoever decides needs no right to the fields. A field can have changed since:
            -- an answer that no longer fits stays in the history. A field with a condition comes after the field it asks about.
            for answer in select c.key,c.value from jsonb_each(changes) c join jsonb_array_elements(cfg->'fields') f on f->>'id'=c.key order by f ? 'when' loop
              begin
                perform private.crm_profile(wid,lid,'{"administrator":true,"permissions":["fields_view","fields_edit"]}',cfg,jsonb_build_object(answer.key,answer.value));
              exception when insufficient_privilege or check_violation or data_exception then null; end;
            end loop;
          end if;$q$);
select pg_temp.patch('private.crm_ingest_row(uuid,text,text,boolean,jsonb,text,uuid)',$q$      insert into private.crm_activity(workspace_id,lead_id,author_id,occurred_at,kind,event)
        values(wid,lid,actor,received,case when decision='link' then 'linked inquiry' when hist then 'import' else 'intake' end,$q$,
  $q$      -- With a repeat inquiry the lead and the contact keep what they have. Here is everything that came with it.
      insert into private.crm_activity(workspace_id,lead_id,author_id,occurred_at,kind,field_values,event)
        values(wid,lid,actor,received,case when decision='link' then 'linked inquiry' when hist then 'import' else 'intake' end,
          case when decision is null then '{}' else typed end,$q$);
select pg_temp.patch('private.crm_ingest_row(uuid,text,text,boolean,jsonb,text,uuid)',$q$jsonb_build_object('decision',asked,'name',case when decision='link' then$q$,
  $q$jsonb_build_object('decision',asked,'interest',(select interest_arg from public.crm_lead_records l where decision='link' and l.workspace_id=wid and l.id=lid
            and interest_arg<>'Interest pending' and lower(l.interest)<>lower(interest_arg)),'name',case when decision='link' then$q$);
select pg_temp.patch('private.crm_waiting_matches(uuid,jsonb)',$q$where key in ('ref','name','hidden','interest','campaign','form','note','received')),$q$,
  $q$where key in ('ref','name','hidden','interest','campaign','form','note','received'))||jsonb_build_object('fields',private.crm_filter(private.crm_rules(wid),v,r.input->'fields')),$q$);

-- 3. The turn of the workspace and the state 'queued' already keep a run from starting twice.
select pg_temp.patch('public.hosted_collection_workspaces()',$q$where (r.scheduled or r.approval_triggered) and r.state='queued'$q$,
  $q$where r.state='queued'$q$);
select pg_temp.patch('public.claim_hosted_collection_page(uuid,text,uuid)',$q$where r.workspace_id=wid and (r.scheduled or r.approval_triggered) and r.state='queued'$q$,
  $q$where r.workspace_id=wid and r.state='queued'$q$);
select pg_temp.patch('public.authorize_collection_scheduler(text)',$q$where (scheduled or approval_triggered) and (state='running' and started_at<now()-interval '3 minutes'$q$,
  $q$where (state='running' and started_at<now()-interval '3 minutes'$q$);
