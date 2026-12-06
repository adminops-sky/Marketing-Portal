-- Descendants (including the member) cannot supervise their own ancestor.
create function private.reporting_descendants(wid uuid, member uuid)
returns table(id uuid) language sql stable set search_path='' as $$
  with recursive reports(id) as (
    select member
    union
    select s.user_id from private.workspace_staff_settings s join reports r on r.id=s.reports_to
    where s.workspace_id=wid
  ) select id from reports
$$;

create function private.staff_supervisor_options(wid uuid, member uuid)
returns table(member_id uuid, label text)
language plpgsql stable security definer set search_path='' as $$
begin
  if private.personnel_role(wid) is distinct from 'owner'
    or private.can_manage_workspace_feature(wid,'staff') is not true then raise insufficient_privilege; end if;
  if not exists(select 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=member)
    then raise no_data_found; end if;
  return query
    select d.member_id,coalesce(nullif(d.display_name,''),d.email,'Workspace member')
    from private.staff_directory(wid) d
    where d.member_id not in (select id from private.reporting_descendants(wid,member));
end $$;

create function private.set_staff_supervisor(wid uuid, member uuid, supervisor uuid)
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid();
begin
  if private.personnel_role(wid) is distinct from 'owner'
    or private.can_manage_workspace_feature(wid,'staff') is not true then raise insufficient_privilege; end if;
  -- Serialize with the full staff-details editor as well as other roster edits.
  perform pg_advisory_xact_lock(hashtextextended(wid::text,38));
  perform 1 from public.workspace_members m where m.workspace_id=wid and m.user_id in (actor,member,supervisor)
    order by m.user_id for update;
  if private.personnel_role(wid) is distinct from 'owner'
    or private.can_manage_workspace_feature(wid,'staff') is not true then raise insufficient_privilege; end if;
  if not exists(select 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=member)
    then raise no_data_found; end if;
  if supervisor is not null then
    if not exists(select 1 from public.workspace_members m where m.workspace_id=wid and m.user_id=supervisor)
      then raise foreign_key_violation; end if;
    if exists(select 1 from private.reporting_descendants(wid,member) where id=supervisor)
      then raise sqlstate 'PT409'; end if;
  end if;
  if not private.consume_budget(actor,wid,'mutation') then raise sqlstate 'PT429'; end if;
  insert into private.workspace_staff_settings(workspace_id,user_id,reports_to) values(wid,member,supervisor)
    on conflict(workspace_id,user_id) do update set reports_to=excluded.reports_to;
end $$;

create function public.staff_supervisor_options(wid uuid, member uuid)
returns table(member_id uuid,label text) language sql stable security invoker set search_path='' as $$
  select * from private.staff_supervisor_options(wid,member)
$$;
create function public.set_staff_supervisor(wid uuid, member uuid, supervisor uuid)
returns void language sql security invoker set search_path='' as $$
  select private.set_staff_supervisor(wid,member,supervisor)
$$;
revoke all on function private.reporting_descendants(uuid,uuid),private.staff_supervisor_options(uuid,uuid),
  private.set_staff_supervisor(uuid,uuid,uuid),public.staff_supervisor_options(uuid,uuid),
  public.set_staff_supervisor(uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function private.staff_supervisor_options(uuid,uuid),private.set_staff_supervisor(uuid,uuid,uuid),
  public.staff_supervisor_options(uuid,uuid),public.set_staff_supervisor(uuid,uuid,uuid) to authenticated;
notify pgrst,'reload schema';
