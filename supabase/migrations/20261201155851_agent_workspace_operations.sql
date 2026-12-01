set local lock_timeout='5s';

-- The connector reads bounded projections. Credentials, storage paths and account
-- records are outside the workspace operations interface.
create function private.agent_list_records(wid uuid, record_type text, payload jsonb)
returns jsonb language plpgsql stable set search_path='' as $$
declare
  row_limit int:=coalesce((payload->>'limit')::int,20);
  row_offset int:=coalesce((payload->>'offset')::int,0);
  rid uuid:=(payload->>'record_id')::uuid;
  pid uuid:=(payload->>'project_id')::uuid;
  result jsonb;
begin
  if row_limit not between 1 and 30 or row_offset not between 0 and 10000 then raise check_violation; end if;
  case record_type
  when 'project' then
    select jsonb_agg(to_jsonb(r) order by r.name,r.id) into result from (
      select p.id,p.name,p.brand,p.description from public.projects p
      where p.workspace_id=wid and (rid is null or p.id=rid) order by p.name,p.id limit row_limit offset row_offset
    ) r;
  when 'task' then
    select jsonb_agg(to_jsonb(r) order by r.created_at desc,r.id) into result from (
      select t.id,t.project_id,t.campaign_id,t.signal_id,t.title,t.description,t.assignee,t.status,t.priority,t.due_on,t.created_at,t.review_rating
      from public.tasks t where t.workspace_id=wid and (rid is null or t.id=rid) and (pid is null or t.project_id=pid)
      order by t.created_at desc,t.id limit row_limit offset row_offset
    ) r;
  when 'campaign' then
    select jsonb_agg(to_jsonb(r) order by r.name,r.id) into result from (
      select c.id,c.project_id,c.name,c.objective,c.starts_on,c.ends_on,c.status,c.ai_category from public.campaigns c
      where c.workspace_id=wid and (rid is null or c.id=rid) and (pid is null or c.project_id=pid)
      order by c.name,c.id limit row_limit offset row_offset
    ) r;
  when 'source' then
    select jsonb_agg(to_jsonb(r) order by r.name,r.id) into result from (
      select s.id,s.project_id,s.name,s.platform,s.provider,s.reference,s.listening_purpose,s.brand_name,s.eligibility,s.last_success_at
      from public.sources s where s.workspace_id=wid and (rid is null or s.id=rid) and (pid is null or s.project_id=pid)
      order by s.name,s.id limit row_limit offset row_offset
    ) r;
  when 'signal' then
    select jsonb_agg(to_jsonb(r) order by r.observed_at desc,r.id) into result from (
      select s.id,s.project_id,s.source_id,s.parent_signal_id,s.evidence_kind,s.post_category,
        left(s.content,case when rid is null then 2000 else 10000 end) as content,
        s.url,s.published_at,s.observed_at,s.sentiment,s.topic,s.review_status,s.reactions,s.comment_count,s.shares,s.views
      from public.signals s join public.sources src on src.workspace_id=s.workspace_id and src.id=s.source_id
      where s.workspace_id=wid and s.dismissed_at is null and src.eligibility='approved'
        and (s.competitor_dismissed_at is null or src.listening_purpose<>'competitor' or s.evidence_kind<>'post')
        and (rid is null or s.id=rid) and (pid is null or s.project_id=pid)
        and (payload->>'source_id' is null or s.source_id=(payload->>'source_id')::uuid)
        and (payload->>'category' is null or s.post_category=payload->>'category')
      order by s.observed_at desc,s.id limit row_limit offset row_offset
    ) r;
  when 'assignee' then
    select jsonb_agg(to_jsonb(r) order by r.name,r.id) into result from (
      select m.user_id as id,coalesce(nullif(m.display_name,''),nullif(m.job_title,''),m.role) as name,
        m.role,m.department_code
      from public.workspace_members m where m.workspace_id=wid and m.role<>'viewer' and (rid is null or m.user_id=rid)
      order by name,id limit row_limit offset row_offset
    ) r;
  else raise check_violation;
  end case;
  return coalesce(result,'[]'::jsonb);
end $$;

