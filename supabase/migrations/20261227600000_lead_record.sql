-- Phase 5: the lead record.
-- 1. A lead has a version, so a save from an old window is refused instead of undoing someone's work.
-- 2. One save can hold the result, the stage, the note, the next follow-up and the old follow-ups it completes.
-- 3. A file can belong to a lead and follows the lead's rule.
-- 4. The record lists every owner, every source and the files.
set local lock_timeout='4s';

create function pg_temp.patch(fn regprocedure,before_text text,after_text text) returns void language plpgsql as $$
declare body text:=pg_get_functiondef(fn);
begin
  if (length(body)-length(replace(body,before_text,'')))/length(before_text)<>1 then raise exception '% changed near: %',fn,left(before_text,80); end if;
  execute replace(body,before_text,after_text);
end $$;

-- 1. Every change to a lead raises its version. A save that names the version it opened is checked under the same locks as the change itself.
alter table public.crm_lead_records add column version integer not null default 1;
create function private.count_lead_version() returns trigger language plpgsql set search_path='' as $$
begin new.version:=old.version+1; return new; end $$;
create trigger count_lead_version before update on public.crm_lead_records for each row execute function private.count_lead_version();

select pg_temp.patch('private.crm_command(uuid,uuid,jsonb)',$q$  if cmd->>'kind' in ('qualify','approve') then
$q$,$q$  if cmd ? 'seen' and not exists(select from private.crm_requests r where r.workspace_id=wid and r.actor=auth.uid() and r.token=$2) then
    perform pg_advisory_xact_lock(hashtextextended(wid::text,42));
    perform pg_advisory_xact_lock_shared(hashtextextended(wid::text,310));
    perform from public.crm_lead_records l where l.workspace_id=wid and l.id=(cmd->>'id')::uuid and l.version<>(cmd->>'seen')::int
      and private.crm_visible(private.crm_context(wid),auth.uid(),l.owner_id,private.team_name(wid,l.team_id)) for update;
    if found then raise sqlstate 'PT409' using message='This lead changed after you opened it'; end if;
  end if;
  if cmd->>'kind' in ('qualify','approve') then
$q$);

-- 2. Completes the follow-ups that are open on one lead and says how many. Meetings need their own feedback, so they stay.
create function private.crm_finish_followups(wid uuid,lid uuid) returns integer language sql set search_path='' as $$
  with done as (update private.crm_tasks set state='done' where workspace_id=wid and lead_id=lid and kind='followup' and state='scheduled' returning 1)
  select nullif(count(*),0)::int from done
$$;
do $$ declare fn regprocedure:='private.crm_journey_command(uuid,uuid,jsonb)'; begin
  perform pg_temp.patch(fn,$q$  if op='move' or (op='call' and nullif(cmd->>'stage','') is not null)$q$,$q$  if cmd->'finish'='true' and op in ('call','note','move','followup','meeting') then
    w.event:=w.event||jsonb_build_object('completed',private.crm_finish_followups(wid,(w.lead).id)); end if;
  if op='move' or (op in ('call','followup','meeting') and nullif(cmd->>'stage','') is not null)$q$);
  -- A stage chosen with a follow-up or a meeting counts as a move, so the lead keeps that stage when it qualifies.
  perform pg_temp.patch(fn,'private.crm_save_change(w,op)',$q$private.crm_save_change(w,case when op in ('followup','meeting') and nullif(cmd->>'stage','') is not null then 'move' else op end)$q$);
end $$;
select pg_temp.patch('private.crm_routed_command(uuid,uuid,jsonb)',$q$'accept','move','call')$q$,$q$'accept','move','call','followup','meeting')$q$);
do $$ declare fn regprocedure:='private.crm_before_meeting_command(uuid,uuid,jsonb)'; begin
  perform pg_temp.patch(fn,'stamp timestamptz; actor_id uuid','stamp timestamptz; completed integer; actor_id uuid');
  perform pg_temp.patch(fn,$q$  if outcome='Follow-up scheduled' or lower($q$,$q$  if cmd->'finish'='true' then completed:=private.crm_finish_followups(wid,lid); end if;
  if outcome='Follow-up scheduled' or lower($q$);
  perform pg_temp.patch(fn,$q$'next',next_step,'due',due_at)$q$,$q$'next',next_step,'due',due_at,'completed',completed)$q$);
  perform pg_temp.patch(fn,$q$    where workspace_id=wid and lead_id=lid;
  return result;
end $q$,$q$    where workspace_id=wid and lead_id=lid;
  if nullif(cmd->>'stage','') is not null then
    perform private.crm_routed_command(wid,gen_random_uuid(),jsonb_build_object('kind','move','id',lid,'stage',cmd->>'stage','reason',cmd->>'reason'));
  end if;
  return result;
end $q$);
end $$;

