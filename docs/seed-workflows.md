# Operational scenarios

Use the [local realistic profile](seed-data.md) and [fictional identities](demo-accounts.md). No test invokes a hosted provider.

1. Sign in as team1.1 and open Overview. Choose a period in the heading and confirm that every section follows it. Give Team totals and Task analytics their own dates, refresh and confirm that both keep them. Reset one and verify that the other stays applied. Choose another period in the heading and verify that both follow it again. Dates use Cairo time. Counts tied to the roster remain current.
2. Open Staff management and compare team1.9 and team1.12. Inspect Campaign editors and Creative reviewers under Workspace roles. Preview changes before saving. The staff record for team1.9 reports to team1.7. The lead reports to team1.6. A platform-only identity cannot create personal time.
3. Find the first project, then the first campaign. Follow its tasks through the approved time aggregates below. The fixture models client links and operational reviews in the private demo schema because the product report table holds listening reports. Asset rows represent PDF metadata without a hosted file. Approval totals come from time entries.
4. Compare team1.2 and team1.3 in the inbox. Run the legacy regression to reproduce promotion, two independent recipients and one read. Use the private operator query in tests/sql/recipient-review.sql with a single workspace ID for a read-only anomaly summary. A rejoining employee may have a new membership timestamp. Investigate prior eligibility before any reconciliation.
5. Open Platform as the platform identity. Filter by failed delivery, expired status or a team name. Inspect deletion confirmation and cancel with Escape. For actual revocation and competing acceptance use the temporary race clone. Queuing a message never demonstrates live delivery.
6. Check Company Portfolio and Google reports. Client 2 in workspace 1 has the Google examples. Missing authorization is expected. The scheduler and provider credentials remain absent. Listening surfaces must stay empty.

```sql
select a.name as client, p.name as project, c.name as campaign,
       count(distinct t.id) as tasks, count(*) as approved_entries,
       sum(e.elapsed_seconds) as approved_seconds, r.approved_seconds as review_seconds
from demo.reviews r
join public.campaigns c on c.id=r.campaign_id
join public.projects p on p.id=c.project_id
join demo.project_clients pc on pc.project_id=p.id
join public.time_accounts a on a.id=pc.client_id
join public.tasks t on t.campaign_id=c.id
join public.time_entries e on e.task_id=t.id and e.review_status='approved'
where c.id=demo.ident('campaign',1,1)
group by a.name,p.name,c.name,r.approved_seconds;
```
