-- Who keeps a lead when a person changes team, is blocked or adds the lead, and four smaller corrections.
set local lock_timeout='4s';

create or replace function pg_temp.patch(fn regprocedure,before_text text,after_text text) returns void language plpgsql as $$
declare body text:=pg_get_functiondef(fn);
begin
  if (length(body)-length(replace(body,before_text,'')))/length(before_text)<>1 then raise exception '% changed near: %',fn,left(before_text,80); end if;
  execute replace(body,before_text,after_text);
end $$;

-- 1. Changing the teams of a person can take their open leads along, in the same step. The portal asks each time.
do $$ declare fn regprocedure; begin
  select oid into strict fn from pg_proc where proname='crm_update' and pronamespace='private'::regnamespace;
  perform pg_temp.patch(fn,$q$      select wid,id,target from private.teams where workspace_id=wid and name=any(groups_arg) on conflict do nothing;$q$,
    $q$      select wid,id,target from private.teams where workspace_id=wid and name=any(groups_arg) on conflict do nothing;
    if change->'move'='true' and cardinality(groups_arg)>0 then
      with moved as (
        update public.crm_lead_records l set team_id=private.team_id(wid,groups_arg[1])
        where l.workspace_id=wid and l.owner_id=target and l.pipeline is not null and l.closed is null and l.deleted_at is null
          and not private.team_name(wid,l.team_id)=any(groups_arg) returning l.id
      ) insert into private.crm_activity(workspace_id,lead_id,author_id,kind,event)
        select wid,id,auth.uid(),'assigned',jsonb_build_object('owner',target,'team',groups_arg[1],'reason','Moved with their owner') from moved;
    end if;$q$);
end $$;

-- 2. Leads go back to the manager also when a person loses the CRM through a section level, a permission group or a role.
create function private.crm_release_member(wid uuid,person uuid) returns void language plpgsql set search_path='' as $$
declare lead record;
begin
  if not exists(select from public.workspaces where id=wid)
    or coalesce(private.crm_for_member(wid,person)->>'scope','none')<>'none' then return; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,42));
  update public.crm_lead_records l set owner_id=null where l.workspace_id=wid and l.owner_id=person
    and (l.deleted_at is not null or exists(select from private.crm_journeys j
      where j.workspace_id=l.workspace_id and j.lead_id=l.id and j.closed is null and j.historical));
  for lead in select l.id,l.team from public.crm_leads l join private.crm_journeys j on j.workspace_id=l.workspace_id and j.lead_id=l.id
    where l.workspace_id=wid and l.owner_id=person and j.closed is null loop
    insert into private.crm_routes(workspace_id,lead_id) values(wid,lead.id) on conflict do nothing;
    delete from private.crm_assignment_reviews where workspace_id=wid and lead_id=lead.id;
    perform private.crm_open_review(wid,lead.id,'Owner left',null,lead.team,null,false);
  end loop;
end $$;
create or replace function private.crm_release_leads() returns trigger language plpgsql security definer set search_path='' as $$
begin
  perform private.crm_release_member(old.workspace_id,old.user_id);
  return null;
end $$;
create function private.crm_release_blocked() returns trigger language plpgsql security definer set search_path='' as $$
declare wid uuid:=coalesce(new.workspace_id,old.workspace_id); done text:=txid_current()||' '||wid; person uuid;
begin
  -- A saved group writes many rows. One look at the end is enough for all of them.
  if current_setting('portal.crm_released',true)=done then return null; end if;
  perform set_config('portal.crm_released',done,true);
  for person in select distinct owner_id from public.crm_lead_records where workspace_id=wid and owner_id is not null loop
    perform private.crm_release_member(wid,person);
  end loop;
  return null;
end $$;
revoke all on function private.crm_release_member(uuid,uuid),private.crm_release_blocked() from public,anon,authenticated,service_role;
-- Deferred: saving a group first deletes its rows and then writes them again. Only the final state counts.
do $$ declare part text; begin
  foreach part in array array['workspace_member_section_levels','workspace_feature_overrides','workspace_member_permission_groups',
    'permission_group_permissions','workspace_builtin_permissions','workspace_custom_roles'] loop
    execute format('create constraint trigger crm_release_blocked after insert or update or delete on private.%I
      deferrable initially deferred for each row execute function private.crm_release_blocked()',part);
  end loop;
end $$;

-- 3. A lead typed by an agent stays with that agent, unless two rules disagree about it.
select pg_temp.patch('private.crm_routed_command(uuid,uuid,jsonb)',$q$if v->'permissions' ? 'assign' then owner_arg:=nullif(cmd->>'owner','')::uuid; end if;$q$,
  $q$if v->'permissions' ? 'assign' then owner_arg:=nullif(cmd->>'owner','')::uuid;
    else select a.id into owner_arg from private.crm_agents(wid) a where a.id=auth.uid() and a.agent
      and (nullif(cmd->>'team','') is null or cmd->>'team'=any(a.teams)); end if;$q$);

-- 4. A team leader is only offered teams that they lead.
do $$ declare fn regprocedure; begin
  select oid into strict fn from pg_proc where proname='crm_sales_projection' and pronamespace='private'::regnamespace;
  perform pg_temp.patch(fn,$q$'teams',s.teams) order by s.name) into staff$q$,
    $q$'teams',case when v->>'scope'='team' then array(select t from unnest(s.teams) t where v->'teams' ? t) else s.teams end) order by s.name) into staff$q$);