-- 3. The Files page, its functions and its notices keep to the workspace's own files. A lead's files are reached only through crm_file.
alter table public.workspace_assets add column lead_id uuid,
  add constraint workspace_assets_lead_fkey foreign key(workspace_id,lead_id) references public.crm_lead_records(workspace_id,id) on delete cascade;
create index workspace_assets_lead on public.workspace_assets(workspace_id,lead_id) where lead_id is not null;
alter policy read_ready_asset on public.workspace_assets using (lead_id is null and private.workspace_role(workspace_id) is not null and state='ready');
select pg_temp.patch('public.finish_workspace_asset(uuid,uuid,boolean)','and id=asset and','and id=asset and lead_id is null and');
select pg_temp.patch('private.remove_workspace_asset(uuid,uuid,uuid)',$q$and a.state='ready' for update$q$,$q$and a.state='ready' and a.lead_id is null for update$q$);
select pg_temp.patch('private.reserve_workspace_asset_replacement(uuid,uuid,uuid,text,text,integer)',$q$and a.state='ready';$q$,$q$and a.state='ready' and a.lead_id is null;$q$);
-- These three follow the Files section. crm_file checks the CRM role instead.
drop trigger enforce_workspace_access_level on public.workspace_assets;
drop trigger guard_member_function on public.workspace_assets;
drop trigger notify_workspace_file on public.workspace_assets;
create trigger enforce_workspace_access_level before insert or update on public.workspace_assets for each row when (new.lead_id is null) execute function private.enforce_workspace_access_level('editor');
create trigger enforce_workspace_access_level_delete before delete on public.workspace_assets for each row when (old.lead_id is null) execute function private.enforce_workspace_access_level('editor');
create trigger guard_member_function before insert or update on public.workspace_assets for each row when (new.lead_id is null) execute function private.guard_member_function();
create trigger guard_member_function_delete before delete on public.workspace_assets for each row when (old.lead_id is null) execute function private.guard_member_function();
create trigger notify_workspace_file after insert or update of object_name,object_revision on public.workspace_assets for each row when (new.lead_id is null) execute function private.capture_portal_notification('file');
create trigger notify_workspace_file_delete after delete on public.workspace_assets for each row when (old.lead_id is null) execute function private.capture_portal_notification('file');

