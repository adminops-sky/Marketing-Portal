-- No review decision is implied when someone registers a new source.
alter policy source_create on public.sources with check (
  eligibility='review_required'
  and private.can_open_listening(workspace_id)
  and private.workspace_role(workspace_id) in ('owner','admin','manager','analyst')
  and provider in ('scrapecreators','creatorcrawl')
);

alter table public.sources drop constraint sources_check1;

create function private.review_source(wid uuid,sid uuid,decision text,rights text)
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid:=(select auth.uid());
begin
  if not private.current_account_is_approved()
    or not private.can_edit_workspace_feature(wid,'listening')
    or coalesce(private.workspace_role(wid),'') not in ('owner','admin') then raise insufficient_privilege; end if;

  if (decision is null and rights is null)
    or (decision is not null and decision not in ('review_required','approved','disabled'))
    or length(trim(rights))>500 then raise check_violation; end if;
  if not private.consume_budget(actor,wid,'mutation') then raise sqlstate 'PT429'; end if;

  -- A null parameter leaves that field unchanged. An explicit blank note clears it.
  update public.sources s
    set eligibility=coalesce(decision,s.eligibility),
      rights_note=case when rights is null then s.rights_note else nullif(trim(rights),'') end
    where s.workspace_id=wid and s.id=sid and s.provider in ('scrapecreators','creatorcrawl');
  if not found then raise no_data_found; end if;
end $$;

create or replace function public.review_source(wid uuid,sid uuid,decision text,rights text)
returns void language sql security invoker set search_path='' as $$
  select private.review_source(wid,sid,decision,rights)
$$;

revoke all on function private.review_source(uuid,uuid,text,text),public.review_source(uuid,uuid,text,text)
  from public,anon,authenticated,service_role;
grant execute on function private.review_source(uuid,uuid,text,text),public.review_source(uuid,uuid,text,text) to authenticated;