end $$;

-- 5. A follow-up cannot be planned in the past. A minute is left for a slow connection. A meeting that took place can still be entered.
select pg_temp.patch('private.crm_plan_next(private.crm_change,jsonb)',$q$if due_at is null or not isfinite(due_at) then raise check_violation; end if;$q$,
  $q$if due_at is null or not isfinite(due_at) then raise check_violation; end if;
  if due_at<clock_timestamp()-interval '1 minute' and cmd->>'kind'<>'meeting' and cmd->>'outcome' is distinct from 'Meeting scheduled' then
    raise check_violation using message='Choose a future time for the follow-up'; end if;$q$);

-- 6. The target of a team counts the teams below it, and says which wins have another currency.
create function private.teams_below(wid uuid,team text) returns text[] language sql stable set search_path='' as $$
  with recursive tree(id,name) as (
    select id,name from private.teams where workspace_id=wid and name=$2
    union select t.id,t.name from tree join private.teams t on t.workspace_id=wid and t.parent_id=tree.id
  ) select coalesce(array_agg(name),array[$2]) from tree
$$;
revoke all on function private.teams_below(uuid,text) from public,anon,authenticated,service_role;
do $$ declare fn regprocedure:='private.crm_targets(uuid,jsonb)'; begin
  perform pg_temp.patch(fn,$q$'[)') span from private.crm_targets t$q$,$q$'[)') span,
        case when t.team is not null then private.teams_below(wid,t.team) end below from private.crm_targets t$q$);
  perform pg_temp.patch(fn,$q$agent=t.owner else team=t.team end$q$,$q$agent=t.owner else team=any(t.below) end$q$);
  perform pg_temp.patch(fn,$q$count(distinct d.item) end,0) actual$q$,$q$count(distinct d.item) end,0) actual,
        (select jsonb_agg(jsonb_build_object('currency',o.currency,'count',o.n) order by o.currency) from (
          select x.currency,count(*) n from done x where t.measure='revenue' and x.measure='won' and x.currency<>t.currency and t.span @> x.stamp
            and case when t.owner is not null then x.agent=t.owner else x.team=any(t.below) end group by x.currency) o) other$q$);
  perform pg_temp.patch(fn,$q$'actual',r.actual,$q$,$q$'actual',r.actual,'other',r.other,$q$);
end $$;

-- 7. The other answers of a Meta form are kept with the lead.
select pg_temp.patch('private.crm_social_receive(uuid,text,text,jsonb)',$q$'optOut','landingPage','fetchFailed')$q$,$q$'optOut','landingPage','fetchFailed','note')$q$);

-- 8. A reminder, a call, an opened WhatsApp chat or a background job no longer refuses a valid save.
-- Every other save of a person counts, also a note, a deal or a meeting, which leave the lead's own columns as they were.
create or replace function private.count_lead_version() returns trigger language plpgsql set search_path='' as $$
declare quiet text[]:='{version,last_contact_at,next_due_at,whatsapp_pending_at,deadline_checked,attempt,connected,assigned_at,released}';
begin
  new.version:=old.version+(new.version<>old.version or to_jsonb(new)-quiet is distinct from to_jsonb(old)-quiet)::int;
  return new;
end $$;
select pg_temp.patch('private.crm_save_change(private.crm_change,text)',$q$rating=(w.lead).rating where$q$,
  $q$rating=(w.lead).rating,version=version+(op not in ('followup','call'))::int where$q$);
select pg_temp.patch('private.crm_change_meeting(uuid,uuid,jsonb,text)',$q$  insert into private.crm_requests values(wid,actor_id,token,result);$q$,
  $q$  insert into private.crm_requests values(wid,actor_id,token,result);
  update public.crm_lead_records set version=version+1 where workspace_id=wid and id=lid;$q$);
