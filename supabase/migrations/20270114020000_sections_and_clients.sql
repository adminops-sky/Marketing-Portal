begin;
-- Decided by the owner on 2 January 2027.
-- 1. Google reports are a section of their own, closed for Members and Viewers. The section only limits: a person still needs Clients and that client.
-- 2. Company Portfolio shows a person the pages and ad accounts of the clients they can open. One without a client is for Owners, Admins and Managing directors.
-- 3. A Managing director sees everybody on Team.
set local lock_timeout='4s';

create or replace function pg_temp.patch(fn regprocedure,before_text text,after_text text) returns void language plpgsql as $$
declare body text:=pg_get_functiondef(fn);
begin
  if (length(body)-length(replace(body,before_text,'')))/length(before_text)<>1 then raise exception '% changed near: %',fn,left(before_text,80); end if;
  execute replace(body,before_text,after_text);
end $$;

-- 1. A default and not a saved block, because a block on the role also wins over Allow for one person.
select pg_temp.patch('private.workspace_feature_names()',$q$'crm_settings']$q$,$q$'crm_settings','google_reports']$q$);
select pg_temp.patch('private.ungrouped_workspace_feature(uuid,uuid,text)',$q$          else true
        end)$q$,$q$          when feature_name='google_reports' then m.role not in ('member','viewer')
          else true
        end)$q$);
alter policy google_report_mappings_read on public.google_report_mappings using (
  private.oauth_client() is null and private.workspace_role(workspace_id) is not null
  and ((private.workspace_role(workspace_id) in ('owner','admin') and private.can_manage_workspace_feature(workspace_id,'integrations'))
    or (exists(select from public.google_report_settings s where s.workspace_id=google_report_mappings.workspace_id and s.enabled)
      and workspace_id in (select private.my_workspaces('google_reports'))
      and (workspace_id,client_id) in (select c.workspace_id,c.client_id from private.my_clients() c)))
  and exists(select from public.time_accounts a where a.workspace_id=google_report_mappings.workspace_id and a.id=google_report_mappings.client_id and a.archived_at is null));

-- Custom roles with Clients keep the reports, and the CSV export stays with the same people. Nobody gets a notice about it.
update private.workspace_custom_roles set features=features||'google_reports'::text where 'accounts'=any(features);
update private.workspace_custom_roles set section_levels=section_levels||jsonb_build_object('google_reports',section_levels->'accounts') where section_levels ? 'accounts';
update private.workspace_builtin_permissions set section_levels=section_levels||jsonb_build_object('google_reports',section_levels->'accounts') where section_levels ? 'accounts';
alter table private.workspace_member_section_levels disable trigger user;
update private.workspace_member_section_levels set levels=levels||jsonb_build_object('google_reports',levels->'accounts') where levels ? 'accounts';
-- Clients can also be lowered by a permission group, or by limiting an Admin to viewing. Only a level of the person repeats that without opening the section.
insert into private.workspace_member_section_levels as s(workspace_id,user_id,levels)
  select m.workspace_id,m.user_id,jsonb_build_object('google_reports',c.access_level) from public.workspace_members m
    cross join lateral private.section_decision(m.workspace_id,m.user_id,'accounts') c
    cross join lateral private.section_decision(m.workspace_id,m.user_id,'google_reports') g
  where m.custom_role_id is null and c.allowed and private.cap_section_level(g.access_level,c.access_level)<>g.access_level
  on conflict(workspace_id,user_id) do update set levels=s.levels||excluded.levels;
alter table private.workspace_member_section_levels enable trigger user;

-- 2. The pages and ad accounts the signed-in person may open, also the older single Page, which can be connected without an account.
create function private.my_social_accounts() returns table(workspace_id uuid,id uuid,provider text,external_id text)
language sql stable security definer set search_path='' as $$
  with mine as materialized (
    select w id,private.is_platform_admin() or exists(select from public.workspace_members m
      where m.workspace_id=w and m.user_id=(select auth.uid()) and m.role in ('owner','admin','md')) as all_accounts
    from private.my_workspaces('portfolio') w
  )
  select a.workspace_id,a.id,a.provider,a.external_id from mine join private.social_accounts a on a.workspace_id=mine.id
    where mine.all_accounts or (a.workspace_id,a.client_id) in (select c.workspace_id,c.client_id from private.my_clients() c)
  union all
  select p.workspace_id,null,'facebook',p.page_id from mine join public.meta_portfolios p on p.workspace_id=mine.id where mine.all_accounts
$$;
revoke all on function private.my_social_accounts() from public,anon,authenticated,service_role;
grant execute on function private.my_social_accounts() to authenticated;
select pg_temp.patch('private.social_accounts(uuid)',$q$private.can_use_workspace_feature(wid,'portfolio')$q$,
  $q$a.id in (select s.id from private.my_social_accounts() s)$q$);
select pg_temp.patch('private.social_history(uuid,uuid,date,date)',$q$private.can_use_workspace_feature(wid,'portfolio')$q$,
  $q$a.id in (select m.id from private.my_social_accounts() m)$q$);
-- The daily numbers and the comments of that Page follow this rule.
alter policy portfolio_read on public.meta_portfolios using (
  (workspace_id,page_id) in (select s.workspace_id,s.external_id from private.my_social_accounts() s where s.provider='facebook'));

-- 3.
select pg_temp.patch('private.team_roster_members(uuid)',$q$a.role in ('owner','admin')$q$,$q$a.role in ('owner','admin','md')$q$);

drop function pg_temp.patch(regprocedure,text,text);
commit;
