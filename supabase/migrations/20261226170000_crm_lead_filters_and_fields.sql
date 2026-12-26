-- Lead filters and lead fields named as in the reference CRM. Adds no table and changes no access rule.
set local lock_timeout='4s';

create function pg_temp.patch(fn regprocedure,before_text text,after_text text) returns void language plpgsql as $$
declare body text:=pg_get_functiondef(fn);
begin
  if strpos(body,before_text)=0 then raise exception '% changed near: %',fn,left(before_text,80); end if;
  execute replace(body,before_text,after_text);
end $$;

-- 1. Lead fields. They are ordinary profile fields, so CRM > Profile fields can rename, restrict or archive them.
create function private.crm_lead_fields() returns jsonb language sql immutable set search_path='' as $$
  select '[
    {"id":"first-name","section":"Lead Information","label":"First Name","type":"text","target":"contact"},
    {"id":"description","section":"Lead Information","label":"Description","type":"text","target":"lead"},
    {"id":"has-whatsapp","section":"Lead Information","label":"Has Whatsapp","type":"checkbox","target":"contact"},
    {"id":"rating","section":"Lead Information","label":"Rating","type":"select","target":"lead",
      "choices":["Hot","Qualified","Warm","Not Qualified","Cold"]},
    {"id":"country","section":"Location Information","label":"Country","type":"text","target":"contact"},
    {"id":"region","section":"Location Information","label":"Region","type":"text","target":"contact"},
    {"id":"city","section":"Location Information","label":"City","type":"text","target":"contact"},
    {"id":"area-place","section":"Location Information","label":"Area Place","type":"text","target":"contact"}]'::jsonb
$$;
revoke all on function private.crm_lead_fields() from public,anon,authenticated,service_role;

-- Workspaces that never published a workflow read these defaults.
select pg_temp.patch('private.crm_rules(uuid)',$q$jsonb_build_object('pipelines',$q$,
  $q$jsonb_build_object('fields',private.crm_lead_fields(),'pipelines',$q$);

-- Published workflows keep every field they have. A field with the same id or name is not added twice.
update private.crm_workflows w
  set config=w.config||jsonb_build_object('revision',gen_random_uuid(),'fields',(w.config->'fields')||added.fields)
  from (select c.workspace_id,(select jsonb_agg(f order by n)
      from jsonb_array_elements(private.crm_lead_fields()) with ordinality as list(f,n)
      where not exists(select from jsonb_array_elements(c.config->'fields') own
        where own->>'id'=f->>'id' or lower(btrim(own->>'label'))=lower(f->>'label'))) fields
    from private.crm_workflows c) added
  where added.workspace_id=w.workspace_id and added.fields is not null
    and jsonb_array_length(w.config->'fields')+jsonb_array_length(added.fields)<=200;

-- 2. Lead filters. "has" is a comma-separated list, and a lead must match every item in it.
select pg_temp.patch('private.crm_filter_valid(jsonb)',$q$'closed','sort']$q$,
  $q$'closed','sort','interest','previous','creator','campaign','from','due','last','feedback','has']$q$);

select pg_temp.patch('private.crm_find(uuid,text,jsonb,integer)',$q$f_reason text;$q$,$q$f_reason text;
  f_interest text; f_previous text; f_creator text; f_campaign text; f_due text; f_from text[]; f_has text[];
  s_last tstzrange; s_feedback tstzrange; after_tomorrow timestamptz:=((now() at time zone zone_name)::date+2)::timestamp at time zone zone_name;$q$);

select pg_temp.patch('private.crm_find(uuid,text,jsonb,integer)',$q$
  f_sort:=filter->>'sort';$q$,$q$
  f_interest:=lower(filter->>'interest'); f_campaign:=lower(filter->>'campaign'); f_due:=filter->>'due';
  f_previous:=filter->>'previous'; f_creator:=filter->>'creator'; f_has:=string_to_array(filter->>'has',',');
  s_last:=private.crm_span(filter->>'last',zone_name); s_feedback:=private.crm_span(filter->>'feedback',zone_name);
  if f_due not in ('late','today','tomorrow','upcoming','completed')
    or f_previous !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' or f_creator !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    or not f_has <@ array['meeting','no_meeting','meeting_scheduled','meeting_done','meeting_canceled','deals','no_deals',
      'late','whatsapp','no_whatsapp','unanswered'] then raise check_violation; end if;
  -- shortcut: history stores the stage name, so moves made before a stage was renamed do not match. Store the id if that matters.
  if filter ? 'from' then
    f_from:=array(select st->>'name' from jsonb_array_elements(rules->'pipelines') pl,jsonb_array_elements(pl->'stages') st
      where st->>'id'=filter->>'from');
  end if;
  f_sort:=filter->>'sort';$q$);

