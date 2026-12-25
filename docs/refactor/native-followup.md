# Native database verification · 16 December 2026

## Run and limits

PostgreSQL 17.5 ran on a private Unix socket with TCP disabled. The baseline contained the first 146 migrations and [local Auth and Vault fixtures](../../tests/sql/bootstrap.sql). A new clone received all eight forward migrations, in filename order from `20261215090001` through `20261215120001`, one transaction per file with `ON_ERROR_STOP`. The resulting catalog had 70 policies across public and private schemas.

The first run exposed a conflict between an invitation column and the local variable `issued_at` in `private.issue_staff_invitation`. The native `access-notifications.sql` test failed at the first invitation. The revised migration uses `first_issued_at`. A fresh replay passed.

- [Native SQL runner](../../tests/sql/native.sh) passed 29 fixture files, each with multiple assertions. Of these, 25 used the full migrated schema and four isolated historical fixtures used a blank database. In the historical fixtures the runner skips only the three role creation statements because those roles already exist across the cluster.
- [Legacy recipient check](../../tests/seed/legacy.sql) passed separately on a realistic dataset. It checks promotion after a legacy event, a pre-existing recipient, joint delivery of a later event and viewer-specific read state.
- [Concurrency runner](../../tests/seed/concurrency.mjs) passed 13 scenarios in three independent runs. Each used a fresh clone of the four-workspace realistic dataset with 320 tasks and 1,600 entries. After the runs the catalog contained zero databases matching the runner's temporary prefix. The three repetitions measure stability and count as 13 scenarios.
- Role, RLS and scope coverage includes `schema-permissions.sql`, `workspace-access-followup.sql`, `workspace-approval-boundary.sql`, `super-admin-roles.sql`, `privileged-role-invariants.sql`, `mcp-grants.sql`, `scoped-staff-delivery.sql`, `google-report-scope.sql` and `social-scope.sql`. See [database evidence](database-evidence.md) for the earlier baseline.

These checks exercise database behavior. Supabase-managed GoTrue, Vault encryption, hosted role defaults, Realtime, edge workers, provider credentials and delivery to recipients require separate verification. The test worker uses a dummy sealed value. No provider connection or real email is involved.

## Race observations

Two psql sessions run against the same clone. Session A keeps the transaction open after mutation. Before releasing A, the runner checks that `pg_blocking_pids` places B behind A. For the queue test B must finish while A still holds the row lock. Each test checks the resulting state, return value or expected SQLSTATE.

| Scenario | Observed result |
| --- | --- |
| Reassignment followed by rollback | Waiting review approved the original assignee with rating 5. |
| Reassignment followed by commit | Old review failed with PT409. New assignee remained, rating cleared. |
| Two starts on one task | Both returned the same entry ID. Exactly one running row remained. |
| Two stops | One stopped row with an end time. The other request returned PT409. |
| Access revoked during timer wait | The waiting request failed with 42501. No running entry remained. |
| Case variants of the same invitation | One row. The second email request returned PT429. |
| Overlapping delivery claims | The second worker skipped the locked row. An immediate third claim also returned no work. |
| Expired lease and retry | Attempt 2 used a fresh lease. The old lease failed completion. A rate-limited attempt stayed unavailable until its simulated deadline. |
| Concurrent retry settlement | Attempt 3 accepted one settlement and rejected the duplicate. Lease, due time and sealed value were cleared. |
| Reinvite and stale cancellation | PT409. The replacement digest remained active. |
| Reinvite, old-link redemption and deletion | The old token returned 42501. Redemption of the fresh token succeeded, then the waiting cancellation returned PT410. |
| Cancel before acceptance | The waiting acceptance returned 42501 and the other workspace membership survived. |
| Two acceptances | One new membership. The losing redemption returned 42501 and the existing membership survived. |

## Repeat locally

Use an isolated test cluster with the project's fixture roles. Export `PGHOST` as the absolute private socket directory, `PGPORT` and `PGUSER`. Use only test databases with no real users. The commands assume a fully migrated, empty `baseline` plus a separate, fully migrated and seeded `portal_demo_realistic` in the same cluster. Stop clients connected to the seed template before cloning.

```sh
createdb -T baseline native_verify
createdb -T template0 native_standalone
bash tests/sql/native.sh
psql -X -v ON_ERROR_STOP=1 -d portal_demo_realistic -f tests/seed/legacy.sql
node tests/seed/concurrency.mjs
```

The original run used a 146-migration baseline, applied the eight follow-up files to its clone, and used suffixes `native_verify3` and `portal_demo_native3` to keep the active UI fixture separate. Its temporary seed copy matched the clone's name, retaining the profile, socket, data-directory and manifest checks. The script accepts a suffixed database name as its first argument. The concurrent runner creates and removes only its own randomly named database. If it cannot clone the template it stops before any mutations.

Local logs for this run were recorded under `/private/tmp/mp-followup-b546/native3/` as `versions`, `sql.log` and `race1.log` through `race3.log`. Temporary files may be discarded after verification.

## Final upgrade verification

The ninth change, 20261215130001, removes duplicate feature evaluation for a submitted time entry. The reviewer predicate already requires Time access. A fresh 155-file bootstrap passed with the revised fixtures. The native runner passed **30 SQL files** on the final schema checkpoint, including the new platform-pending fixture and the four standalone histories. The 13 concurrency scenarios passed again on the final realistic profile, including a fresh cluster generated by the local runner. The seeded permission test denied a cross-workspace invitation cancellation and confirmed Time restrictions for a blocked member, a viewer and a platform-only administrator.

Separately the Supabase migration ledger ended at 20261214205301 with 130 entries. A local reconstruction of that exact version list reproduced both reported loading failures. Applying all 25 later files to the populated test copy preserved four workspaces and 64 time entries. PostgREST exposed 315 RPCs after schema refresh. See [verification](followup-verification.md). No hosted migration was applied. Migration files with their own transaction blocks can emit nested transaction warnings under the single-transaction runner.
