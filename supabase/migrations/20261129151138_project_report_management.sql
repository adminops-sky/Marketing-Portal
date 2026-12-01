create function private.require_project_report_write(wid uuid,feature_name text,needs_full_access boolean)
returns void language plpgsql set search_path='' as $$
declare actor uuid:=(select auth.uid());
begin
  perform 1 from public.workspaces w join public.workspace_members m on m.workspace_id=w.id
    where w.id=wid and m.user_id=actor and m.role in ('owner','admin') for share of w,m;
  if not found or (case when needs_full_access then private.can_manage_workspace_feature(wid,feature_name)
    else private.can_edit_workspace_feature(wid,feature_name) end) is not true then
    raise insufficient_privilege;
  end if;
  if not private.consume_budget(actor,wid,'mutation') then raise sqlstate 'PT429'; end if;
end $$;
revoke all on function private.require_project_report_write(uuid,text,boolean) from public,anon,authenticated,service_role;

create function private.update_workspace_project(wid uuid,pid uuid,label text,brand_name text,details text)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform private.require_project_report_write(wid,'projects',false);
  if label is null or length(trim(label)) not between 1 and 100
    or brand_name is null or length(trim(brand_name))>100
    or details is null or length(trim(details))>2000 then raise check_violation; end if;

  update public.projects set name=trim(label),brand=trim(brand_name),description=trim(details)
    where workspace_id=wid and id=pid;
  if not found then raise no_data_found; end if;
end $$;

create function private.delete_workspace_project(wid uuid,pid uuid,confirmation text)
returns void language plpgsql security definer set search_path='' as $$
declare current_name text;
begin
  perform private.require_project_report_write(wid,'projects',true);
  select name into current_name from public.projects where workspace_id=wid and id=pid for update;
  if not found then raise no_data_found; end if;
  if confirmation is distinct from current_name then raise check_violation; end if;

  -- Dependent inserts need a key-share lock on the project. Holding its row
  -- lock closes the gap between the dependency check and the delete.
  if exists(select 1 from public.tasks where workspace_id=wid and project_id=pid)
    or exists(select 1 from public.sources where workspace_id=wid and project_id=pid)
    or exists(select 1 from public.campaigns where workspace_id=wid and project_id=pid) then
    raise foreign_key_violation using message='Project still contains work';
  end if;
  delete from public.projects where workspace_id=wid and id=pid;
end $$;

create function private.delete_workspace_report(wid uuid,rid uuid,confirmation text)
returns void language plpgsql security definer set search_path='' as $$
declare current_title text;
begin
  perform private.require_project_report_write(wid,'reports',true);
  select title into current_title from public.reports where workspace_id=wid and id=rid for update;
  if not found then raise no_data_found; end if;
  if confirmation is distinct from current_title then raise check_violation; end if;
  delete from public.reports where workspace_id=wid and id=rid;
end $$;

create function public.update_workspace_project(wid uuid,pid uuid,label text,brand_name text,details text)
returns void language sql security invoker set search_path='' as $$
  select private.update_workspace_project(wid,pid,label,brand_name,details)
$$;

create function public.delete_workspace_project(wid uuid,pid uuid,confirmation text)
returns void language sql security invoker set search_path='' as $$
  select private.delete_workspace_project(wid,pid,confirmation)
$$;

create function public.delete_workspace_report(wid uuid,rid uuid,confirmation text)
returns void language sql security invoker set search_path='' as $$
  select private.delete_workspace_report(wid,rid,confirmation)
$$;

revoke all on function public.update_workspace_project(uuid,uuid,text,text,text),
  private.update_workspace_project(uuid,uuid,text,text,text),public.delete_workspace_project(uuid,uuid,text),
  private.delete_workspace_project(uuid,uuid,text),public.delete_workspace_report(uuid,uuid,text),
  private.delete_workspace_report(uuid,uuid,text) from public,anon,service_role;
grant execute on function public.update_workspace_project(uuid,uuid,text,text,text),
  private.update_workspace_project(uuid,uuid,text,text,text),public.delete_workspace_project(uuid,uuid,text),
  private.delete_workspace_project(uuid,uuid,text),public.delete_workspace_report(uuid,uuid,text),
  private.delete_workspace_report(uuid,uuid,text) to authenticated;
