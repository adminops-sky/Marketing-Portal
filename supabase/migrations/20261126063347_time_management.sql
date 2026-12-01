alter table public.workspace_members add column department_code text
  check (department_code in ('AM','CR','DG','PR'));

create unique index workspace_department_head on public.workspace_members(workspace_id,department_code)
  where role='head' and department_code is not null;

-- Keep previously unassigned memberships valid. A new head succeeds the existing one.
create function private.replace_department_head() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.role='md' then new.department_code:=null; end if;
  if new.role='head' and new.department_code is not null then
    perform pg_advisory_xact_lock(hashtextextended(new.workspace_id::text||new.department_code,12));
    update public.workspace_members set role='member'
    where workspace_id=new.workspace_id and department_code=new.department_code
      and role='head' and user_id<>new.user_id;
  end if;
  return new;
end $$;
revoke all on function private.replace_department_head() from public,anon,authenticated;
create trigger assign_department_head before insert or update of department_code,role on public.workspace_members
  for each row execute function private.replace_department_head();

create function public.set_member_department(wid uuid,member uuid,department text)
returns void language plpgsql security definer set search_path='' as $$
declare caller_role text; target_role text;
begin
  select role into caller_role from public.workspace_members where workspace_id=wid and user_id=auth.uid();
  if private.oauth_client() is not null or coalesce(caller_role,'') not in ('owner','admin','md') then
    raise insufficient_privilege; end if;
  select role into target_role from public.workspace_members where workspace_id=wid and user_id=member for update;
  if not found or (caller_role<>'owner' and target_role in ('owner','admin')) then raise insufficient_privilege; end if;
  if department is not null and (department not in ('AM','CR','DG','PR') or target_role='md') then
    raise check_violation using message='Invalid department'; end if;
  if not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429'; end if;
  update public.workspace_members set department_code=department where workspace_id=wid and user_id=member;
end $$;

alter table public.time_entries
  add column entry_kind text not null default 'task' check(entry_kind in ('task','meeting')),
  add column entry_source text not null default 'legacy' check(entry_source in ('legacy','timer','manual')),
  add column edited boolean not null default false,
  add column review_status text not null default 'pending' check(review_status in ('pending','approved','returned')),
  add column review_rating smallint check(review_rating between 1 and 5),
  add column review_note text not null default '' check(length(review_note)<=1000),
  add column reviewed_by uuid references auth.users(id),
  add column reviewed_at timestamptz,
  add constraint time_review_valid check(
    (review_status='pending' and review_rating is null and reviewed_by is null and reviewed_at is null)
    or (state='stopped' and reviewed_at is not null and reviewed_by is not null and
      ((review_status='approved' and review_rating is not null)
       or (review_status='returned' and review_rating is null and length(trim(review_note))>0))));
update public.time_entries set entry_source='timer' where state in ('running','paused');
alter table public.time_entries alter column entry_source set default 'timer';
create index time_review_queue on public.time_entries(workspace_id,user_id,review_status,started_at desc)
  where state='stopped';

