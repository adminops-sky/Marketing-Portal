set local lock_timeout='4s';
-- Extend existing encrypted Page connections. Messenger and comments need no form.
alter table private.crm_meta_pages
  drop constraint crm_meta_pages_forms_check,
  add constraint crm_meta_pages_forms_check check(cardinality(forms)<=100),
  add column label text check(length(label)<=120),
  add column instagram text unique check(instagram ~ '^[1-9][0-9]{0,29}$'),
  add column ig_forms text[] not null default '{}'
    check(cardinality(ig_forms)<=100 and not (ig_forms && forms) and (instagram is not null or cardinality(ig_forms)=0));

-- WhatsApp access tokens are verified and discarded. Ad senders use a one-way verifier.
create table private.crm_channel_accounts(
  workspace_id uuid not null references public.workspaces on delete cascade,
  provider text check(provider in ('whatsapp','google','tiktok')),
  account text check(account ~ '^[1-9][0-9]{0,29}$'),
  label text check(length(label)<=120), page_id text,
  forms text[] not null default '{}' check(cardinality(forms)<=100),
  digest text unique check(digest ~ '^[a-f0-9]{64}$'),
  revision uuid not null default gen_random_uuid(),
  primary key(provider,account),
  foreign key(workspace_id,page_id) references private.crm_meta_pages(workspace_id,account) on delete set null (page_id),
  check((provider='whatsapp')=(digest is null))
);
create index crm_channel_workspace on private.crm_channel_accounts(workspace_id,page_id);
alter table private.crm_channel_accounts enable row level security;
revoke all on private.crm_channel_accounts from public,anon,authenticated,service_role;

