set local lock_timeout='3s';
create table private.management_advisor_preferences (
  workspace_id uuid primary key references public.workspaces(id) on delete cascade,
  instructions text not null check (length(instructions)<=1200),
  criteria text not null check (length(criteria)<=800),
  priority text not null check (priority in ('balanced','backlog','delivery','review'))
);
alter table private.management_advisor_preferences enable row level security;
revoke all on private.management_advisor_preferences from public,anon,authenticated,service_role;

-- Task operators need the same guidance for their own scoped evidence. Only
-- administrators with full task access can change it. An all-null call is a read.
create function private.management_advisor_settings(wid uuid,next_instructions text,next_criteria text,next_priority text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor_role text := private.management_advisor_role(wid);
  prefs private.management_advisor_preferences%rowtype;
begin
  if num_nonnulls(next_instructions,next_criteria,next_priority)>0 then
    if actor_role not in ('owner','admin') or not exists (
      select from public.workspace_feature_access(wid) f where f.feature='tasks' and f.allowed and f.access_level='full'
    ) then raise insufficient_privilege; end if;
    if not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429'; end if;
    insert into private.management_advisor_preferences values(wid,trim(next_instructions),trim(next_criteria),next_priority)
    on conflict (workspace_id) do update set instructions=excluded.instructions,criteria=excluded.criteria,priority=excluded.priority;
  end if;
  select * into prefs from private.management_advisor_preferences where workspace_id=wid;
  return jsonb_build_object('instructions',coalesce(prefs.instructions,''),'criteria',coalesce(prefs.criteria,''),
    'priority',coalesce(prefs.priority,'balanced'),
    'pilot',exists(select from private.management_advisor_pilots where workspace_id=wid));
end $$;

create function public.management_advisor_settings(wid uuid,next_instructions text,next_criteria text,next_priority text)
returns jsonb language sql security invoker set search_path='' as $$
  select private.management_advisor_settings(wid,next_instructions,next_criteria,next_priority)
$$;
revoke all on function private.management_advisor_settings(uuid,text,text,text),public.management_advisor_settings(uuid,text,text,text)
  from public,anon,authenticated,service_role;
grant execute on function private.management_advisor_settings(uuid,text,text,text),public.management_advisor_settings(uuid,text,text,text)
  to authenticated;
notify pgrst,'reload schema';
