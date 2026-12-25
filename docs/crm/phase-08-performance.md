# Phase 08 local verification

Run `bash tests/phase08/run.sh` with PostgreSQL 17 client and server binaries on PATH. Use `--recovery-only` to skip large datasets. The script removes inherited PG settings, creates a synthetic cluster on a private Unix socket, disables TCP and cleans up its own temporary directory on shutdown. No hosted credentials are required.

## Results on PostgreSQL 17.5

The clean replay applied 191 migrations. The populated upgrade preserved a portal task and memberships. A custom-format dump restored into a second database. Phase 08 applied to that copy without changing the existing lead, activity, Page credential fixture, pending conversion or queue access. Two concurrent claim transactions produced one owner and one event. The losing agent could no longer see the lead.

The previous full desk returned 8,698,394 bytes for 9,000 visible leads and exceeded the 5-second test timeout at 135,000 visible leads. The new test exercises the actual authenticated list, search, Team Today and reports functions. Each dataset places 10% of the inquiries in another workspace. The test checks returned counts, runs one warm-up, then measures 20 calls per endpoint. Values are milliseconds, p50 / p95.

| Operation | 10,000 total | 150,000 total |
| --- | ---: | ---: |
| First 50 leads | 35.6 / 35.9 | 335.9 / 345.4 |
| Search for camera | 37.8 / 38.4 | 358.4 / 369.6 |
| Team Today | 59.5 / 60.3 | 686.2 / 4265.4 |
| All-time reports | 56.5 / 58.9 | 1742.8 / 4950.4 |

The large dashboard measurements overlapped local build and test work. These are database timings, excluding network and rendering. Watch the tail latency of Team Today and reports before increasing the pilot size. Remeasure on the intended infrastructure.

## Scope

- Today, Team Today and Leads switch to pages of 50 above 500 visible inquiries. Equal receipt times use the lead ID for ordering. Workload counters and exports cover the current page. Trend and source totals cover every filtered match. All-time sales use the full permitted scope.
- Large-list search covers interest, source, group, and permitted customer names and phones. Owner names and custom fields remain searchable in the small desk only. The detailed calendar, customer directory, pipeline and assistant still use the full desk. Their large-workspace behavior remains a rollout risk.
- The local recovery rehearsal used synthetic data. No hosted restore, original CRM export, real notification, paid inference or external account activation ran in this test.