alter function private.crm_meta_status(uuid) rename to crm_page_summary;
revoke all on function private.crm_page_summary(uuid) from public,anon,authenticated,service_role;
create function private.crm_meta_status(wid uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare report jsonb:=private.crm_page_summary(wid);
begin
  return report||jsonb_build_object('pages',coalesce((select jsonb_agg(e||jsonb_build_object('label',p.label,
    'instagram',p.instagram,'igForms',p.ig_forms) order by p.account)
    from jsonb_array_elements(report->'pages') e join private.crm_meta_pages p
      on p.workspace_id=wid and p.account=e->>'account'),'[]'),
    'accounts',coalesce((select jsonb_agg(jsonb_build_object('provider',a.provider,'account',a.account,
      'label',a.label,'pageId',a.page_id,'forms',a.forms,'revision',a.revision) order by a.provider,a.account)
      from private.crm_channel_accounts a where a.workspace_id=wid),'[]'));
end $$;
create or replace function public.crm_meta_status(wid uuid) returns jsonb language sql security invoker set search_path='' as $$
  select private.crm_meta_status(wid)
$$;
revoke all on function private.crm_meta_status(uuid) from public,anon,authenticated,service_role;
grant execute on function private.crm_meta_status(uuid) to authenticated;

alter function public.crm_meta_manage(uuid,uuid,jsonb) set schema private;
revoke all on function private.crm_meta_manage(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
create function public.crm_meta_manage(wid uuid,actor uuid,cmd jsonb) returns boolean
language plpgsql security definer set search_path='' as $$
declare
  acct text:=cmd->>'account'; network text:=coalesce(cmd->>'provider','page'); op text:=cmd->>'kind';
  ig text:=cmd->>'instagram'; old_page private.crm_meta_pages; old_link private.crm_channel_accounts;
  allowed text[]; ig_ids text[]; target text; remaining jsonb;
begin
  perform pg_advisory_xact_lock(hashtextextended(wid::text,42));
  perform pg_advisory_xact_lock_shared(hashtextextended(wid::text,310));
  if private.crm_for_member(wid,actor)->>'administrator' is distinct from 'true'
    or exists(select from private.workspace_demos where workspace_id=wid) then raise insufficient_privilege; end if;
  if (op in ('save','remove') and acct ~ '^[1-9][0-9]{0,29}$' and network in ('page','whatsapp','google','tiktok')) is not true
    then raise check_violation; end if;
  allowed:=array(select jsonb_array_elements_text(cmd->'forms'));
  ig_ids:=array(select jsonb_array_elements_text(cmd->'igForms'));
  if exists(select from unnest(allowed||ig_ids) f where f is null or f !~ '^[1-9][0-9]{0,29}$')
    or allowed && ig_ids then raise check_violation; end if;
  if network='page' then
    select * into old_page from private.crm_meta_pages where workspace_id=wid and account=acct for update;
    if old_page.revision::text is distinct from cmd->>'revision' then return false; end if;
    if op='save' then
      if cmd->>'dataset' is not null and cardinality(allowed)=0 then raise check_violation; end if;
      -- Permit moving a form between classifications in the same transaction.
      update private.crm_meta_pages set ig_forms='{}' where workspace_id=wid and account=acct;
    else
      update private.crm_channel_accounts set revision=gen_random_uuid() where workspace_id=wid and page_id=acct;
    end if;
    if not private.crm_meta_manage(wid,actor,cmd) then raise sqlstate 'P0002'; end if;
    if op='save' then
      update private.crm_meta_pages set instagram=ig,ig_forms=ig_ids,label=cmd->>'label' where workspace_id=wid and account=acct;
    end if;
    update private.crm_channels set mode='off',changed_by=actor,changed_at=now() where workspace_id=wid and (
      (account=acct and channel in ('messenger','fb_comment','ig_form','fb_form') and (op='remove' or old_page.account is null))
      or (account=acct and channel='ig_form' and (ig_ids<>old_page.ig_forms or ig is distinct from old_page.instagram))
      or (account=acct and channel='fb_form' and allowed<>old_page.forms)
      or (channel in ('ig_dm','ig_comment') and account in (old_page.instagram,ig) and (op='remove' or ig is distinct from old_page.instagram)));
    return true;
  end if;
  select * into old_link from private.crm_channel_accounts where provider=network and account=acct for update;
  if (old_link.workspace_id is not null and old_link.workspace_id<>wid)
    or old_link.revision::text is distinct from cmd->>'revision' then return false;end if;
  target:=case when network='whatsapp' then 'ctwa' else network end;
  if op='remove' then
    if old_link.account is null then return false;end if;
    delete from private.crm_channel_accounts where workspace_id=wid and provider=network and account=acct;
  else
    if network<>'whatsapp' and (cardinality(allowed)=0 or cmd->>'pageId' is not null) then raise check_violation;end if;
    insert into private.crm_channel_accounts(workspace_id,provider,account,label,page_id,forms,digest)
      values(wid,network,acct,cmd->>'label',cmd->>'pageId',allowed,coalesce(cmd->>'digest',old_link.digest))
    on conflict(provider,account) do update set label=excluded.label,page_id=excluded.page_id,
      forms=excluded.forms,digest=excluded.digest,revision=excluded.revision
      where crm_channel_accounts.workspace_id=wid and crm_channel_accounts.revision=old_link.revision;
    if not found then return false;end if;
  end if;
  if op='remove' or old_link.account is null or old_link.forms<>allowed then
    update private.crm_channels set mode='off',changed_by=actor,changed_at=now()
      where workspace_id=wid and account=acct and channel=target;
    if network='whatsapp' then
      select coalesce(jsonb_agg(n),'[]') into remaining from private.crm_wa_settings s,jsonb_array_elements(s.numbers) n
        where s.workspace_id=wid and n->>'id'<>acct;
      update private.crm_wa_settings set numbers=remaining,mode=case when mode='automatic' and
        not (remaining @> '[{"sent":true}]' or remaining @> '[{"reply":true}]') then 'manual' else mode end where workspace_id=wid;
    end if;
  end if;
  insert into private.crm_history(workspace_id,actor,kind,subject,after_value)
    values(wid,actor,'workflow','Channel accounts',to_jsonb(network||' '||acct||' '||op));
  return true;
exception when unique_violation or no_data_found then return false;
end $$;

create function public.crm_channel_bindings(accounts text[],verifier text) returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(item),'[]') from (
    select jsonb_build_object('provider','page','account',p.account,'wid',p.workspace_id,'instagram',p.instagram,
      'igForms',p.ig_forms,'forms',p.forms,'page',case when p.account=any(accounts) then p.page end) item
      from private.crm_meta_pages p where p.account=any(accounts) or p.instagram=any(accounts)
    union all
    select jsonb_build_object('provider',a.provider,'account',a.account,'wid',a.workspace_id,'forms',a.forms)
      from private.crm_channel_accounts a where (a.provider='whatsapp' and a.account=any(accounts)) or a.digest=verifier
  ) matches
$$;
revoke all on function public.crm_meta_manage(uuid,uuid,jsonb),public.crm_channel_bindings(text[],text) from public,anon,authenticated,service_role;
grant execute on function public.crm_meta_manage(uuid,uuid,jsonb),public.crm_channel_bindings(text[],text) to service_role;
