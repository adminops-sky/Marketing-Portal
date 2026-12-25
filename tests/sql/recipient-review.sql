-- Read-only operator review. Supply one explicitly authorized workspace UUID with psql -v wid=...
-- A current membership date is a review signal only. Rejoining can cause false positives.
begin read only;
select e.workspace_id,e.area,
 count(distinct e.id) filter(where not e.recipient_scoped and e.subject_id is null) as legacy_without_direct_subject,
 count(*) filter(where r.user_id is not null and m.joined_at>e.happened_at) as predates_current_membership,
 count(*) filter(where r.user_id is not null and r.user_id=e.actor_id) as actor_recipient_pairs
from private.portal_notification_events e
left join private.portal_notification_recipients r on r.event_id=e.id
left join public.workspace_members m on m.workspace_id=e.workspace_id and m.user_id=r.user_id
where e.workspace_id=:'wid'::uuid group by e.workspace_id,e.area order by e.area;
rollback;
