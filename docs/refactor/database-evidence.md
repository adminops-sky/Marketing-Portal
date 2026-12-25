# Local database verification

Baseline `b5461125e3804eb53b034290ca03d8d41a0aa6c4`, 15 December 2026. All data was synthetic. No deployed database, provider, Auth service or job queue was contacted. No migration or generated type was changed by this audit.

## Reproduction and limits

Run from the repository root on Node 24 with TypeScript and PGlite installed.

```sh
PORTAL_PGLITE_DIST=node_modules/@electric-sql/pglite/dist SEARCH_BENCH=1 node tests/sql/run-pglite.mjs
```

The local baseline used Node 24.23.0, PGlite 0.6.3 (PostgreSQL 19.0 WASM) and the existing Auth and Vault stubs in the runner. The pre-change replay applied all 146 SQL migrations and passed the 24 existing fixtures. Four self-contained fixtures use separate databases. The other transaction fixtures exercise the final schema. The role and time fixtures run actual SQL as `authenticated` using synthetic JWT claims. They exercise sequential session changes.

PostgreSQL 17.5 `initdb` failed on this host twice including outside the sandbox. The 56-byte `shmget` call failed with ENOSPC. Docker and its socket were absent. The Supabase CLI is 2.75.0. Its `gen types --help` supports local generation. A native Supabase stack, type regeneration against the pinned PostgreSQL 17 runtime, simultaneous connections, PostgREST request hooks, managed Auth, Storage, Vault, Realtime and scheduler behavior remain unverified. Do not use these results as authorization for a hosted rollout.

Graphify returned the baseline SHA for the SQL runner, role and duration fixtures, and database overlay. The two SQL fixtures had no linked neighboring files. The runner discovers fixtures by filename. SQL checks use the effective replayed catalog to include definitions that supersede previous migrations.

## A01 and A02. Actor and access

- `20261129151110` adds a non-null membership access level. `20261204175944` exposes section levels through the public feature RPC. Both precede the recorded 130-version baseline. The current SQL computes effective levels using platform status, ownership, read-only built-in restrictions, per-member section levels and membership defaults. A static role label alone cannot determine write permission.
- The public feature RPC delegates to `private.current_section_access`. The effective platform actor receives full levels without requiring an owner membership. SQL's `private.workspace_role` also maps head to manager and MD to viewer in the contexts that use that helper. Functions can independently check the real membership role.
- [Role fixture](../../tests/role-position-scope.sql) compares all 12 sections for pairs of owners, admins, MDs, heads, managers, leads and platform administrators. The workspaces use identical display names and different IDs. A task-only custom role sees no projects. Rechecking as the removed member returns no sections, tasks or workspace row.
- [Super Admin fixture](../../tests/super-admin-roles.sql) covers a view-only Admin, owner transfer protections and grant revocation. [Team fixture](../../tests/team-roster-boundary.sql) exercises two reporting groups, an unassigned account and a foreign workspace. [Approval fixture](../../tests/workspace-approval-boundary.sql) covers disabled actors and assignment boundaries. This is selected positive and negative coverage. The full role-by-action matrix and stale hosted sessions are still open.

## A03. Effective catalog

[Read-only catalog queries](../../tests/sql/catalog.sql) list relations, policies and predicates, column and table grants, executable routines, constraints and indexes. Execute them as the owner of a disposable migrated database. [Permission regression](../../tests/schema-permissions.sql) checks anonymous and direct write grants, private-table isolation, public approval policies and definer search paths after every replay.

All 27 public tables have RLS and a restrictive authenticated `require_approved_account` policy. It applies to SELECT on the five Google tables and personal wakeups, and to ALL on the other 21 tables. All 69 policies target `authenticated`. There are 35 SELECT, 28 ALL and six INSERT policies. The following table groups all other policy predicates. Read grants are table-wide unless marked limited. Authenticated INSERT grants cover selected columns on five tables. Anonymous users have no table or column grants. Authenticated users have no direct UPDATE or DELETE grants.

| Public relation | Read scope | Direct insert |
| --- | --- | --- |
| campaigns | Workspace membership and Campaigns | Owner, Admin or manager |
| google_report_daily_rows | Visible mapping and enabled settings | None |
| google_report_days | Visible mapping and enabled settings | None |
| google_report_mappings | Limited columns, interactive workspace role, current client and integration administration or enabled reports | None |
| google_report_settings | Interactive workspace role | None |
| google_tag_snapshots | Visible mapping and enabled settings | None |
| meta_daily_metrics | Portfolio section | None |
| meta_portfolios | Limited columns, Portfolio section | None |
| organization_members | Organization membership | None |
| organizations | Organization membership | None |
| portal_notification_wakeups | Current viewer, active session, no OAuth client | None |
| projects | Workspace membership and Projects | Owner, Admin or manager |
| report_drafts | Visible report and approved draft or reviewer | None |
| reports | Listening report authorization | None |
| signals | Listening section and no dismissal | None |
| sources | Listening section | Eligible role, approved provider list and initial review state |
| sync_runs | Listening section | None |
| tasks | Tasks section and personal or reporting assignment scope | Assignment authority, actor and linked evidence/client validation |
| time_account_assignments | Accounts section and management or self | None |
| time_account_groups | Management or visible account in group | None |
| time_accounts | Limited columns, Accounts section and management, assignment or linked time | None |
| time_entries | Time section and own membership or stopped entries in reporting scope | None |
| time_entry_notes | Visible time entry | None |
| workspace_assets | Membership, Assets section and ready state | None |
| workspace_departments | Workspace membership | Interactive MD with Team access and non-core department |
| workspace_members | Membership and self or Team roster | None |
| workspaces | Limited columns, workspace role | None |

