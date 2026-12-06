set local lock_timeout='5s';

alter table private.workspace_member_section_levels
  add column blocked_functions text[] not null default '{}';

-- These names correspond to mutation targets. Role, section and record checks
-- still authorize every action before a function override can take effect.
create function private.workspace_action_catalog()
returns table(section text, target text, label text)
language sql immutable set search_path='' as $$
  values ('tasks','tasks','Tasks'), ('projects','projects','Projects'),
    ('campaigns','campaigns','Campaigns'), ('time','time_entries','Time entries'),
    ('time','time_entry_notes','Time entry notes'), ('accounts','time_accounts','Client accounts'),
    ('accounts','time_account_groups','Account groups'), ('accounts','time_account_assignments','Account assignments'),
    ('listening','sources','Listening sources'), ('listening','signals','Signals'), ('listening','sync_runs','Collection runs'),
    ('listening','workspace_signal_keywords','Segmentation keywords'), ('listening','competitor_classifications','Segmentation categories'),
    ('reports','reports','Saved reports'), ('reports','report_drafts','Report drafts'),
    ('assets','workspace_assets','Files'), ('portfolio','meta_portfolios','Portfolios'),
    ('portfolio','workspace_meta_credentials','Meta credentials'), ('integrations','workspace_provider_credentials','Provider credentials'),
    ('integrations','collection_credit_limits','Collection budgets'), ('staff','workspace_invites','Staff invitations'),
    ('staff','workspace_staff_settings','Staff details'), ('staff','workspace_feature_overrides','Section permissions'),
    ('staff','workspace_members','Workspace members'), ('staff','workspace_departments','Departments')
$$;

create function private.staff_function_access(wid uuid,member uuid)
returns table(section text,target text,label text,blocked text[])
language sql stable security definer set search_path='' as $$
  select case when c.target in ('workspace_members','workspace_departments') and m.role='md' then 'team' else c.section end,
    c.target,c.label,array(select op from unnest(array['insert','update','delete']) op
      where c.target||'.'||op=any(s.blocked_functions))
  from private.workspace_action_catalog() c
  join public.workspace_members m on m.workspace_id=wid and m.user_id=member and m.custom_role_id is null
  left join private.workspace_member_section_levels s on s.workspace_id=m.workspace_id and s.user_id=m.user_id
  where private.can_edit_workspace_features(wid,member) and private.workspace_role(wid)='owner'
  order by c.label
$$;

create function private.save_staff_function_access(wid uuid,member uuid,overrides jsonb,levels jsonb,changes jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare blocked text[];
begin
  if private.workspace_role(wid) is distinct from 'owner' or not private.can_edit_workspace_features(wid,member)
    then raise insufficient_privilege; end if;
  if jsonb_typeof(changes) is distinct from 'object' or exists (
    select 1 from jsonb_each(changes) e where jsonb_typeof(e.value)<>'boolean' or not exists (
      select 1 from private.workspace_action_catalog() c,unnest(array['insert','update','delete']) op
      where c.target||'.'||op=e.key
    )) then raise check_violation; end if;
  perform private.save_staff_section_access(wid,member,overrides,levels);
  if not exists(select 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=member and m.custom_role_id is null)
    then raise insufficient_privilege; end if;
  select coalesce(array_agg(k order by k),'{}') into blocked from (
    select unnest(s.blocked_functions) as k from private.workspace_member_section_levels s
      where s.workspace_id=wid and s.user_id=member
    union select jsonb_object_keys(changes)
  ) keys where coalesce((changes->>k)::boolean,true);
  update private.workspace_member_section_levels s set blocked_functions=blocked
    where s.workspace_id=wid and s.user_id=member and s.blocked_functions is distinct from blocked;
end $$;

create function private.guard_member_function()
returns trigger language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); wid uuid;
begin
  if actor is not null and not private.is_platform_admin() and (tg_table_name='workspace_members' or not exists (
    select 1 from private.member_lifecycle_transactions t where t.transaction_id=txid_current_if_assigned() and t.actor_id=actor
  )) then
    if tg_table_name='report_drafts' then
      select r.workspace_id into wid from public.reports r
        where r.id=case when tg_op='INSERT' then new.report_id else old.report_id end;
    elsif tg_table_name='time_entry_notes' then
      select e.workspace_id into wid from public.time_entries e
        where e.id=case when tg_op='INSERT' then new.entry_id else old.entry_id end;
    elsif tg_op='INSERT' then wid:=new.workspace_id;
    else wid:=old.workspace_id; end if;
    if exists (select 1 from private.workspace_member_section_levels s
      join public.workspace_members m using(workspace_id,user_id)
      where s.workspace_id=wid and s.user_id=actor and m.role<>'owner' and m.custom_role_id is null
        and (tg_table_name||'.'||lower(tg_op))=any(s.blocked_functions))
    then raise insufficient_privilege using message='This action is blocked for this member'; end if;
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;

do $$
declare target regclass; c record;
begin
  for c in select * from private.workspace_action_catalog() loop
    target:=coalesce(to_regclass('public.'||c.target),to_regclass('private.'||c.target));
    if target is null then raise exception 'Missing action target %',c.target; end if;
    execute format('create trigger guard_member_function before insert or update or delete on %s
      for each row execute function private.guard_member_function()',target);
  end loop;
end $$;
create function public.staff_function_access(wid uuid,member uuid)
returns table(section text,target text,label text,blocked text[])
language sql stable security invoker set search_path='' as $$
  select * from private.staff_function_access(wid,member)
$$;
create function public.save_staff_function_access(wid uuid,member uuid,overrides jsonb,levels jsonb,changes jsonb)
returns void language sql security invoker set search_path='' as $$
  select private.save_staff_function_access(wid,member,overrides,levels,changes)
$$;
revoke all on function private.workspace_action_catalog(),private.guard_member_function(),
  private.staff_function_access(uuid,uuid),private.save_staff_function_access(uuid,uuid,jsonb,jsonb,jsonb),
  public.staff_function_access(uuid,uuid),public.save_staff_function_access(uuid,uuid,jsonb,jsonb,jsonb) from public,anon,authenticated,service_role;
grant execute on function private.staff_function_access(uuid,uuid),private.save_staff_function_access(uuid,uuid,jsonb,jsonb,jsonb),
  public.staff_function_access(uuid,uuid),public.save_staff_function_access(uuid,uuid,jsonb,jsonb,jsonb) to authenticated;
notify pgrst,'reload schema';
