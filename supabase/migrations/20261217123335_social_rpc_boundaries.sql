-- Keep the REST contracts and caller grants. Only private implementations
-- need elevated privileges to read tenant mappings or queue work.
alter function private.cap_section_level(text,text) set search_path='';
alter function public.social_accounts(uuid) set schema private;
alter function public.social_history(uuid,uuid,date,date) set schema private;
alter function public.social_meta_status(uuid) set schema private;
alter function public.social_control(uuid,uuid,text) set schema private;

create function public.social_accounts(wid uuid)
returns table(id uuid,provider text,display_name text,status text,last_success_at timestamptz,capabilities text[],demo boolean)
language sql stable security invoker set search_path='' as $$
  select * from private.social_accounts(wid)
$$;
create function public.social_history(wid uuid,account uuid,first_day date,last_day date)
returns table(day date,observed_at timestamptz,metrics jsonb,content jsonb)
language sql stable security invoker set search_path='' as $$
  select * from private.social_history(wid,account,first_day,last_day)
$$;
create function public.social_meta_status(wid uuid)
returns table(expires_at timestamptz)
language sql stable security invoker set search_path='' as $$
  select * from private.social_meta_status(wid)
$$;
create function public.social_control(wid uuid,account uuid,command text)
returns boolean language sql security invoker set search_path='' as $$
  select private.social_control(wid,account,command)
$$;
revoke all on function public.social_accounts(uuid),public.social_history(uuid,uuid,date,date),
  public.social_control(uuid,uuid,text),public.social_meta_status(uuid) from public,anon,authenticated,service_role;
grant execute on function public.social_accounts(uuid),public.social_history(uuid,uuid,date,date),
  public.social_control(uuid,uuid,text),public.social_meta_status(uuid) to authenticated;
notify pgrst,'reload schema';
