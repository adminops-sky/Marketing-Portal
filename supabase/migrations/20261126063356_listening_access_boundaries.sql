create function private.is_listening_member(wid uuid, member uuid)
returns boolean language sql stable set search_path='' as $$
  select exists (
    select 1 from public.workspace_members
    where workspace_id=wid and user_id=member and (
      role in ('owner','admin') or (department_code='DG' and role in ('head','manager','lead','analyst'))
    )
  )
$$;
revoke execute on function private.is_listening_member(uuid,uuid) from public,anon,authenticated;

create or replace function private.can_open_listening(wid uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select private.oauth_client() is null and private.is_listening_member(wid,(select auth.uid()))
$$;

create function private.can_read_listening_reports(wid uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select private.oauth_client() is null and (
    private.is_listening_member(wid,(select auth.uid())) or exists (
      select 1 from public.workspace_members where workspace_id=wid and user_id=(select auth.uid()) and role='md'
    )
  )
$$;
revoke execute on function private.can_read_listening_reports(uuid) from public,anon;
grant execute on function private.can_read_listening_reports(uuid) to authenticated;
alter policy workspace_read on public.reports using (private.can_read_listening_reports(workspace_id));

alter function public.read_agent_workspace(text,uuid,text) set schema private;
revoke execute on function private.read_agent_workspace(text,uuid,text) from public,anon,authenticated;
create function public.read_agent_workspace(resource text,wid uuid,section text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare overview jsonb;
begin
  overview := private.read_agent_workspace(resource,wid,section);
  if section='overview' and not private.is_listening_member(wid,(select auth.uid())) then
    return overview - 'collected_signals' - 'unreviewed_signals';
  end if;
  return overview;
end $$;
revoke execute on function public.read_agent_workspace(text,uuid,text) from public,anon;
grant execute on function public.read_agent_workspace(text,uuid,text) to authenticated;
