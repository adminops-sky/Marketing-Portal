set local lock_timeout='3s';
-- One page per transaction. Reuse the guarded single-item operation for
-- permissions, expiry checks, rate limits and the cancellation audit.
create function public.cancel_pending_invitations(requested jsonb)
returns integer language plpgsql security invoker set search_path='' as $$
declare item record;
begin
  if jsonb_typeof(requested) is distinct from 'array' or jsonb_array_length(requested) not between 1 and 15 then
    raise check_violation;
  end if;
  if (select count(distinct target) from jsonb_to_recordset(requested) as r(target uuid)) <> jsonb_array_length(requested) then
    raise check_violation;
  end if;
  for item in select * from jsonb_to_recordset(requested) as r(wid uuid,target uuid,expiry timestamptz)
              order by wid,target loop
    if item.wid is null or item.expiry is null then raise check_violation; end if;
    perform public.manage_pending_invitation(item.wid,item.target,item.expiry,'cancel');
  end loop;
  return jsonb_array_length(requested);
end $$;
revoke all on function public.cancel_pending_invitations(jsonb) from public,anon,service_role;
grant execute on function public.cancel_pending_invitations(jsonb) to authenticated;
notify pgrst,'reload schema';
