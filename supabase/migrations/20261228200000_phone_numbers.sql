-- One way to write a phone number, so the same customer is found whichever way the number was typed.
-- Also: a lead without a number can be added, and a website lead with an unreadable number is kept for review.
set local lock_timeout='4s';

create or replace function pg_temp.patch(fn regprocedure,before_text text,after_text text) returns void language plpgsql as $$
declare body text:=pg_get_functiondef(fn);
begin
  if (length(body)-length(replace(body,before_text,'')))/length(before_text)<>1 then raise exception '% changed near: %',fn,left(before_text,80); end if;
  execute replace(body,before_text,after_text);
end $$;

-- 1. Arabic digits, spaces and signs are cleaned. An Egyptian mobile number always becomes +20 and ten digits.
-- Another local number stays as typed, because its country is not known.
-- shortcut: Egyptian mobile numbers only, add a country when a workspace abroad needs local numbers.
create function private.phone_e164(raw text) returns text language sql immutable set search_path='' as $$
  select case
    when d ~ '^((\+|00)?200?|0)?1[0125][0-9]{8}$' then '+20'||right(d,10)
    when d ~ '^00[1-9][0-9]{5,14}$' then '+'||substr(d,3)
    else d end
  from (select regexp_replace(translate(raw,'٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹','01234567890123456789'),
    '[\s\u00A0().\-/\u200E\u200F\u202A-\u202E\u2066-\u2069]','','g') d) cleaned
$$;
create function private.clean_phone() returns trigger language plpgsql set search_path='' as $$
begin new.phone:=private.phone_e164(new.phone); return new; end $$;
revoke all on function private.phone_e164(text),private.clean_phone() from public,anon,authenticated,service_role;
create trigger clean_phone before insert or update of phone on private.crm_people for each row execute function private.clean_phone();
update private.crm_people set phone=phone where phone<>private.phone_e164(phone);

-- 2. Everywhere a typed number is compared with a saved one.
select pg_temp.patch('private.crm_intake_command(uuid,uuid,jsonb)',$q$regexp_replace(cmd->>'phone','[ ()-]','','g')$q$,$q$private.phone_e164(cmd->>'phone')$q$);
select pg_temp.patch('private.crm_waiting_matches(uuid,jsonb)',$q$regexp_replace(r.number,'[ ()-]','','g')$q$,$q$private.phone_e164(r.number)$q$);
do $$ declare fn regprocedure; begin
  select oid into strict fn from pg_proc where proname='crm_find' and pronamespace='private'::regnamespace;
  perform pg_temp.patch(fn,$q$if f_q ~ '^[+0-9 ()-]+$' then f_phone:=nullif(regexp_replace(f_q,'[ ()-]','','g'),''); end if;$q$,
    $q$if private.phone_e164(f_q) ~ '^[+0-9]+$' then f_phone:=nullif(ltrim(private.phone_e164(f_q),'0'),''); end if;$q$);
  select oid into strict fn from pg_proc where proname='crm_recycle' and pronamespace='private'::regnamespace;
  perform pg_temp.patch(fn,$q$(query ~ '^[+0-9 ()-]+$' and strpos(p.phone,regexp_replace(query,'[ ()-]','','g'))>0$q$,
    $q$(private.phone_e164(query) ~ '^[+0-9]*[1-9][+0-9]*$' and strpos(p.phone,ltrim(private.phone_e164(query),'0'))>0$q$);
end $$;

-- 3. A lead can be added without a number. A wrong number is still refused, and a saved number cannot be emptied.
select pg_temp.patch('private.crm_intake_command(uuid,uuid,jsonb)',$q$coalesce(phone_arg,'') !~ '^[+]?[0-9]{6,15}$'$q$,$q$coalesce(phone_arg,'') !~ '^([+]?[0-9]{6,15})?$'$q$);
select pg_temp.patch('private.crm_add_lead(private.crm_change,jsonb)',$q$coalesce(cmd->>'phone','') !~ '^[+]?[0-9]{6,15}$'$q$,
  $q$private.phone_e164(coalesce(cmd->>'phone','')) !~ '^([+]?[0-9]{6,15})?$'$q$);
select pg_temp.patch('private.crm_add_lead(private.crm_change,jsonb)',$q$btrim(cmd->>'name'),cmd->>'phone')$q$,$q$btrim(cmd->>'name'),coalesce(cmd->>'phone',''))$q$);
select pg_temp.patch('private.crm_save_profile(private.crm_change,jsonb)',$q$coalesce(cmd->>'phone','') !~ '^[+]?[0-9]{6,15}$'$q$,
  $q$private.phone_e164(coalesce(cmd->>'phone','')) !~ '^[+]?[0-9]{6,15}$' and coalesce(cmd->>'phone','')<>(w.person).phone$q$);

-- 4. The website keeps a lead whose number cannot be read. A manager sees "Check the phone number" and what was typed.
do $$ declare fn regprocedure; begin
  select oid into strict fn from pg_proc where proname='crm_ingest_row' and pronamespace='private'::regnamespace;
  perform pg_temp.patch(fn,$q$regexp_replace(item->>'phone','[ ()-]','','g')$q$,$q$coalesce(private.phone_e164(item->>'phone'),'')$q$);
  perform pg_temp.patch(fn,$q$if coalesce(phone_arg,'') !~ '^[+]?[0-9]{6,15}$' or$q$,
    $q$if (phone_arg !~ '^[+]?[0-9]{6,15}$' and not (phone_arg='' and (decision is not null or item ? 'checkPhone'))) or$q$);
  perform pg_temp.patch(fn,$q$pipeline_arg:=coalesce(pipeline_arg,cfg#>>'{pipelines,0,id}');$q$,
    $q$if item ? 'checkPhone' then forced:=concat_ws(' · ',forced,'Check the phone number'); end if;
    pipeline_arg:=coalesce(pipeline_arg,cfg#>>'{pipelines,0,id}');$q$);
  select oid into strict fn from pg_proc where proname='crm_receive' and pronamespace='private'::regnamespace;
  perform pg_temp.patch(fn,$q$  result:=private.crm_ingest_row(sender.workspace_id$q$,
    $q$  if coalesce(private.phone_e164(item->>'phone'),'') !~ '^[+]?[0-9]{6,15}$' then
    item:=item||jsonb_build_object('phone','','checkPhone',true,
      'note','Phone number as typed: '||coalesce(left(nullif(btrim(item->>'phone'),''),100),'none')); end if;
  result:=private.crm_ingest_row(sender.workspace_id$q$);
end $$;
