-- The open points of the check of 31 December 2026 that need the database.
-- 1. Time and tasks: nobody loses the timer on a task of a client, and work that nobody has counts on the Overview.
-- 2. Market intelligence: posts without text are skipped, an added topic can be deleted, and Arabic events are recognised.
-- 3. Google: a resource saved for the wrong client can be removed.
-- 4. CRM: follow-ups of large files can be activated, and deal sums stay with those who may see them.
-- 5. Projects: one made by mistake goes together with its campaigns.
-- 6. A new function starts closed for signed-out visitors.
-- 7. Search: a hidden direction mark inside a saved name does not hide it.
set local lock_timeout='4s';

create or replace function pg_temp.patch(fn regprocedure,before_text text,after_text text) returns void language plpgsql as $$
declare body text:=pg_get_functiondef(fn);
begin
  if (length(body)-length(replace(body,before_text,'')))/length(before_text)<>1 then raise exception '% changed near: %',fn,left(before_text,80); end if;
  execute replace(body,before_text,after_text);
end $$;

-- 1.
-- The client that time on a task counts for: its own or the one of its project, only for who works for this client and while it has not ended.
-- Everyone else logs without a client. Nobody loses the timer. It takes the place of project_client, which knew only the project.
create function private.task_client(wid uuid,client uuid,project uuid) returns uuid language sql stable set search_path='' as $$
  select a.id from public.time_accounts a where a.workspace_id=wid and a.archived_at is null
    and a.id=coalesce(client,(select p.client_id from public.projects p where p.workspace_id=wid and p.id=project))
    and a.id in (select c.client_id from private.client_people(wid,auth.uid()) c)
$$;
revoke all on function private.task_client(uuid,uuid,uuid) from public,anon,authenticated,service_role;
select pg_temp.patch('private.change_live_timer(uuid,text,uuid,uuid,text,text,uuid)',$q$coalesce(t.client_account_id,private.project_client(wid,t.project_id))$q$,
  $q$private.task_client(wid,t.client_account_id,t.project_id)$q$);
select pg_temp.patch('public.log_account_cairo_time(uuid,uuid,text,text,date,time,time,uuid,uuid)',$q$coalesce(t.client_account_id,private.project_client(wid,t.project_id))$q$,
  $q$private.task_client(wid,t.client_account_id,t.project_id)$q$);
drop function private.project_client(uuid,uuid);
select pg_temp.patch('private.command_center_analytics_window(uuid,text,date,date)',$q$      select t.*,period_unit='week' or (
        t.created_at >= period_start at time zone 'Africa/Cairo'
        and t.created_at < period_end at time zone 'Africa/Cairo' and t.created_at <= statement_timestamp()) as in_period
      from public.tasks t join roster r on r.id=t.assignee
      where t.workspace_id=wid and t.status<>'cancelled'
$q$,
  $q$      -- Whoever gets these numbers may give out work and reads the tasks that nobody has (`can_see_task`). Such a task counts as open,
      -- late or waiting now, but not among the work of a period, because that belongs to people.
      select t.*,t.assignee is not null and (period_unit='week' or (
        t.created_at >= period_start at time zone 'Africa/Cairo'
        and t.created_at < period_end at time zone 'Africa/Cairo' and t.created_at <= statement_timestamp())) as in_period
      from public.tasks t
      where t.workspace_id=wid and t.status<>'cancelled' and (t.assignee is null or t.assignee in (select id from roster))
$q$);
select pg_temp.patch('private.command_center_analytics_window(uuid,text,date,date)',$q$select distinct t.project_id from visible t$q$,
  $q$select distinct t.project_id from visible t where t.assignee is not null$q$);
select pg_temp.patch('private.task_progress_details(uuid,text,boolean)',$q$        then t.assignee in (select member from roster)$q$,
  $q$        -- Whoever may give out work also reads what nobody has.
        then t.assignee is null or t.assignee in (select member from roster)$q$);

-- 2.
select pg_temp.patch('public.pending_signal_classification(uuid)',$q$and s.sentiment='unclassified' and (s.classification_method is null$q$,
  $q$and s.search_text<>'' and s.sentiment='unclassified' and (s.classification_method is null$q$);
-- A topic that somebody added can be deleted. Posts that have it keep it, as with categories and sentiments.
create function public.delete_signal_topic(wid uuid,topic_name text,expected_phrases jsonb) returns void
language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null or private.oauth_client() is not null
    or private.can_manage_workspace_feature(wid,'listening') is not true or not private.can_open_listening(wid)
    or coalesce(private.workspace_role(wid),'') not in ('owner','admin','manager','analyst') then raise insufficient_privilege; end if;
  if topic_name is null or topic_name in ('safety','delivery','price','service','quality','availability','other') then raise check_violation; end if;
  if not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429'; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,792));
  -- Phrases that somebody else added meanwhile are not deleted unseen. A topic that is already gone needs nothing.
  if (select k.rules->topic_name<>expected_phrases from private.workspace_signal_keywords k where k.workspace_id=wid) then raise sqlstate 'PT409'; end if;
  update private.workspace_signal_keywords k set rules=k.rules-topic_name where k.workspace_id=wid and k.rules ? topic_name;
end $$;
revoke all on function public.delete_signal_topic(uuid,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.delete_signal_topic(uuid,text,jsonb) to authenticated;

-- 3.
-- A Google resource that was saved for the wrong client. Its saved days, rows and runs go with it (on delete cascade).
create function public.google_remove_mapping(wid uuid,mapping uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(wid::text,92714));
  if private.oauth_client() is not null or not coalesce(private.google_admin_for(wid,auth.uid()),false)
    or not exists(select 1 from public.google_report_mappings m join public.time_accounts a on a.workspace_id=m.workspace_id and a.id=m.client_id
      where m.workspace_id=wid and m.id=mapping and m.source<>'tag_manager' and a.archived_at is null
        and private.workspace_feature_for(wid,auth.uid(),'accounts'))
    then raise insufficient_privilege; end if;
  if not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429'; end if;
  delete from public.google_report_mappings m where m.id=mapping;
end $$;
revoke all on function public.google_remove_mapping(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.google_remove_mapping(uuid,uuid) to authenticated;

-- 4.
select pg_temp.patch('private.crm_intake(uuid,jsonb)',$q$and e.item->>'status' in ('invalid','disputed')))$q$,
  $q$and e.item->>'status' in ('invalid','disputed'))
              -- A waiting follow-up of a large file has its button only here.
              or (e.item#>>'{input,followup}' is not null and exists(select from private.crm_deferred_tasks d
                join public.crm_lead_records l on l.workspace_id=d.workspace_id and l.id=d.lead_id and l.deleted_at is null
                where d.workspace_id=wid and d.lead_id=(e.item->>'id')::uuid and not d.activated)))$q$);
