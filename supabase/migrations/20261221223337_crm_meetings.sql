set local lock_timeout='4s';

-- Keep one calendar identity, including when the call handler created the task.
alter table private.crm_tasks
  add column ends timestamptz,
  add column appointment jsonb,
  add constraint crm_meeting_duration check(ends is null or (kind='meeting' and isfinite(ends) and ends>due));
update private.crm_tasks set ends=due+interval '1 hour' where kind='meeting';

-- The earlier projection serializes the task row. Keep personal details out of all
-- restricted projections, and keep in-progress answers out of searches and exports.
alter function private.crm_project(uuid,uuid,uuid,text) rename to crm_before_meetings;
create function private.crm_project(wid uuid,actor uuid,lead uuid,purpose text) returns jsonb
language plpgsql stable set search_path='' as $$
declare data jsonb:=private.crm_before_meetings(wid,actor,lead,purpose);
begin
  if data is null or not data ? 'tasks' then return data; end if;
  return jsonb_set(data,'{tasks}',coalesce((select jsonb_agg(
    case when not data ? 'contact' then t-'appointment'-'note'-'feedback'
      when purpose<>'read' then t #- '{appointment,draft}' else t end order by n)
    from jsonb_array_elements(data->'tasks') with ordinality ff(t,n)),'[]'));
end $$;

create function private.crm_meeting_time(value text,zone_name text) returns timestamptz
language plpgsql stable set search_path='' as $$
declare stamp timestamptz;
begin
  if value ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2})?$' then
    stamp:=value::timestamp at time zone zone_name;
    if stamp at time zone zone_name <> value::timestamp then
      raise check_violation using message='This time does not exist in the workspace time zone';
    end if;
  elsif value ~ '(Z|[+-][0-9]{2}:[0-9]{2})$' then
    stamp:=value::timestamptz;
  end if;
  if stamp is null or not isfinite(stamp) then raise check_violation using message='Enter a valid date and time'; end if;
  return stamp;
end $$;

