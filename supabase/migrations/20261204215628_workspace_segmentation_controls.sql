set local lock_timeout='5s';

-- The catalog also serves collection workers and the agent integration. Use its
-- existing lock so the per-workspace limit is atomic across both entry points.
create function private.change_competitor_category(wid uuid, operation text, original_name text,
  expected_description text, category_name text, category_description text)
returns void language plpgsql security definer set search_path='' as $$
declare
  label text := btrim(category_name);
  definition text := btrim(category_description);
begin
  if (private.current_account_is_approved() and private.can_manage_workspace_feature(wid,'listening')
      and private.can_open_listening(wid) and private.workspace_role(wid) in ('owner','admin','manager','analyst')) is not true
    then raise insufficient_privilege; end if;
  if operation is null or operation not in ('add','edit','delete') then raise check_violation; end if;
  if operation <> 'delete' and (label is null or length(label) not between 1 and 60 or label ~ '[[:cntrl:]]'
    or definition is null or length(definition) not between 1 and 500 or lower(label)='other post'
    or exists(select 1 from private.builtin_competitor_classifications() b where lower(b.name)=lower(label)))
    then raise check_violation; end if;

  if not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429'; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,791));
  if operation='add' then
    if (select count(*) from private.competitor_classifications c where c.workspace_id=wid)>=50
      then raise sqlstate 'PT422'; end if;
    insert into private.competitor_classifications(workspace_id,name,description) values(wid,label,definition);
  elsif operation='edit' then
    update private.competitor_classifications c set name=label,description=definition
      where c.workspace_id=wid and c.name=original_name and c.description=expected_description;
    if not found then raise sqlstate 'PT409'; end if;
  else
    delete from private.competitor_classifications c
      where c.workspace_id=wid and c.name=original_name and c.description=expected_description;
    if not found then raise sqlstate 'PT409'; end if;
  end if;
end $$;

create function public.change_competitor_category(wid uuid, operation text, original_name text,
  expected_description text, category_name text, category_description text)
returns void language sql security invoker set search_path='' as $$
  select private.change_competitor_category(wid,operation,original_name,expected_description,category_name,category_description)
$$;

revoke all on function private.change_competitor_category(uuid,text,text,text,text,text),
  public.change_competitor_category(uuid,text,text,text,text,text) from public,anon,authenticated,service_role;
grant execute on function private.change_competitor_category(uuid,text,text,text,text,text),
  public.change_competitor_category(uuid,text,text,text,text,text) to authenticated;

create trigger log_workspace_competitor_categories after insert or update or delete on private.competitor_classifications
  for each row execute function private.capture_workspace_activity('segmentation');

-- A keyword form represents all topics. Reject a stale form before replacing
-- the rules so another manager's changes survive concurrent saves.
create function public.save_signal_keyword_changes(wid uuid, expected_rules jsonb, new_rules jsonb)
returns void language plpgsql security invoker set search_path='' as $$
begin
  if private.can_manage_workspace_feature(wid,'listening') is not true then raise insufficient_privilege; end if;
  perform pg_advisory_xact_lock(hashtextextended(wid::text,792));
  if public.signal_keyword_rules(wid) is distinct from expected_rules then raise sqlstate 'PT409'; end if;
  perform public.set_signal_keyword_rules(wid,new_rules);
end $$;
revoke all on function public.save_signal_keyword_changes(uuid,jsonb,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.save_signal_keyword_changes(uuid,jsonb,jsonb) to authenticated;

notify pgrst,'reload schema';
