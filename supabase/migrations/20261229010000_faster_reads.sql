-- The notification bell and the lead list do less work for the same answer.
set local lock_timeout='4s';

create or replace function pg_temp.patch(fn regprocedure,before_text text,after_text text) returns void language plpgsql as $$
declare body text:=pg_get_functiondef(fn);
begin
  if (length(body)-length(replace(body,before_text,'')))/length(before_text)<>1 then raise exception '% changed near: %',fn,left(before_text,80); end if;
  execute replace(body,before_text,after_text);
end $$;

-- 1. The bell starts from the events addressed to this person. It used to start from every event of the workspace.
-- portal_notification_visible still decides about each event, and it refuses every event that is in none of the three lists.
create or replace function private.portal_notification_feed_candidates(viewer uuid,verified_email text,approved boolean,platform boolean,max_id bigint,
  read_filter text,max_items integer,area_filter text,start_at timestamptz,end_at timestamptz)
returns setof private.portal_notification_events language sql stable set search_path='' as $$
  with memberships as materialized (
    select m.workspace_id from public.workspace_members m where m.user_id=viewer and not platform
    union all
    select w.id from public.workspaces w where platform
  ), addressed as (
    select r.event_id id from private.portal_notification_recipients r where r.user_id=viewer
    union
    select e.id from private.portal_notification_events e where e.subject_id=viewer
    union
    select e.id from private.portal_notification_events e where e.invitation_email=verified_email
  )
  select (event).* from (
    select e event from addressed a join private.portal_notification_events e on e.id=a.id
    cross join lateral (select e.workspace_id in (select workspace_id from memberships) is true mine) w
    where e.id<=coalesce(max_id,9223372036854775807) and e.happened_at>statement_timestamp()-interval '30 days'
      and (start_at is null or e.happened_at>=start_at) and (end_at is null or e.happened_at<end_at)
      and (area_filter is null or e.area=any(string_to_array(area_filter,',')))
      and (w.mine or (e.area='account' and (e.subject_id=viewer or platform)) or (e.area<>'account' and e.invitation_email=verified_email))
      and ((e.area='account' and not w.mine) or e.topic_labels is null or cardinality(e.topic_labels)>0)
      and (read_filter='all' or (read_filter='read')=exists(select 1 from private.portal_notification_reads r
        where r.user_id=viewer and r.event_id=e.id))
    order by e.id desc offset 0
  ) newest
  where private.portal_notification_visible(event,viewer,verified_email,approved,platform)
  limit max_items
$$;

-- 2. The lead list works out the CRM rights and rules of the person once, not twice more for every lead on the page.
do $$ declare fn regprocedure; name text; body text; begin
  foreach name in array array['crm_base_projection','crm_project_record','crm_before_meetings','crm_project'] loop
    fn:=('private.'||name||'(uuid,uuid,uuid,text)')::regprocedure;
    body:=replace(pg_get_functiondef(fn),'purpose text)','purpose text, known_viewer jsonb DEFAULT NULL, known_rules jsonb DEFAULT NULL)');
    execute 'drop function '||fn;
    execute body;
    execute format('revoke all on function private.%I(uuid,uuid,uuid,text,jsonb,jsonb) from public,anon,authenticated,service_role',name);
  end loop;
  fn:='private.crm_base_projection(uuid,uuid,uuid,text,jsonb,jsonb)';
  perform pg_temp.patch(fn,'viewer jsonb := private.crm_for_member(wid,actor);','viewer jsonb := coalesce(known_viewer,private.crm_for_member(wid,actor));');
  fn:='private.crm_project_record(uuid,uuid,uuid,text,jsonb,jsonb)';
  perform pg_temp.patch(fn,'private.crm_base_projection(wid,actor,lead,purpose)','private.crm_base_projection(wid,actor,lead,purpose,known_viewer)');
  perform pg_temp.patch(fn,'v:=private.crm_for_member(wid,actor);','v:=coalesce(known_viewer,private.crm_for_member(wid,actor));');
  perform pg_temp.patch(fn,'cfg:=private.crm_rules(wid);','cfg:=coalesce(known_rules,private.crm_rules(wid));');
  fn:='private.crm_before_meetings(uuid,uuid,uuid,text,jsonb,jsonb)';
  perform pg_temp.patch(fn,'private.crm_project_record(wid,actor,lead,purpose)','private.crm_project_record(wid,actor,lead,purpose,known_viewer,known_rules)');
  perform pg_temp.patch(fn,'rules:=private.crm_rules(wid);','rules:=coalesce(known_rules,private.crm_rules(wid));');
  fn:='private.crm_project(uuid,uuid,uuid,text,jsonb,jsonb)';
  perform pg_temp.patch(fn,'private.crm_before_meetings(wid,actor,lead,purpose)','private.crm_before_meetings(wid,actor,lead,purpose,known_viewer,known_rules)');
  perform pg_temp.patch('private.crm_sales_projection(uuid,uuid[],boolean)','private.crm_project(wid,auth.uid(),l.id,''search'')','private.crm_project(wid,auth.uid(),l.id,''search'',v,cfg)');
end $$;
