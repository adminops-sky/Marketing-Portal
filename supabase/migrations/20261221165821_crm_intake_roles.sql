set local lock_timeout='4s';
-- Preserve existing role codes, role assignments and field access lists.
alter table public.crm_workspace_access drop constraint crm_workspace_access_check,
  add constraint crm_workspace_access_check check (
    role_code in ('crm_admin','sales_manager','team_leader','sales_agent','telesales','marketing','management','custom')
    and (role_code='custom')=(custom_role_id is not null));
alter table private.crm_journeys add column historical boolean not null default false;

create or replace function private.crm_catalog(wid uuid)
returns table(code text,name text,scope text,permissions text[],builtin boolean)
language sql stable set search_path='' as $$
  values
    ('crm_admin','CRM Admin','none','{roles,settings,integrations,ai_budget,fields_manage}'::text[],true),
    ('sales_manager','Manager','team','{create,contacts,history,assign,approve,edit,edit_team,fields_view,fields_edit,reports}',true),
    ('team_leader','Team Leader','team','{create,contacts,history,assign,edit,edit_team,fields_view,fields_edit}',true),
    ('sales_agent','Sales','assigned','{create,contacts,history,whatsapp,edit,claim,fields_view,fields_edit}',true),
    ('telesales','Telesales','assigned','{create,contacts,history,edit,claim,fields_view,fields_edit}',true),
    ('marketing','Marketing','none','{reports}',true),
    ('management','Management / MD','none','{reports,revenue}',true)
  union all
  select id::text,name,scope,permissions,false from private.crm_roles where workspace_id=wid
$$;
