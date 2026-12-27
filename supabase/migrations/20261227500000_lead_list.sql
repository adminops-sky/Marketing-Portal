-- Phase 4: the leads list.
-- 1. Rating and tags can be changed, one lead at a time, and each change is in the lead's history.
-- 2. Four new filters: tag, rating, source date, source added by. Deleted leads become a filter of the list.
-- 3. Two small findings of phase 3: the change log has pages, and no role changes without a record.
set local lock_timeout='4s';

create function pg_temp.patch(fn regprocedure,before_text text,after_text text) returns void language plpgsql as $$
declare body text:=pg_get_functiondef(fn);
begin
  if (length(body)-length(replace(body,before_text,'')))/length(before_text)<>1 then raise exception '% changed near: %',fn,left(before_text,80); end if;
  execute replace(body,before_text,after_text);
end $$;

-- 1. Rating and tags follow the rule of every other edit: your own lead, or any lead you see if you lead a team. Closed leads keep them too.
create function private.crm_rate_lead(w private.crm_change,cmd jsonb) returns private.crm_change language plpgsql set search_path='' as $$
begin
  if (cmd->>'rating' in ('','hot','qualified','warm','not_qualified','cold')) is not true then raise check_violation; end if;
  w.event:=jsonb_build_object('previous',(w.lead).rating,'rating',nullif(cmd->>'rating',''));
  w.lead.rating:=nullif(cmd->>'rating','');
  return w;
end $$;

-- Tag names are the workspace's own list. Anyone who may edit the lead uses the names there are, and people who lead a team can add a name.
create function private.crm_tag_lead(w private.crm_change,cmd jsonb) returns private.crm_change language plpgsql set search_path='' as $$
declare
  adds text[]:=array(select distinct btrim(x) from jsonb_array_elements_text(coalesce(cmd->'add','[]')) x where btrim(x)<>'');
  drops text[]:=array(select distinct btrim(x) from jsonb_array_elements_text(coalesce(cmd->'remove','[]')) x where btrim(x)<>'');
begin
  if cardinality(adds)+cardinality(drops) not between 1 and 20 then raise check_violation; end if;
  if exists(select from unnest(adds) a where not exists(select from private.tags t where t.workspace_id=w.wid and lower(t.name)=lower(a))) then
    if not w.viewer->'permissions' ? 'edit_team' then raise check_violation using message='Only people who lead a team can add a new tag. Choose one from the list.'; end if;
    if (select count(*) from private.tags where workspace_id=w.wid)>=500 then raise check_violation using message='This workspace already has 500 tags. Choose one from the list.'; end if;
    insert into private.tags(workspace_id,name) select w.wid,a from unnest(adds) a on conflict do nothing;
  end if;
  delete from private.crm_lead_tags x using private.tags t where x.workspace_id=w.wid and x.lead_id=(w.lead).id and t.workspace_id=w.wid and t.id=x.tag_id
    and lower(t.name) in (select lower(d) from unnest(drops) d);
  insert into private.crm_lead_tags(workspace_id,lead_id,tag_id,added_by) select w.wid,(w.lead).id,t.id,w.actor from private.tags t
    where t.workspace_id=w.wid and lower(t.name) in (select lower(a) from unnest(adds) a) on conflict do nothing;
  if (select count(*) from private.crm_lead_tags where workspace_id=w.wid and lead_id=(w.lead).id)>20 then
    raise check_violation using message='A lead can have up to 20 tags.'; end if;
  w.event:=jsonb_build_object('added',nullif(array_to_string(adds,', '),''),'removed',nullif(array_to_string(drops,', '),''));
  return w;
end $$;

select pg_temp.patch('private.crm_open_lead(private.crm_change,uuid,text)',$q$('note','task','transfer','convert','profile')$q$,$q$('note','task','transfer','convert','profile','rating','tags')$q$);
select pg_temp.patch('private.crm_save_change(private.crm_change,text)','closed=(w.lead).closed,deal=(w.lead).deal','closed=(w.lead).closed,deal=(w.lead).deal,rating=(w.lead).rating');
select pg_temp.patch('private.crm_journey_command(uuid,uuid,jsonb)',$q$    when op='task' then w:=private.crm_finish_task(w,cmd);$q$,$q$    when op='task' then w:=private.crm_finish_task(w,cmd);
    when op='rating' then w:=private.crm_rate_lead(w,cmd);
    when op='tags' then w:=private.crm_tag_lead(w,cmd);$q$);