-- One lead file: add, done or failed (the upload), open, remove. Seeing it needs the lead and its contact details. Changing it needs the right to edit the lead.
create function private.crm_file(wid uuid,cmd jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v jsonb:=private.crm_context(wid); perms jsonb:=v->'permissions'; op text:=cmd->>'kind'; actor uuid:=auth.uid();
  f public.workspace_assets; l public.crm_lead_records; leads_team boolean:=coalesce(perms ? 'edit_team',false);
begin
  if op is null or op not in ('add','done','failed','open','remove') then raise check_violation; end if;
  if op<>'add' then
    select * into f from public.workspace_assets where workspace_id=wid and id=(cmd->>'file')::uuid and lead_id is not null
      and state=case when op in ('done','failed') then 'pending' else 'ready' end for update;
    if not found or (op in ('done','failed') and f.created_by is distinct from actor) or (op='remove' and f.created_by is distinct from actor and not leads_team)
      then raise insufficient_privilege; end if;
  end if;
  select * into l from public.crm_lead_records where workspace_id=wid and id=case when op='add' then (cmd->>'lead')::uuid else f.lead_id end and deleted_at is null;
  if not found or (perms ? 'contacts' and private.crm_visible(v,actor,l.owner_id,private.team_name(wid,l.team_id))) is not true
    or (op<>'open' and (perms ? 'edit' and (l.owner_id is not distinct from actor or leads_team)) is not true) then raise insufficient_privilege; end if;
  if op in ('add','open','remove') and not private.consume_budget(actor,wid,case op when 'add' then 'upload' when 'open' then 'download' else 'mutation' end)
    then raise sqlstate 'PT429'; end if;
  if op='open' then return jsonb_build_object('file',coalesce(f.object_revision,f.id),'format',f.file_format); end if;
  if op='add' then
    insert into public.workspace_assets(workspace_id,lead_id,created_by,object_name,file_format,byte_size)
      values(wid,l.id,actor,cmd->>'name',cmd->>'format',(cmd->>'bytes')::int) returning * into f;
  elsif op='remove' then delete from public.workspace_assets where id=f.id;
  else update public.workspace_assets set state=case op when 'done' then 'ready' else 'failed' end where id=f.id;
  end if;
  if op in ('done','remove') then
    insert into private.crm_activity(workspace_id,lead_id,author_id,kind,event)
      values(wid,l.id,actor,case op when 'done' then 'file added' else 'file removed' end,jsonb_build_object('name',f.object_name));
  end if;
  return jsonb_build_object('file',f.id);
end $$;
create function public.crm_file(wid uuid,cmd jsonb) returns jsonb language sql set search_path='' as $$ select private.crm_file(wid,cmd) $$;

-- 4. Only the open record carries these. Lists and exports stay as they are.
create function private.crm_record_more(wid uuid,lead uuid) returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object('version',l.version,'sources',coalesce((select jsonb_agg(jsonb_build_object('source',s.source,'campaign',s.campaign,'form',s.form,
      'page',s.page,'ad',s.ad,'ad_group',s.ad_group,'at',s.received_at,'by',m.display_name) order by s.received_at desc,s.id)
      from private.crm_lead_sources s left join public.workspace_members m on m.workspace_id=wid and m.user_id=s.added_by where s.workspace_id=wid and s.lead_id=lead),'[]'))
    ||case when p ? 'history' then jsonb_build_object('owners',coalesce((select jsonb_agg(jsonb_build_object('name',coalesce(m.display_name,'Former member'),
      'from',o.started_at,'until',o.ended_at,'by',b.display_name,'reason',o.reason) order by o.id desc)
      from private.crm_lead_owners o left join public.workspace_members m on m.workspace_id=wid and m.user_id=o.owner_id
      left join public.workspace_members b on b.workspace_id=wid and b.user_id=o.assigned_by where o.workspace_id=wid and o.lead_id=lead),'[]')) else '{}' end
    ||case when p ? 'contacts' then jsonb_build_object('files',coalesce((select jsonb_agg(jsonb_build_object('id',f.id,'name',f.object_name,'bytes',f.byte_size,
      'at',f.created_at,'by',coalesce(m.display_name,'Former member'),'mine',f.created_by=auth.uid()) order by f.created_at desc,f.id)
      from public.workspace_assets f left join public.workspace_members m on m.workspace_id=wid and m.user_id=f.created_by
      where f.workspace_id=wid and f.lead_id=lead and f.state='ready'),'[]')) else '{}' end
  from public.crm_lead_records l,private.crm_context(wid) c,lateral (select c->'permissions') x(p) where l.workspace_id=wid and l.id=lead
$$;
create or replace function private.crm_record(wid uuid,lead uuid,purpose text) returns jsonb language sql stable security definer set search_path='' as $$
  select case when purpose='read' then r||private.crm_record_more(wid,lead) else r end from private.crm_project(wid,auth.uid(),lead,purpose) r
    where auth.jwt()->>'client_id' is null and private.current_account_is_approved()
$$;

revoke all on function private.count_lead_version(),private.crm_finish_followups(uuid,uuid),private.crm_record_more(uuid,uuid),
  private.crm_file(uuid,jsonb),public.crm_file(uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function private.crm_file(uuid,jsonb),public.crm_file(uuid,jsonb) to authenticated;
drop function pg_temp.patch(regprocedure,text,text);
notify pgrst,'reload schema';