-- Legacy required questions are keyed by their text. New fields have stable IDs.
create function private.crm_feedback_form(cfg jsonb) returns jsonb
language plpgsql immutable set search_path='' as $$
declare fields jsonb:=cfg->'feedbackFields'; f jsonb;
begin
  if fields is null then
    select coalesce(jsonb_agg(jsonb_build_object('id',q,'label',q,'required',true) order by n),'[]')
      into fields from jsonb_array_elements(cfg->'feedback') with ordinality a(q,n);
  end if;
  if jsonb_typeof(fields) is distinct from 'array' or jsonb_array_length(fields)>100 then
    raise check_violation using message='Use up to 100 feedback fields'; end if;
  for f in select * from jsonb_array_elements(fields) loop
    if (jsonb_typeof(f->'id')='string' and length(trim(f->>'id')) between 1 and 200
      and jsonb_typeof(f->'label')='string' and length(trim(f->>'label')) between 1 and 200
      and jsonb_typeof(f->'required')='boolean') is not true or
      (select count(*) from jsonb_array_elements(fields) x where x->>'id'=f->>'id'
        or lower(trim(x->>'label'))=lower(trim(f->>'label')))<>1 then
      raise check_violation using message='Use a unique label for each feedback field'; end if;
    if f ? 'choices' and (jsonb_typeof(f->'choices')<>'array' or jsonb_array_length(f->'choices') not between 1 and 100
      or exists(select from jsonb_array_elements(f->'choices') x where jsonb_typeof(x)<>'string' or trim(x#>>'{}')='')
      or (select count(distinct x) from jsonb_array_elements(f->'choices') x)<>jsonb_array_length(f->'choices')) then
      raise check_violation using message='Enter distinct choices for each dropdown'; end if;
  end loop;
  return fields;
end $$;

-- Caller holds the workspace routing lock. Check access before reading or mutating
-- any appointment, including a saved draft or the decision about a callback.
create function private.crm_change_meeting(wid uuid,token uuid,cmd jsonb,zone_name text) returns jsonb
language plpgsql set search_path='' as $$
declare
  v jsonb:=private.crm_context(wid); actor_id uuid:=auth.uid(); lid uuid:=(cmd->>'id')::uuid;
  target text:=cmd->>'state'; t private.crm_tasks; details jsonb; fields jsonb; f jsonb; answer text;
  answers jsonb:=cmd->'feedback'; event_data jsonb; callback uuid; callback_at timestamptz; closed boolean;
  result jsonb:=jsonb_build_object('id',lid);
begin
  select j.closed is not null into closed from public.crm_leads l join private.crm_journeys j
    on j.workspace_id=l.workspace_id and j.lead_id=l.id where l.workspace_id=wid and l.id=lid
    and l.owner_id is not null and private.crm_visible(v,actor_id,l.owner_id,l.team)
    and v->'permissions' ?& array['edit','contacts'] and (l.owner_id=actor_id or v->'permissions' ? 'edit_team')
    for update of l,j;
  if not found then raise insufficient_privilege; end if;
  select * into strict t from private.crm_tasks where workspace_id=wid and lead_id=lid
    and id=(cmd->>'task')::uuid and kind='meeting' for update;
  insert into private.crm_requests values(wid,actor_id,token,result);
  details:=coalesce(t.appointment,'{}');
  event_data:=jsonb_build_object('task',t.id,'due',t.due,'ends',t.ends);
  if t.state='scheduled' and target='scheduled' then
    t.due:=private.crm_meeting_time(cmd->>'due',zone_name);
    t.ends:=private.crm_meeting_time(cmd->>'ends',zone_name);
    if t.ends<=t.due then raise check_violation using message='Choose an end after the start'; end if;
    event_data:=jsonb_build_object('task',t.id,'previous',event_data->'due','previousEnd',event_data->'ends','due',t.due,'ends',t.ends);
  elsif t.state='scheduled' and target='cancelled' then
    if coalesce(trim(cmd->>'reason'),'')='' then raise check_violation using message='Enter a cancellation reason'; end if;
    details:=details||jsonb_build_object('reason',cmd->>'reason');
    event_data:=event_data||jsonb_build_object('reason',cmd->>'reason');
  elsif t.state='scheduled' and target in ('held','no-show') then
    if target='held' then
      if details ? 'mode' and coalesce(trim(cmd->>'attended'),'')='' then
        raise check_violation using message='Record who attended'; end if;
      details:=details||jsonb_strip_nulls(jsonb_build_object('attended',cmd->>'attended'));
      event_data:=event_data||jsonb_strip_nulls(jsonb_build_object('attended',cmd->>'attended'));
    end if;
  elsif t.state='held' and target in ('draft','done') then
    fields:=private.crm_feedback_form(private.crm_rules(wid));
    if jsonb_typeof(answers) is distinct from 'object' or exists(select from jsonb_each(answers) a
      where jsonb_typeof(a.value)<>'string' or not exists(select from jsonb_array_elements(fields) x where x->>'id'=a.key))
      then raise check_violation using message='Review the current feedback questions'; end if;
    for f in select * from jsonb_array_elements(fields) loop
      answer:=answers->>(f->>'id');
      if coalesce(answer,'') !~ '[^[:space:]]' then
        if target='done' and (f->>'required')::boolean then
          raise check_violation using message='Complete required feedback fields'; end if;
      elsif f ? 'choices' and not f->'choices' ? answer then
        raise check_violation using message='Choose one of the available answers';
      end if;
    end loop;
    if target='draft' then
      update private.crm_tasks set appointment=details||jsonb_build_object('draft',answers) where workspace_id=wid and id=t.id;
      return result;
    end if;
    t.feedback:=answers;
    details:=(details-'draft')||jsonb_build_object('fields',fields);
    event_data:=event_data||jsonb_build_object('feedback',coalesce((select jsonb_object_agg(x->>'label',answers->(x->>'id'))
      from jsonb_array_elements(fields) x),'{}'));
  elsif t.state in ('done','held','no-show') and target='followup' and not details ? 'followup' then
    if cmd->>'action'='callback' and not closed then
      callback_at:=private.crm_meeting_time(cmd->>'due',zone_name);
      if callback_at<=clock_timestamp() then raise check_violation using message='Choose a future callback time'; end if;
      insert into private.crm_tasks(workspace_id,lead_id,kind,due,note)
        values(wid,lid,'followup',callback_at,coalesce(nullif(trim(cmd->>'note'),''),'Meeting callback')) returning id into callback;
      details:=details||jsonb_build_object('followup',callback);
      event_data:=event_data||jsonb_build_object('callback',callback_at,'followup',callback);
    elsif cmd->>'action'='none' then
      details:=details||'{"followup":"none"}'::jsonb;
      event_data:=event_data||'{"followup":"No further action"}'::jsonb;
    else raise check_violation; end if;
  else raise check_violation using message='This meeting has already changed. Refresh to review it.'; end if;
  update private.crm_tasks set appointment=details,due=t.due,ends=t.ends,feedback=t.feedback,
    state=case when target='followup' then t.state else target end where workspace_id=wid and id=t.id;
  insert into private.crm_activity(workspace_id,lead_id,author_id,credited_to,kind,event)
    values(wid,lid,actor_id,actor_id,'meeting '||case when target='scheduled' then 'rescheduled' else target end,event_data);
  return result;
end $$;

alter function private.crm_command(uuid,uuid,jsonb) rename to crm_before_meeting_command;
create function private.crm_command(wid uuid,token uuid,cmd jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  op text:=cmd->>'kind'; lid uuid:=(cmd->>'id')::uuid; actor_id uuid:=auth.uid(); v jsonb:=private.crm_context(wid);
  zone_name text; result jsonb; task_id uuid; start_at timestamptz; end_at timestamptz;
  host uuid; details jsonb; mode_arg text:=cmd->>'mode'; destination text:=trim(cmd->>'place');
begin
  if v is null or token is null or octet_length(cmd::text)>262144 then raise insufficient_privilege; end if;
  if op='configure' then perform private.crm_feedback_form(cmd->'config'); end if;
  if op not in ('task','meeting','call','followup','whatsapp') then
    return private.crm_before_meeting_command(wid,token,cmd);
  end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,42));
  if exists(select from private.crm_requests r where r.workspace_id=wid and r.actor=actor_id and r.token=$2) then
    return private.crm_before_meeting_command(wid,token,cmd);
  end if;
  zone_name:=private.crm_routing_config(wid)->>'zone';
  if op='task' then
    if exists(select from private.crm_tasks where workspace_id=wid and lead_id=lid and id=(cmd->>'task')::uuid and kind='meeting') then
      return private.crm_change_meeting(wid,token,cmd,zone_name);
    end if;
  end if;
  if op in ('followup','task','whatsapp') or (op='call' and cmd->>'outcome' is distinct from 'Meeting scheduled') then
    -- The earlier task insert also checks the call outcome when choosing a kind.
    if op='followup' then cmd:=cmd-'outcome'; end if;
    if nullif(cmd->>'due','') is not null then
      cmd:=cmd||jsonb_build_object('due',private.crm_meeting_time(cmd->>'due',zone_name));
    end if;
    return private.crm_before_meeting_command(wid,token,cmd);
  end if;
  if not v->'permissions' ? 'contacts' then raise insufficient_privilege; end if;
  start_at:=private.crm_meeting_time(cmd->>'due',zone_name);
  -- Older forms sent absolute times without venue or end, including call bookings.
  if not cmd ?| array['mode','ends','organizer','place','attendees']
      and cmd->>'due' ~ '(Z|[+-][0-9]{2}:[0-9]{2})$' then
    end_at:=start_at+interval '1 hour';
    details:=jsonb_build_object('organizer',actor_id);
  else
    end_at:=private.crm_meeting_time(cmd->>'ends',zone_name);
    host:=(cmd->>'organizer')::uuid;
    if end_at<=start_at then raise check_violation using message='Choose an end after the start'; end if;
    if host is null or (host<>actor_id and (not v->'permissions' ? 'assign' or not exists(
      select from private.crm_staff(wid) s where s.id=host and (v->>'scope'='workspace' or v->'teams' ?| s.teams)
        and private.crm_for_member(wid,s.id)->>'scope' in ('assigned','team','workspace'))))
      then raise insufficient_privilege; end if;
    if (mode_arg in ('online','in-person') and jsonb_typeof(cmd->'place')='string' and length(destination) between 1 and 2048
      and jsonb_typeof(cmd->'attendees')='string' and length(trim(cmd->>'attendees')) between 1 and 500) is not true then
      raise check_violation using message='Enter the attendees and a meeting link or location'; end if;
    if mode_arg='online' and destination !~ '^https://[[:alnum:]][[:alnum:].-]*(:[0-9]+)?(/[^[:space:]]*)?$'
      then raise check_violation using message='Use an HTTPS meeting link'; end if;
    details:=jsonb_build_object('organizer',host,'attendees',trim(cmd->>'attendees'),'mode',mode_arg,'place',destination);
  end if;

  -- Call requirements, contact permissions, timer changes and the insert all stay
  -- in the original transaction. Only the new row lacks its end time.
  result:=private.crm_before_meeting_command(wid,token,cmd||jsonb_build_object('due',start_at));
  update private.crm_tasks set ends=end_at,appointment=details
    where workspace_id=wid and lead_id=lid and kind='meeting' and due=start_at and ends is null
    returning id into strict task_id;
  update private.crm_activity set event=event||details||jsonb_build_object('task',task_id,'ends',end_at)
    where id=(select id from private.crm_activity where workspace_id=wid and lead_id=lid and author_id=actor_id
      and kind=op and not event ? 'task' order by occurred_at desc limit 1);
  return result;
end $$;

revoke all on function private.crm_before_meeting_command(uuid,uuid,jsonb),private.crm_command(uuid,uuid,jsonb),
  private.crm_project(uuid,uuid,uuid,text),private.crm_feedback_form(jsonb),private.crm_meeting_time(text,text),
  private.crm_change_meeting(uuid,uuid,jsonb,text) from public,anon,authenticated,service_role;
grant execute on function private.crm_command(uuid,uuid,jsonb) to authenticated;