-- Both summaries read nothing unless a filter needs them. Roles that cannot read a lead's history get no answer from it here either.
select pg_temp.patch('private.crm_find(uuid,text,jsonb,integer)',$q$
  with tasks as materialized ($q$,$q$
  with todos as materialized (
    select t.lead_id,bool_or(kind='meeting') meeting,bool_or(kind='meeting' and state='scheduled') scheduled,
      bool_or(kind='meeting' and state in ('held','done')) held,bool_or(kind='meeting' and state='cancelled') canceled,
      bool_or(state='scheduled' and coalesce(ends,due)<=now()) late,
      bool_or(state='scheduled' and due>=today and due<tomorrow) due_today,
      bool_or(state='scheduled' and due>=tomorrow and due<after_tomorrow) due_tomorrow,
      bool_or(state='scheduled' and due>=after_tomorrow) upcoming,bool_or(state in ('held','done')) completed
    from private.crm_tasks t where t.workspace_id=wid and (f_due is not null or f_has is not null) group by 1
  ), history as materialized (
    select a.lead_id,max(occurred_at) filter(where kind not in ('create','import','intake')) last_action,
      bool_or(kind in ('create','import','intake') and author_id::text=f_creator) created,
      bool_or(strpos(lower(event->>'campaign'),f_campaign)>0) campaign,
      bool_or(kind in ('transfer','transfer approved','assignment approved') and event->>'previous'=f_previous) previous,
      bool_or(event->>'from'=any(f_from)) moved,
      bool_or(kind='meeting done' and s_feedback @> occurred_at) feedback,
      bool_or(kind='whatsapp' and event->>'outcome'<>'Failed') whatsapp
    from private.crm_activity_log a where a.workspace_id=wid and p ? 'history' and (f_creator is not null or f_campaign is not null
      or f_previous is not null or f_from is not null or s_last is not null or s_feedback is not null
      or f_has && array['whatsapp','no_whatsapp']) group by 1
  ), tasks as materialized ($q$);

select pg_temp.patch('private.crm_find(uuid,text,jsonb,integer)',$q$
    left join tasks t on t.lead_id=l.id
$q$,$q$
    left join tasks t on t.lead_id=l.id left join todos k on k.lead_id=l.id left join history h on h.lead_id=l.id
    -- Someone who cannot see a deal gets "no deal", the same as on the lead itself.
    cross join lateral (select j.deal->>'value' is not null
      and (p ? 'revenue' or (p ? 'edit' and (l.owner_id=actor or p ? 'edit_team'))) visible) deal
$q$);

select pg_temp.patch('private.crm_find(uuid,text,jsonb,integer)',$q$
      and (s_received is null or s_received @> l.received_at)$q$,$q$
      and (f_interest is null or lower(btrim(l.interest))=f_interest)
      and (f_creator is null or h.created) and (f_previous is null or h.previous)
      -- Leads from connected channels keep their campaign on the routing record instead of in history.
      and (f_campaign is null or h.campaign or (p ? 'history' and exists(select from private.crm_routes r
        where r.workspace_id=wid and r.lead_id=l.id and strpos(lower(r.attribution->>'campaign'),f_campaign)>0)))
      and (f_from is null or h.moved) and (s_last is null or s_last @> h.last_action) and (s_feedback is null or h.feedback)
      and (f_due is null or case f_due when 'late' then k.late when 'today' then k.due_today when 'tomorrow' then k.due_tomorrow
        when 'upcoming' then k.upcoming else k.completed end)
      and (f_has is null or not exists(select from unnest(f_has) flag where (case flag
        when 'meeting' then k.meeting when 'no_meeting' then k.meeting is not true when 'meeting_scheduled' then k.scheduled
        when 'meeting_done' then k.held when 'meeting_canceled' then k.canceled when 'late' then k.late
        when 'deals' then deal.visible when 'no_deals' then deal.visible is not true
        when 'whatsapp' then h.whatsapp when 'no_whatsapp' then h.whatsapp is not true
        when 'unanswered' then j.attempt is not null and j.connected is null end) is not true))
      and (s_received is null or s_received @> l.received_at)$q$);

-- Choices for the Interests filter: the 100 most common among the leads this person can see.
select pg_temp.patch('private.crm_find(uuid,text,jsonb,integer)',$q$
    'views',(select jsonb_build_object('all'$q$,$q$
    'interests',array(select min(btrim(interest)) from visible where btrim(interest)<>'' and interest<>'Interest pending'
      group by lower(btrim(interest)) order by count(*) desc,1 limit 100),
    'views',(select jsonb_build_object('all'$q$);

drop function pg_temp.patch(regprocedure,text,text);
notify pgrst,'reload schema';