select pg_temp.patch('private.crm_intake(uuid,jsonb)',$q$order by 1,2 limit 200) shown$q$,
  $q$-- The two kinds take turns, so that neither hides the other.
          order by row_number() over(partition by e.item->>'status' in ('invalid','disputed') order by x.created_at,e.n) limit 200) shown$q$);
select pg_temp.patch('private.crm_find(uuid,text,jsonb,integer)',$q$count(*) count,sum(amount) amount from deal_rows$q$,
  $q$count(*) count,case when v->>'scope'='assigned' or p ? 'revenue' then sum(amount) end amount from deal_rows$q$);

-- 5.
select pg_temp.patch('private.delete_workspace_project(uuid,uuid,text)',$q$    or exists(select 1 from public.campaigns where workspace_id=wid and project_id=pid) then$q$,
  $q$    -- Its campaigns go with it, because without a task they hold nothing. One with leads keeps the project, and so does one that this person may not delete.
    or exists(select 1 from public.campaigns c where c.workspace_id=wid and c.project_id=pid
      and (private.can_manage_workspace_feature(wid,'campaigns') is not true or private.member_action_blocked(wid,auth.uid(),'campaigns.delete')
        -- A lead knows its campaign by the number at Meta or by the name, the same as in find_lead_client.
        or exists(select 1 from private.crm_lead_sources s where s.workspace_id=wid
          and (s.campaign=c.meta_campaign_id or lower(btrim(s.campaign))=lower(btrim(c.name)))))) then$q$);
select pg_temp.patch('private.delete_workspace_project(uuid,uuid,text)',$q$  delete from public.projects where workspace_id=wid and id=pid;$q$,
  $q$  delete from public.campaigns where workspace_id=wid and project_id=pid;
  delete from public.projects where workspace_id=wid and id=pid;$q$);
-- A campaign goes only with its project, whose own notice says it. Otherwise everybody would get one more for each campaign.
create or replace trigger notify_workspace_campaign after insert or update of name,status,starts_on,ends_on,objective on public.campaigns
for each row execute function private.capture_portal_notification('campaign');

-- 6.
-- A new function in public gets no right of its own for the browser any more. Everybody may still run it until its own file revokes it from public.
alter default privileges in schema public revoke execute on functions from anon,authenticated;

-- 7.
-- The website takes the same marks out of what is searched.
do $$ declare part text; begin
  foreach part in array array['lower(t.title) like','lower(a.name) like','lower(p.name) like','lower(m.label)=term','lower(m.label) like'] loop
    perform pg_temp.patch('public.portal_search_page(uuid,text,text,integer,integer,text,text,uuid)',part,
      'translate('||replace(part,')',$q$),E'\u061c\u200b\u200e\u200f\u202a\u202b\u202c\u202d\u202e\u2066\u2067\u2068\u2069\ufeff','')$q$));
  end loop;
end $$;

-- 2, last part.
-- The words for Events in Arabic. The stored text keeps the letter ة, and the rule knew only ه. More than the bare word is needed twice: ورشة alone is also
-- a garage (and بورش is a car), and بفعالية, وفعالية, اكثر فعالية or زيادة فعالية is about effect. This writes the table again, so it comes last.
do $$ declare words constant text:='فعاليه|معرض|مؤتمر|ندوه|ورشه';
  rule text:=(select pg_get_expr(d.adbin,d.adrelid) from pg_catalog.pg_attrdef d join pg_catalog.pg_attribute a on a.attrelid=d.adrelid and a.attnum=d.adnum
    where d.adrelid='public.signals'::regclass and a.attname='post_category');
begin
  if ((length(rule)-length(replace(rule,words,'')))/length(words)=1) is not true then raise exception 'The rule of post_category changed'; end if;
  execute 'alter table public.signals alter column post_category set expression as ('
    ||replace(rule,words,'(^|[^ء-ي])(ال)?((?<!(اكثر|زياد[هة])[ _](ال)?)فعالي[هة]|ورش[ _](ال)?(عمل|تدريب))|ورش([هة]|ات)[ _](ال)?(عمل|تدريب)|معرض|مؤتمر|ندو([هة]|ات)')||')';
end $$;

notify pgrst,'reload schema';