The replay contains 49 private tables. None grant anonymous or authenticated table/column access. The ten without RLS are `agent_workspace_grants`, `api_rate_buckets`, `collection_checkpoints`, `collection_credit_limits`, `collection_dispatch`, `collection_leases`, `workspace_asset_cleanup`, `workspace_asset_uploads`, `workspace_invites` and `workspace_provider_credentials`. Verify hosted schema exposure and grants separately. Authenticated users have private schema USAGE for permission helpers. No public/private views or Storage schema were present in this fixture. Its default privileges give the service role direct table rights on 20 public tables. Managed defaults can differ.

| Schema and mode | Authenticated only | Service only | All three fixture roles | None of the three |
| --- | ---: | ---: | ---: | ---: |
| public definer | 78 | 51 | 0 | 6 |
| public invoker | 159 | 2 | 1 | 0 |
| private definer | 148 | 0 | 0 | 76 |
| private invoker | 8 | 0 | 1 | 69 |

All 599 functions are owned by the fixture database owner and pin an empty search path. No anonymous definer grant was found. The two invoker functions with broad EXECUTE are the public request approval hook and a private Meta trigger. Schema USAGE, caller role and invocation context still apply. These inventory checks do not prove the business authorization of every individual function body.

The replay returned 193 indexes and 766 validated constraints, including 115 foreign keys and 26 composite references containing workspace ID. PostgreSQL 19 includes NOT NULL in this count. Task references pair workspace with project, assignee and client, and pair workspace/project with campaign and signal. Time entries pair workspace with task and account. Signals and runs pair workspace/project with source. The invitation digest is a primary key, invitation ID is unique, collection leases key by workspace/provider and report request IDs key with actor/client. The current partial unique timer index covers user, workspace and task across running and paused entries.

## Contract drift

The generated `lib/database.types.ts` covers 20 of 27 public tables and 105 of 297 public routines. An inspection using the TypeScript compiler found that the effective `ApplicationDatabase` overlay covers 23 tables and 295 routines. All 235 distinct literal RPC names in app, lib, modules and edge sources existed in the replay. The directory selector's two dynamic choices also exist. The omitted public functions are the approval hook and hosted collection configuration. The four omitted tables are the Google daily rows, days, tag snapshots and time-account groups.

[Contract check](../../tests/sql/check-contracts.mjs) resolves the mapped TypeScript types and compares each declared RPC name and argument key set and each declared table row key to the replayed catalog. It allows intentionally omitted columns. SQL and TypeScript scalar types, required arguments, nullability, return projections, unknown additional schema members and generated-file parity still need a native regeneration and reviewed diff. Preserve the explicit nullable RPC adapters until that comparison is complete.

## Upgrade and recovery rehearsal

A separate in-memory run stopped at file 130, `20261214205301_workspace_admin_peer_deletion.sql`. This is a local reconstruction of the baseline recorded in the prior progress log. The fixture used the setup from [time-duration-report.sql](../../tests/time-duration-report.sql), a QA department and an Admin invitation issued with that department under the older schema. Each of the 16 subsequent migrations ran in filename order in its own transaction.

| Synthetic record | Before | After each migration |
| --- | ---: | ---: |
| Users / memberships / projects | 2 / 1 / 1 | 2 / 1 / 1 |
| Tasks / time entries / active timers | 2 / 4 / 1 | 2 / 4 / 1 |
| Stopped seconds | 7,800 | 7,800 |
| Pending invitations | 1 | 1 |

The owner had 12 full sections before and after the chain. Historical invitation data retained QA and a new legacy-form Admin request was normalized to no department. The final catalog permission test passed. These counts cover a small upgrade sample. Hosted recovery, all old-client operations, concurrent locking and a production-equivalent restore remain release gates. No new migration is needed for these tests. For local rollback discard the disposable database and replay from source. Preserve existing migration order, audit records and tenant data.

## Search workload

The original `SEARCH_BENCH=1` workload added 3,000 tasks split between two actors. The authenticated member ran five warm-ups and 25 samples. Local SQL p50 was 140.81 ms and p95 was 177.00 ms. The bounded task predicate returned 20 rows with an EXPLAIN ANALYZE last-row time of 41.386 ms and 8,616 shared-buffer hits. These are single-process WASM measurements on a shared host. They include no browser or network time. No database performance change is claimed.
