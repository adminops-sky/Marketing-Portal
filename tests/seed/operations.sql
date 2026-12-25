-- Invoked only inside the guarded first-run transaction.
insert into private.inbox_preferences(viewer,muted)
  select user_id,array['file'] from demo.people where n=12 on conflict do nothing;
update private.workspace_invites set first_issued_at=expires_at-interval '48 hours';
insert into private.staff_invitation_deliveries(id,invitation_id,version_digest,requested_by,requested_at,finished_at,status,attempts,failure)
 select demo.ident('failed',w),i.invitation_id,i.digest,i.invited_by,i.first_issued_at,i.first_issued_at+interval '2 minutes','failed',1,'permanent'
 from generate_series(1,4) w join private.workspace_invites i on i.invitation_id=demo.ident('invite',w,2);
insert into private.permission_groups(id,workspace_id,name,purpose,created_by)
 select demo.ident('group',w,n),demo.ident('ws',w),case n when 1 then 'Campaign editors' else 'Creative reviewers' end,
 'Demo · scoped project access',demo.ident('person',w,1) from generate_series(1,4) w cross join generate_series(1,2) n;
insert into private.permission_group_permissions(workspace_id,group_id,feature,access_level)
 select workspace_id,id,'projects',case name when 'Campaign editors' then 'editor' else 'view' end from private.permission_groups;
insert into private.workspace_member_permission_groups(workspace_id,user_id,group_id,assigned_by)
 select demo.ident('ws',w),user_id,demo.ident('group',w,case n when 9 then 1 else 2 end),demo.ident('person',w,1)
 from demo.people where n in (9,12);

-- Only labelled, non-syncing fixture accounts. No provider credentials or delivery jobs.
insert into private.social_accounts(id,workspace_id,provider,external_id,display_name,status,capabilities,demo,due_at,last_success_at)
 select demo.ident('social',w,n::int),s.workspace_id,p,'demo-'||w||'-'||p,initcap(p)||' '||w,
 case state when 'connected' then 'current' when 'stale' then 'partial' when 'rate limited' then 'rate'
   when 'insufficient scope' then 'access' else 'disconnected' end,
 array['followers','posts','likes'],true,null,
 case state when 'connected' then now()-interval '2 hours' when 'stale' then now()-interval '4 days' end
 from generate_series(1,4) w cross join unnest(array['facebook','instagram','tiktok']) with ordinality t(p,n)
 join demo.provider_states s on s.provider=t.p where s.workspace_id=demo.ident('ws',w);
insert into private.social_snapshots(account_id,day,observed_at,metrics,content)
 select id,last_success_at::date-i,last_success_at-i*interval '1 day',
 jsonb_build_object('followers',1900-i*3,'posts',100-i,'likes',1300-i*4),
 jsonb_build_array(jsonb_build_object('id','demo-'||i,'title','Demo · Launch recap '||i,
 'published',last_success_at-(i+1)*interval '1 day','likes',42+i,'comments',4,'shares',2,'views',421+i))
 from private.social_accounts cross join generate_series(0,59) i where demo and last_success_at is not null;
update public.google_report_mappings m set last_success_at=case status when 'ready' then now()-interval '2 hours'
 when 'delayed' then now()-interval '4 days' end, next_due_at='infinity' where resource_id like 'demo-%';
insert into public.google_report_days(mapping_id,report_date,metrics,detail_limited,synced_at)
 select id,last_success_at::date-i,case source
 when 'ads' then jsonb_build_object('impressions',1240+i,'clicks',91-i,'spend',322+i,'conversions',6+i%4)
 when 'ga4' then jsonb_build_object('users',261-i,'sessions',322-i,'engagedSessions',201-i,'keyEvents',17+i%4)
 else jsonb_build_object('impressions',960+i,'clicks',75-i,'positionWeight',(960+i)*8) end,false,last_success_at
 from public.google_report_mappings cross join generate_series(1,60) i where resource_id like 'demo-%' and last_success_at is not null;
insert into public.google_report_daily_rows(mapping_id,report_date,grain,dimension_key,dimensions,metrics)
 select mapping_id,report_date,case when source='ads' then 'campaign' else 'detail' end,'demo',
 jsonb_build_array(jsonb_build_object('key',case source when 'ads' then 'campaign' when 'ga4' then 'channel' else 'page' end,
 'id','demo','label','Demo · launch')),metrics from public.google_report_days d join public.google_report_mappings m on m.id=d.mapping_id
 where resource_id like 'demo-%';