create function private.agent_workspace_operation(resource text,wid uuid,operation text,payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  feature text;
  record_type text:=payload->>'record_type';
  rid uuid;
  pid uuid;
  actor uuid;
  item public.tasks;
  assignee_id uuid;
  new_status text:=payload->>'status';
  score int;
  feedback text;
  label text;
begin
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text)>16000 then raise check_violation; end if;
  feature:=case
    when operation='list_records' then case record_type
      when 'project' then 'projects' when 'task' then 'tasks' when 'assignee' then 'tasks' when 'campaign' then 'campaigns'
      when 'source' then 'listening' when 'signal' then 'listening' end
    when operation in ('create_project','update_project','delete_project') then 'projects'
    when operation in ('create_task','update_task','move_task','review_task','delete_task') then 'tasks'
    when operation in ('create_campaign','update_campaign','set_campaign_status') then 'campaigns'
    when operation in ('create_source','update_source','review_signal','dismiss_signal') then 'listening'
  end;
  if feature is null then raise check_violation; end if;
  actor:=private.require_agent_management(resource,wid,feature);
  if operation='list_records' then return private.agent_list_records(wid,record_type,payload); end if;
  if not private.consume_budget(actor,wid,'mutation') then raise sqlstate 'PT429'; end if;

  rid:=(payload->>'record_id')::uuid;
  pid:=(payload->>'project_id')::uuid;
  if operation not in ('create_project','create_task','create_campaign','create_source') and rid is null then raise check_violation; end if;

  case operation
  when 'create_project' then
    insert into public.projects(workspace_id,name,brand,description)
    values(wid,btrim(payload->>'name'),coalesce(btrim(payload->>'brand'),''),coalesce(btrim(payload->>'description'),''))
    returning id into rid;
  when 'update_project' then
    update public.projects p set name=coalesce(btrim(payload->>'name'),p.name),
      brand=coalesce(btrim(payload->>'brand'),p.brand),description=coalesce(btrim(payload->>'description'),p.description)
    where p.workspace_id=wid and p.id=rid;
    if not found then raise no_data_found; end if;
  when 'delete_project' then
    select p.name into strict label from public.projects p where p.workspace_id=wid and p.id=rid for update;
    if label is distinct from payload->>'confirmation' then raise check_violation; end if;
    if exists(select 1 from public.tasks t where t.workspace_id=wid and t.project_id=rid)
      or exists(select 1 from public.sources s where s.workspace_id=wid and s.project_id=rid)
      or exists(select 1 from public.campaigns c where c.workspace_id=wid and c.project_id=rid) then
      raise foreign_key_violation;
    end if;
    delete from public.projects p where p.workspace_id=wid and p.id=rid;
  when 'create_task' then
    if payload->>'signal_id' is not null and not private.workspace_feature_for(wid,actor,'listening') then raise insufficient_privilege; end if;
    if payload->>'campaign_id' is not null and not private.workspace_feature_for(wid,actor,'campaigns') then raise insufficient_privilege; end if;
    insert into public.tasks(workspace_id,project_id,campaign_id,signal_id,created_by,title,description,priority,due_on,assignee)
    values(wid,pid,(payload->>'campaign_id')::uuid,(payload->>'signal_id')::uuid,actor,btrim(payload->>'title'),
      coalesce(btrim(payload->>'description'),''),coalesce(payload->>'priority','normal'),
      (payload->>'due_on')::date,(payload->>'assignee_id')::uuid) returning id into rid;
  when 'update_task' then
    select * into strict item from public.tasks t where t.workspace_id=wid and t.id=rid for update;
    assignee_id:=case when payload ? 'assignee_id' then (payload->>'assignee_id')::uuid else item.assignee end;
    update public.tasks t set title=coalesce(btrim(payload->>'title'),t.title),
      description=coalesce(btrim(payload->>'description'),t.description),priority=coalesce(payload->>'priority',t.priority),
      due_on=case when payload ? 'due_on' then (payload->>'due_on')::date else t.due_on end,
      assignee=assignee_id,review_rating=case when t.assignee is not distinct from assignee_id then t.review_rating end,
      review_note=case when t.assignee is not distinct from assignee_id then t.review_note end,
      reviewed_at=case when t.assignee is not distinct from assignee_id then t.reviewed_at end
    where t.workspace_id=wid and t.id=rid;
  when 'move_task' then
    select * into strict item from public.tasks t where t.workspace_id=wid and t.id=rid for update;
    if new_status is null or new_status in ('approved','changes') then raise check_violation; end if;
    if new_status<>item.status then
      if not (
        (item.status='backlog' and new_status in ('todo','cancelled')) or
        (item.status='todo' and new_status in ('backlog','doing','cancelled')) or
        (item.status='doing' and new_status in ('todo','review','done','cancelled')) or
        (item.status='review' and new_status='cancelled') or
        (item.status='changes' and new_status in ('doing','review','cancelled')) or
        (item.status='approved' and new_status='done')
      ) then raise sqlstate 'PT409'; end if;
      update public.tasks t set status=new_status where t.workspace_id=wid and t.id=rid;
    end if;
  when 'review_task' then
    select * into strict item from public.tasks t where t.workspace_id=wid and t.id=rid for update;
    if item.assignee is distinct from (payload->>'assignee_id')::uuid then raise sqlstate 'PT409'; end if;
    if item.assignee is null or item.assignee=actor or not exists (
      select 1 from public.workspace_members caller join public.workspace_members target on target.workspace_id=caller.workspace_id
      where caller.workspace_id=wid and caller.user_id=actor and target.user_id=item.assignee
        and private.lower_task_role(caller.role,target.role)
    ) then raise insufficient_privilege; end if;
    score:=(payload->>'rating')::int;
    feedback:=btrim(coalesce(payload->>'feedback',''));
    if new_status is null or new_status not in ('approved','changes') or length(feedback)>1000
      or (new_status='changes' and feedback='') or (new_status='approved' and (score is null or score not between 1 and 5))
      then raise check_violation; end if;
    if item.status not in ('review','approved','done') or (new_status='changes' and item.status='done') then raise sqlstate 'PT409'; end if;
    update public.tasks t set status=case when new_status='changes' then 'changes' when item.status='review' then 'approved' else item.status end,
      review_rating=case when new_status='approved' then score end,review_note=feedback,reviewed_at=statement_timestamp()
    where t.workspace_id=wid and t.id=rid;
  when 'delete_task' then
    select * into strict item from public.tasks t where t.workspace_id=wid and t.id=rid for update;
    if item.title is distinct from payload->>'confirmation' then raise check_violation; end if;
    if exists(select 1 from public.time_entries e where e.workspace_id=wid and e.task_id=rid and e.state in ('running','paused')) then
      raise sqlstate 'PT409';
    end if;
    update public.time_entries e set task_id=null,note=case when btrim(e.note)='' then item.title else e.note end
      where e.workspace_id=wid and e.task_id=rid;
    delete from public.tasks t where t.workspace_id=wid and t.id=rid;
  when 'create_campaign' then
    insert into public.campaigns(workspace_id,project_id,name,objective,starts_on,ends_on)
    values(wid,pid,btrim(payload->>'name'),coalesce(btrim(payload->>'objective'),''),
      (payload->>'starts_on')::date,(payload->>'ends_on')::date) returning id into rid;
  when 'update_campaign' then
    update public.campaigns c set name=coalesce(btrim(payload->>'name'),c.name),
      objective=coalesce(btrim(payload->>'objective'),c.objective),
      starts_on=case when payload ? 'starts_on' then (payload->>'starts_on')::date else c.starts_on end,
      ends_on=case when payload ? 'ends_on' then (payload->>'ends_on')::date else c.ends_on end
    where c.workspace_id=wid and c.id=rid;
    if not found then raise no_data_found; end if;
  when 'set_campaign_status' then
    if new_status is null or new_status not in ('active','finished') then raise check_violation; end if;
    update public.campaigns c set status=new_status where c.workspace_id=wid and c.id=rid
      and (c.status=new_status or c.status='planned' or (c.status='active' and new_status='finished'));
    if not found then raise sqlstate 'PT409'; end if;
  when 'create_source' then
    if coalesce(payload->>'provider','scrapecreators') not in ('scrapecreators','creatorcrawl')
      or payload->>'platform' not in ('instagram','facebook_page','facebook_group','tiktok') then raise check_violation; end if;
    insert into public.sources(workspace_id,project_id,name,platform,reference,provider,listening_purpose,brand_name)
    values(wid,pid,btrim(payload->>'name'),payload->>'platform',btrim(payload->>'reference'),
      coalesce(payload->>'provider','scrapecreators'),coalesce(payload->>'listening_purpose','community'),
      coalesce(btrim(payload->>'brand'),''))
    returning id into rid;
  when 'update_source' then
    perform pg_advisory_xact_lock(hashtextextended(wid::text,17));
    update public.sources s set name=coalesce(btrim(payload->>'name'),s.name),
      listening_purpose=coalesce(payload->>'listening_purpose',s.listening_purpose),
      brand_name=coalesce(btrim(payload->>'brand'),s.brand_name)
    where s.workspace_id=wid and s.id=rid;
    if not found then raise no_data_found; end if;
  when 'review_signal' then
    update public.signals s set review_status=coalesce(payload->>'review_status',s.review_status),
      sentiment=coalesce(payload->>'sentiment',s.sentiment)
    where s.workspace_id=wid and s.id=rid and s.dismissed_at is null;
    if not found then raise no_data_found; end if;
  when 'dismiss_signal' then
    if payload->'confirm' is distinct from 'true'::jsonb then raise check_violation; end if;
    update public.signals s set dismissed_at=coalesce(s.dismissed_at,statement_timestamp())
    where s.workspace_id=wid and s.id=rid;
    if not found then raise no_data_found; end if;
  end case;
  return jsonb_build_object('id',rid);
end $$;

create function public.agent_workspace_operation(resource text,wid uuid,operation text,payload jsonb)
returns jsonb language sql security invoker set search_path='' as $$
  select private.agent_workspace_operation(resource,wid,operation,payload)
$$;
revoke all on function private.agent_list_records(uuid,text,jsonb),
  private.agent_workspace_operation(text,uuid,text,jsonb),public.agent_workspace_operation(text,uuid,text,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function private.agent_workspace_operation(text,uuid,text,jsonb),public.agent_workspace_operation(text,uuid,text,jsonb)
  to authenticated;

notify pgrst,'reload schema';