create function private.can_review_time(wid uuid,author uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select private.oauth_client() is null and author<>(select auth.uid()) and exists (
    select 1 from public.workspace_members r join public.workspace_members a on a.workspace_id=r.workspace_id
    where r.workspace_id=wid and r.user_id=(select auth.uid()) and a.user_id=author
      and ((r.role in ('owner','md') and a.role='head')
        or (r.role='head' and r.department_code=a.department_code and a.role in ('member','analyst','lead','manager')))
  )
$$;
revoke all on function private.can_review_time(uuid,uuid) from public,anon;
grant execute on function private.can_review_time(uuid,uuid) to authenticated;

create policy time_department_visibility on public.time_entries for select to authenticated using (
  state='stopped' and (private.can_review_time(workspace_id,user_id) or exists(
    select 1 from public.workspace_members m where m.workspace_id=time_entries.workspace_id
      and m.user_id=(select auth.uid()) and m.role in ('md','owner') and private.oauth_client() is null))
);

create function public.start_time_entry(wid uuid,tid uuid,entry_note text,kind text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if coalesce(private.workspace_role(wid),'viewer')='viewer' then raise insufficient_privilege; end if;
  if kind is null or kind not in ('task','meeting') then raise check_violation; end if;
  if not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429'; end if;
  perform public.timer_command(wid,'start',tid,entry_note);
  update public.time_entries set entry_kind=kind where workspace_id=wid and user_id=auth.uid() and state='running';
end $$;

create function public.log_cairo_time(wid uuid,tid uuid,entry_note text,kind text,work_date date,
  start_local time,end_local time,editing uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); starts timestamptz; ends timestamptz; overlap_found boolean; eid uuid;
  original public.time_entries;
begin
  if coalesce(private.workspace_role(wid),'viewer')='viewer' then raise insufficient_privilege; end if;
  if kind is null or kind not in ('task','meeting') or work_date is null or start_local is null or end_local is null
    or start_local>=end_local or end_local>='24:00'::time
    or work_date>(clock_timestamp() at time zone 'Africa/Cairo')::date
    or length(coalesce(entry_note,''))>300 or (tid is null and nullif(trim(entry_note),'') is null)
  then raise check_violation using message='Invalid work description or time window'; end if;
  starts := (work_date + start_local) at time zone 'Africa/Cairo';
  ends := (work_date + end_local) at time zone 'Africa/Cairo';
  -- Reject skipped or repeated wall-clock instants at the Cairo DST boundary.
  if starts at time zone 'Africa/Cairo' <> work_date+start_local or ends at time zone 'Africa/Cairo' <> work_date+end_local
    or (starts-interval '1 hour') at time zone 'Africa/Cairo'=work_date+start_local
    or (ends-interval '1 hour') at time zone 'Africa/Cairo'=work_date+end_local
    or ends<=starts or ends-starts>interval '16 hours' or ends>clock_timestamp()
  then raise check_violation using message='Invalid Cairo time window'; end if;
  if not private.consume_budget(actor,wid,'mutation') then raise sqlstate 'PT429'; end if;
  perform pg_advisory_xact_lock(hashtextextended(actor::text,5));
  if editing is not null then
    select * into original from public.time_entries where workspace_id=wid and user_id=actor and id=editing for update;
    if not found then raise insufficient_privilege; end if;
    if original.state<>'stopped' or original.review_status='approved' then raise check_violation; end if;
  end if;
  select exists(select 1 from public.time_entries e where e.user_id=actor and e.id is distinct from editing
    and e.state='stopped' and e.started_at<ends and e.ended_at>starts) into overlap_found;
  if editing is null then
    insert into public.time_entries(workspace_id,user_id,task_id,note,entry_kind,entry_source,edited,started_at,ended_at,elapsed_seconds,state)
    values (wid,actor,tid,trim(coalesce(entry_note,'')),kind,'manual',true,starts,ends,
      extract(epoch from ends-starts)::integer,'stopped') returning id into eid;
  else
    -- A browser time input carries second precision. Preserve subsecond boundaries and
    -- excluded pause intervals when an author edits only the description or work type.
    if starts=date_trunc('second',original.started_at) then starts:=original.started_at; end if;
    if ends=date_trunc('second',original.ended_at) then ends:=original.ended_at; end if;
    update public.time_entries set task_id=tid,note=trim(coalesce(entry_note,'')),entry_kind=kind,edited=true,
      started_at=starts,ended_at=ends,
      elapsed_seconds=case when starts=original.started_at and ends=original.ended_at then original.elapsed_seconds
                           else extract(epoch from ends-starts)::integer end,
      review_status='pending',reviewed_by=null,reviewed_at=null,review_rating=null
    where id=editing;
    eid:=editing;
  end if;
  return jsonb_build_object('id',eid,'overlap',overlap_found);
end $$;

-- Preserve the original instant-based API and overlap contract for existing integrations.
create or replace function public.record_time(wid uuid,tid uuid,entry_note text,start_time timestamptz,end_time timestamptz)
returns uuid language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); eid uuid;
begin
  if coalesce(private.workspace_role(wid),'viewer')='viewer' then raise insufficient_privilege; end if;
  if start_time is null or end_time is null or end_time<=start_time or end_time>clock_timestamp()
    or end_time-start_time>interval '16 hours' or
    (start_time at time zone 'Africa/Cairo')::date<>(end_time at time zone 'Africa/Cairo')::date
  then raise check_violation using message='Invalid time window'; end if;
  perform pg_advisory_xact_lock(hashtextextended(actor::text,5));
  if exists(select 1 from public.time_entries where user_id=actor and started_at<end_time and coalesce(ended_at,clock_timestamp())>start_time)
  then raise exclusion_violation using message='Overlapping time entry'; end if;
  insert into public.time_entries(workspace_id,user_id,task_id,note,entry_source,edited,started_at,ended_at,elapsed_seconds,state)
  values(wid,actor,tid,coalesce(entry_note,''),'manual',true,start_time,end_time,floor(extract(epoch from end_time-start_time))::integer,'stopped')
  returning id into eid;
  return eid;
end $$;

create function public.review_time_entry(wid uuid,eid uuid,decision text,stars integer,feedback text)
returns void language plpgsql security definer set search_path='' as $$
declare item public.time_entries; note_text text:=trim(coalesce(feedback,''));
begin
  select * into item from public.time_entries where workspace_id=wid and id=eid
    and private.can_review_time(wid,user_id) for update;
  if not found then raise insufficient_privilege; end if;
  if item.state<>'stopped' or decision is null or decision not in ('approved','returned') or length(note_text)>1000
    or (decision='approved' and (stars is null or stars not between 1 and 5))
    or (decision='returned' and (note_text='' or stars is not null or item.review_status<>'pending'))
  then raise check_violation using message='Invalid review transition'; end if;
  if not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429'; end if;
  update public.time_entries set review_status=decision,review_rating=stars,review_note=note_text,
    reviewed_by=auth.uid(),reviewed_at=clock_timestamp() where id=eid;
end $$;

revoke all on function public.set_member_department(uuid,uuid,text), public.start_time_entry(uuid,uuid,text,text),
  public.log_cairo_time(uuid,uuid,text,text,date,time,time,uuid),public.review_time_entry(uuid,uuid,text,integer,text)
  from public,anon;
grant execute on function public.set_member_department(uuid,uuid,text), public.start_time_entry(uuid,uuid,text,text),
  public.log_cairo_time(uuid,uuid,text,text,date,time,time,uuid),public.review_time_entry(uuid,uuid,text,integer,text)
  to authenticated;

create table public.time_entry_notes (
  id uuid primary key default gen_random_uuid(),
  entry_id uuid not null references public.time_entries(id) on delete cascade,
  author_id uuid not null references auth.users(id),
  body text not null check(length(trim(body)) between 1 and 1000),
  created_at timestamptz not null default clock_timestamp()
);
create index time_entry_notes_thread on public.time_entry_notes(entry_id,created_at desc,id desc);
alter table public.time_entry_notes enable row level security;
revoke all on public.time_entry_notes from public,anon,authenticated;
grant select on public.time_entry_notes to authenticated;
create policy time_note_read on public.time_entry_notes for select to authenticated using (
  exists(select 1 from public.time_entries e where e.id=entry_id)
);

create function private.keep_time_feedback() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.reviewed_at is distinct from old.reviewed_at and new.reviewed_by is not null and new.review_note<>'' then
    insert into public.time_entry_notes(entry_id,author_id,body) values(new.id,new.reviewed_by,new.review_note);
  end if;
  return new;
end $$;
revoke all on function private.keep_time_feedback() from public,anon,authenticated;
create trigger keep_time_feedback after update of reviewed_at on public.time_entries
  for each row execute function private.keep_time_feedback();

create function public.add_time_note(wid uuid,eid uuid,body text) returns void
language plpgsql security definer set search_path='' as $$
declare author uuid;
begin
  select user_id into author from public.time_entries where id=eid and workspace_id=wid and state='stopped';
  if not found or private.workspace_role(wid) is null or
    not ((author=auth.uid() and private.workspace_role(wid)<>'viewer') or private.can_review_time(wid,author) or exists(
      select 1 from public.workspace_members where workspace_id=wid and user_id=auth.uid() and role in ('owner','md')))
  then raise insufficient_privilege; end if;
  if nullif(trim(body),'') is null or length(body)>1000 then raise check_violation; end if;
  if not private.consume_budget(auth.uid(),wid,'mutation') then raise sqlstate 'PT429'; end if;
  insert into public.time_entry_notes(entry_id,author_id,body) values(eid,auth.uid(),trim(body));
end $$;

create function public.approve_time_entries(wid uuid,entries uuid[],stars integer) returns void
language plpgsql security definer set search_path='' as $$
declare eid uuid;
begin
  if coalesce(cardinality(entries),0) not between 1 and 25 then raise check_violation; end if;
  for eid in select distinct unnest(entries) order by 1 loop
    -- Lock in stable order. Roll back the entire selection on a stale or unauthorized row.
    perform 1 from public.time_entries where id=eid and workspace_id=wid and review_status='pending'
      and private.can_review_time(wid,user_id) for update;
    if not found then raise check_violation; end if;
    perform public.review_time_entry(wid,eid,'approved',stars,'');
  end loop;
end $$;

create function public.time_dashboard(wid uuid,period_code text,scope_code text,kind_filter text,status_filter text,page_number integer)
returns jsonb language sql stable security invoker set search_path='' as $$
  with anchor as (select (statement_timestamp() at time zone 'Africa/Cairo')::date as today),
  bounds as (
    select case period_code when 'today' then today when 'last' then today-extract(dow from today)::int-7
      when '2w' then today-extract(dow from today)::int-7 when '30' then today-29
      when 'all' then null else today-extract(dow from today)::int end as first_day,
      case period_code when 'last' then today-extract(dow from today)::int-3 else today end as last_day from anchor
  ), visible as materialized (
    select e.*,private.can_review_time(wid,e.user_id) as can_review
    from public.time_entries e cross join bounds b where e.workspace_id=wid and e.state='stopped'
      and (b.first_day is null or e.started_at >= (b.first_day::timestamp at time zone 'Africa/Cairo'))
      and e.started_at < ((b.last_day+1)::timestamp at time zone 'Africa/Cairo')
      and (scope_code='visible' or (scope_code='mine' and e.user_id=(select auth.uid()))
        or (scope_code='review' and private.can_review_time(wid,e.user_id)))
      and (kind_filter='all' or e.entry_kind=kind_filter)
      and (status_filter='all' or e.review_status=status_filter)
  ), sliced as (
    select * from visible order by started_at desc,id desc
    limit 25 offset ((least(greatest(page_number,1),100000)-1)*25)
  ), capacity as (
    select case when b.first_day is null then null else greatest(1,(
      select count(*) from generate_series(b.first_day::timestamp,b.last_day::timestamp,interval '1 day') d
      where extract(dow from d) between 0 and 4)) * 8 end as hours_per_person
    from bounds b
  )
  select jsonb_build_object('count',(select count(*) from visible),'totalSeconds',(select coalesce(sum(elapsed_seconds),0) from visible),
    'approvedSeconds',(select coalesce(sum(elapsed_seconds),0) from visible where review_status='approved'),
    'capacityHours',(select case when scope_code='mine' and private.workspace_role(wid)<>'viewer' then hours_per_person else null end from capacity),
    'rows',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'mine',s.user_id=(select auth.uid()),
      'person',d.email,'title',coalesce(nullif(s.note,''),t.title,'Workspace time'),'taskId',s.task_id,'taskTitle',t.title,
      'note',s.note,'kind',s.entry_kind,'source',s.entry_source,'edited',s.edited,'status',s.review_status,
      'rating',s.review_rating,'startedAt',s.started_at,'endedAt',s.ended_at,'seconds',s.elapsed_seconds,
      'canReview',s.can_review,'notes',(
        select coalesce(jsonb_agg(jsonb_build_object('id',n.id,'person',n.email,'body',n.body,'at',n.created_at)
          order by n.created_at,n.id),'[]'::jsonb)
        from (select msg.*,person.email from public.time_entry_notes msg
          left join public.workspace_directory(wid) person on person.member_id=msg.author_id
          where msg.entry_id=s.id order by msg.created_at desc,msg.id desc limit 5) n))
      order by s.started_at desc,s.id desc) from sliced s
      left join public.tasks t on t.id=s.task_id and t.workspace_id=wid
      left join public.workspace_directory(wid) d on d.member_id=s.user_id),'[]'::jsonb))
$$;
revoke all on function public.add_time_note(uuid,uuid,text),public.approve_time_entries(uuid,uuid[],integer),
  public.time_dashboard(uuid,text,text,text,text,integer) from public,anon;
grant execute on function public.add_time_note(uuid,uuid,text),public.approve_time_entries(uuid,uuid[],integer),
  public.time_dashboard(uuid,text,text,text,text,integer) to authenticated;