-- Every list and the open lead show them, with the short number.
select pg_temp.patch('private.crm_project(uuid,uuid,uuid,text)',$q$  return jsonb_set(data,$q$,$q$  data:=data||(select jsonb_build_object('number',l.number,'rating',l.rating,'tags',array(select t.name from private.crm_lead_tags x
      join private.tags t on t.workspace_id=wid and t.id=x.tag_id where x.workspace_id=wid and x.lead_id=l.id order by lower(t.name)))
    from public.crm_lead_records l where l.workspace_id=wid and l.id=lead);
  return jsonb_set(data,$q$);

-- 2. The search function keeps its filters, so saved filters keep working. "as" only says how the page draws the list.
select pg_temp.patch('private.crm_filter_valid(jsonb)',$q$'has','size']$q$,$q$'has','size','tag','rating','sourced','sourced_by','as']$q$);
do $$
declare fn constant regprocedure:='private.crm_find(uuid,text,jsonb,integer)';
begin
  perform pg_temp.patch(fn,'needed jsonb; selected uuid[];','needed jsonb; selected uuid[]; f_tags uuid[]; f_ratings text[]; f_adder text; s_sourced tstzrange; gone boolean;');
  perform pg_temp.patch(fn,'  s_received:=private.crm_span(',$q$  f_ratings:=string_to_array(filter->>'rating',','); f_adder:=filter->>'sourced_by'; s_sourced:=private.crm_span(filter->>'sourced',zone_name);
  if not f_ratings <@ array['hot','qualified','warm','not_qualified','cold','none']
    or f_adder !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then raise check_violation; end if;
  if filter ? 'tag' then f_tags:=array(select id from private.tags t where t.workspace_id=wid and lower(t.name)=any(string_to_array(lower(filter->>'tag'),','))); end if;
  -- Deleted leads have their own right, and only the list shows them.
  gone:=f_state is not distinct from 'deleted';
  if gone and section<>'crmLeads' then raise check_violation; end if;
  if gone and ((v->>'recycle')::boolean or p ? 'delete') is not true then raise insufficient_privilege; end if;
  s_received:=private.crm_span($q$);
  perform pg_temp.patch(fn,$q$f_state not in ('open','won','lost','handoff')$q$,$q$f_state not in ('open','won','lost','handoff','deleted')$q$);
  perform pg_temp.patch(fn,'l.whatsapp_pending_at,l.deal,l.historical
    from','l.whatsapp_pending_at,l.deal,l.historical,l.rating,l.deleted_at
    from');
  perform pg_temp.patch(fn,'where l.workspace_id=wid and l.deleted_at is null and','where l.workspace_id=wid and ((not gone and l.deleted_at is null) or (gone and l.deleted_at is not null and private.crm_can_recycle(v,actor,l.owner_id,t.name))) and');
  perform pg_temp.patch(fn,'select l.id,l.received_at,l.team,l.source,l.interest,l.owner_id,l.pending,j.pipeline','select l.id,l.received_at,l.deleted_at,l.team,l.source,l.interest,l.owner_id,l.pending,j.pipeline');
  perform pg_temp.patch(fn,'select b.id,b.received_at,b.source','select b.id,b.received_at,b.deleted_at,b.source');
  perform pg_temp.patch(fn,'and (f_state is null or coalesce',$q$and (f_ratings is null or coalesce(l.rating,'none')=any(f_ratings))
      and (f_tags is null or exists(select from private.crm_lead_tags x where x.workspace_id=wid and x.lead_id=l.id and x.tag_id=any(f_tags)))
      -- The date and the person are of the same inquiry. Who added it is part of the history.
      and ((s_sourced is null and f_adder is null) or exists(select from private.crm_lead_sources x where x.workspace_id=wid and x.lead_id=l.id
        and (s_sourced is null or s_sourced @> x.received_at) and (f_adder is null or (p ? 'history' and x.added_by::text=f_adder))))
      and (f_state is null or gone or coalesce$q$);
  perform pg_temp.patch(fn,$q$not in ('crmCustomers','crmPipeline','crmCalendar') order by
$q$,$q$not in ('crmCustomers','crmPipeline','crmCalendar') order by
        case when gone and f_sort is null then deleted_at end desc nulls last,
$q$);
  perform pg_temp.patch(fn,$q$    'interests',array($q$,$q$    'tags',array(select name from private.tags t where t.workspace_id=wid and exists(select from private.crm_lead_tags x where x.workspace_id=wid and x.tag_id=t.id) order by lower(name)),
    'interests',array($q$);
  -- The board is a view of the list, so both share the saved filters.
  perform pg_temp.patch(fn,'and page=section)',$q$and page=case section when 'crmPipeline' then 'crmLeads' else section end)$q$);
end $$;
-- The list names the deleted leads of one page, and this gives their rows. 100 ids need more than 4 KB.
select pg_temp.patch('private.crm_recycle(uuid,jsonb)','octet_length(cmd::text)>4096','octet_length(cmd::text)>8192');
select pg_temp.patch('private.crm_recycle(uuid,jsonb)',$q$      where l.workspace_id=wid and (l.deleted_at is not null)=(op='deleted')$q$,
  $q$      where l.workspace_id=wid and (l.deleted_at is not null)=(op='deleted') and (not cmd ? 'ids' or l.id::text in (select jsonb_array_elements_text(cmd->'ids')))$q$);

-- 3. One page of the changes to access and settings, newest first. Four pages carried the latest 100 and only one showed them.
create function private.crm_change_log(wid uuid,page_index integer,page_size integer) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare entries bigint; page_shown bigint;
begin
  if (private.crm_context(wid)->'permissions' ? 'roles') is not true then raise insufficient_privilege; end if;
  if (page_size in (10,30,50,100)) is not true then raise check_violation; end if;
  select count(*) into entries from private.crm_history where workspace_id=wid;
  page_shown:=least(greatest(coalesce(page_index,0),0),greatest(0,(entries-1)/page_size));
  return jsonb_build_object('total',entries,'page',page_shown,'rows',coalesce((select jsonb_agg(to_jsonb(h)-'id' order by h.changed_at desc,h.id desc) from (
    select x.id,x.changed_at,x.actor,x.kind,x.subject,x.before_value,x.after_value from private.crm_history x
    where x.workspace_id=wid order by x.changed_at desc,x.id desc limit page_size offset page_shown*page_size) h),'[]'));
end $$;
create function public.crm_change_log(wid uuid,page_index integer,page_size integer) returns jsonb language sql stable set search_path='' as $$ select private.crm_change_log(wid,page_index,page_size) $$;
select pg_temp.patch('private.crm_settings(uuid)',$q$,
    'history',coalesce((select jsonb_agg(h order by changed_at desc) from (
      select changed_at,actor,kind,subject,before_value,after_value from private.crm_history
      where workspace_id=wid order by changed_at desc limit 100) h),'[]')$q$,'');

-- The portal saves role permissions with save_workspace_builtin_section_access, which keeps a record. The older function stays for its use only.
revoke execute on function public.save_workspace_builtin_permissions(uuid,text,jsonb,boolean),private.save_workspace_builtin_permissions(uuid,text,jsonb,boolean) from public,anon,authenticated;

revoke all on function private.crm_rate_lead(private.crm_change,jsonb),private.crm_tag_lead(private.crm_change,jsonb),
  private.crm_change_log(uuid,integer,integer),public.crm_change_log(uuid,integer,integer) from public,anon,authenticated,service_role;
grant execute on function private.crm_change_log(uuid,integer,integer),public.crm_change_log(uuid,integer,integer) to authenticated;
drop function pg_temp.patch(regprocedure,text,text);
notify pgrst,'reload schema';
