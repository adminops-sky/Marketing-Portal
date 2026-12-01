-- Hosted Auth is configured to invoke this hook before signing an access token.
-- A client consented for more than one distinct resource requires a separate client registration.
create function public.jupiter_mcp_access_token_hook(event jsonb)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare client text:=coalesce(event->'claims'->>'client_id',event->>'client_id'); target text;
begin
  if client is null then return event; end if;
  select min(g.resource_uri) into target from private.agent_workspace_grants g
    join public.workspace_members m on m.workspace_id=g.workspace_id and m.user_id=g.user_id
    where g.user_id=(event->>'user_id')::uuid and g.oauth_client_id=client and g.expires_at>now()
    having count(distinct g.resource_uri)=1;
  if target like 'https://%' then return jsonb_set(event,'{claims,aud}',to_jsonb(target)); end if;
  return event;
end $$;
revoke all on function public.jupiter_mcp_access_token_hook(jsonb) from public,anon,authenticated;
do $$ begin
  if exists(select 1 from pg_roles where rolname='supabase_auth_admin') then
    grant execute on function public.jupiter_mcp_access_token_hook(jsonb) to supabase_auth_admin;
  end if;
end $$;

create function private.matches_mcp_resource(resource text)
returns boolean language sql stable set search_path='' as $$
  select coalesce((select auth.jwt())->'aud' @> to_jsonb(resource) or (
    resource ~ '^http://(localhost|127\.0\.0\.1|\[::1\])(:[0-9]+)?/api/mcp$' and
    (select auth.jwt())->>'aud'='authenticated'
  ),false)
$$;
revoke all on function private.matches_mcp_resource(text) from public,anon,authenticated;

create or replace function private.report_agent_grants(resource text)
returns table(wid uuid, access_level text) language sql stable set search_path='' as $$
  select g.workspace_id, case when private.is_listening_member(g.workspace_id,g.user_id) then g.report_access else 'none' end
  from private.agent_workspace_grants g join public.workspace_members m
    on m.workspace_id=g.workspace_id and m.user_id=g.user_id
  where private.matches_mcp_resource(resource) and g.user_id=(select auth.uid()) and g.oauth_client_id=private.oauth_client()
    and g.resource_uri=resource and g.expires_at>now()
$$;


create or replace function public.read_agent_workspace(resource text,wid uuid,section text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare overview jsonb;
begin
  if not private.matches_mcp_resource(resource) then raise insufficient_privilege; end if;
  overview := private.read_agent_workspace(resource,wid,section);
  if section='overview' and not private.is_listening_member(wid,(select auth.uid())) then
    return overview - 'collected_signals' - 'unreviewed_signals';
  end if;
  return overview;
end $$;
