create function private.can_open_listening(wid uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select private.oauth_client() is null and exists (
    select 1 from public.workspace_members
    where workspace_id=wid and user_id=(select auth.uid()) and (
      role in ('owner','admin') or (department_code='DG' and role in ('head','manager','lead','analyst'))
    )
  )
$$;
revoke execute on function private.can_open_listening(uuid) from public,anon;
grant execute on function private.can_open_listening(uuid) to authenticated;

alter policy workspace_read on public.sources using (private.can_open_listening(workspace_id));
alter policy workspace_read on public.signals using (private.can_open_listening(workspace_id));
alter policy workspace_read on public.sync_runs using (private.can_open_listening(workspace_id));
alter policy source_create on public.sources with check (
  private.can_open_listening(workspace_id) and private.workspace_role(workspace_id) in ('owner','admin','manager','analyst')
);

create or replace function public.review_signal(wid uuid, sid uuid, review text, polarity text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if not private.can_open_listening(wid) then raise insufficient_privilege; end if;
  update public.signals set review_status=review,sentiment=polarity where workspace_id=wid and id=sid;
  if not found then raise no_data_found; end if;
end $$;

alter function public.create_report(uuid,text,date,date) set schema private;
revoke execute on function private.create_report(uuid,text,date,date) from public,anon,authenticated;
create function public.create_report(wid uuid,label text,first_day date,last_day date)
returns uuid language plpgsql security definer set search_path='' as $$
begin
  if not private.can_open_listening(wid) then raise insufficient_privilege; end if;
  return private.create_report(wid,label,first_day,last_day);
end $$;
revoke execute on function public.create_report(uuid,text,date,date) from public,anon;
grant execute on function public.create_report(uuid,text,date,date) to authenticated;
