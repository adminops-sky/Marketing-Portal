# Portal follow-up verification · 16 December 2026

The [resumed verification](resume-verification.md) supersedes the totals below. This checkpoint records the original staged build.

See [the requirement matrix](requirements-matrix.md) for the original and follow-up denominators, evidence and unverified work. Local main and origin/main point to b5461125e3804eb53b034290ca03d8d41a0aa6c4. The incoming index had 52 paths. Its binary patch SHA-256 before adding follow-up changes was c18ffb48cad7ef29fd17fd79478b7c473d6bbb721f5bef7b572ca61b62a65bb4. No local commit or hosted write was made.

## Reported blockers

Read-only project and migration metadata identified 130 hosted versions and no isolated development branch. No hosted business rows were queried. The same 130 versions were reconstructed locally with fictional data. On the owner account the new app displayed both reported errors. The mapping query returned HTTP 400 because last_error_code and last_request_id were absent. The workspace_time_capabilities RPC returned 404. A schema-only retry now uses the same RLS-scoped mappings without diagnostics and ignores retired providers. The Time screen recognizes a missing RPC, retaining current section, membership and role limits. Actual writes still use authenticated database routines. Null decisions, denials and network failures do not activate that fallback.

| Build and local database | Google settings | Owner Time |
|---|---|---|
| Follow-up before compatibility change, 130 versions | Loading error | Permission error |
| Corrected build, same 130 versions | Enabled | Add manual entry |
| Corrected build after upgrading that database to 155 | Enabled | Add manual entry |
| Previous staged build against fresh 155 | Enabled | Add manual entry |

The compatibility path supports reading older settings and normal legacy time functions. New reporting scopes, groups, invitation controls, analytics resources and worker contracts require the full migration sequence. See [manual rollout](release-verification.md). Local tests never give the new database permissions to hosted users.

## Results by work item

| ID | Observed outcome | Limits and reference |
|---|---|---|
| MP-F01 | Platform lists pending and expired invitations. Search, workspace, failed state, final page, keyboard confirmation and Escape focus restoration passed. Cancellation removes the active entry and preserves restricted actor history. Concurrent resend and acceptance preserve a single membership. | [Native tests](native-followup.md), tests/platform-pending.sql, tests/seed/permissions.sql. No live mail. |
| MP-F02 | Reproduced inheritance of an unscoped staff event after promotion. Denied that event, retained Admin A's recipient and checked Admin B's read and mark-all against shared and foreign events. | [Read-only review](../../tests/sql/recipient-review.sql) reported zero anomalies in the first seeded workspace. No historical recipients removed. Hosted reconnect remains open. |
| MP-F03 | Reporting relationship checks and role-based task visibility run in SQL. Member Time displayed the supervisor. | [Scope decisions](access-followup.md). Further custom role, export and suspension combinations remain in the matrix. |
| MP-F04 | Platform member link opened the workspace group form. Previewing an additional group exposed effective permissions and the save control. Database tests covered invitation enrollment, deny precedence, stale writes and archival. | [Access checks](../../tests/workspace-access-followup.sql). Preview was non-mutating. |
| MP-F05 | Active provider choices exclude Tag Manager. Archived mappings remain stored. An old bookmark recovers with a notice. | [Google](google-followup.md) |
| MP-F06 | Company social fixtures exercised Facebook, Instagram, TikTok and Meta ads, per-account comparisons, missing scopes and rate limits. | [Company accounts](social-followup.md). Provider app review, consent and metric parity require authorized accounts. |
| MP-F07 | Multi-resource reporting, scope, CSV, retired links, discovery, failure classification and the 130-version settings regression passed their targeted tests. | [Google](google-followup.md). Cloud configuration and field availability remain external. |
| MP-F08 | Tested 12 staff identities. The blocked member could not open Time. MD and viewer lacked personal logging. The unassigned taskless member saw destination guidance. The other eight had manual entry. Concurrent starts, stops and revocation passed. | [Role checks](route-role-matrix.md). A platform-only identity cannot start a timer. |
| MP-F09 | Three profiles passed repeat, scope, chronology, document and reconciliation checks. New Northstar demos generate zero listening signals. | [Seed validation](../seed-validation.md). The local generator accepts no existing tenant database. No import source was supplied. |
| MP-F10 | Ran the local pipeline, native fixtures, browser and timing checks. The original dependency cycle was removed. | [Architecture](architecture-followup.md), [measurements](measurement-log.md) and [integration evidence](integration-evidence.md). Integration is still on hold. |

## Local verification

The clean Node 24.23 and npm 11.20 copy had no developer environment files. The final npm run test:ci completed successfully. The original staged build had 83 Node cases, 27 SQL files, five API and 68 browser results.

| Check | Final outcome |
|---|---|
| ESLint, no-emit TypeScript and Next production build | Passed |
| Node test runner | 97 passed |
| PGlite | 155 migrations replayed, 313 application RPC argument contracts and 23 table projections compared, 30 SQL files passed |
| Native PostgreSQL 17.5 | 30 SQL files, 13 distinct competing-session scenarios and separate seeded SQL checks passed. The repeated SQL suite is not counted as 30 additional cases. |
| HTTP contract tests | 5 passed |
| Browser suite | 71 reported passes including 22 nested route cases under one route test. There were 49 top-level results. |
| Additional seeded browser runs | Login, four dashboard contexts, controls, role matrix, 28 rendered destinations, legacy compatibility and forced RTL. Repeated viewports are observations. |
| Accessibility scan | Six surfaces with baseline axe findings. The final scan observed zero violations in 56 route/theme scans at 390 px using WCAG A and AA tags through 2.2. No screen-reader certification. |
| Layout | 280 checks for 28 destinations at 320, 390, 768, 1024 and 1440 in two themes and another 280 forced RTL observations. No settled document overflow or unhandled page errors in these checks. Forced direction does not establish translation quality. |

The dashboard exposes jumps only to available sections. The selected date is always visible with the Cairo time basis. Applying a range updates one section. Browser interactions covered 13 distinct section IDs, custom start and end validation, URL restoration and independent reset. Local database reconciliation passed all nine recent task windows. The onboarding, search, supplier, MCP, notification and export tests exercise mocks or isolated roles. Real device notifications, real provider calls, recovery email and managed service parity remain outside this result.

## Reproduction and evidence

- [Local cluster](../seed-data.md), [accounts and browser](../demo-accounts.md), [workflow](../seed-workflows.md) and [provider configuration](../integrations-setup.md).
- Local evidence under /private/tmp/mp-followup-b546 includes ci.log, native-final.log, race155.log, upgrade25.log, prior-compat.log, legacy-fixed-compat.log, upgrade-compat.log and old-client-compat.log.
- Before and after captures are in before/ and release/, with forced-direction captures in rtl/. Inspect workspace-light-1440.png, workspace-dark-390.png and team-totals-custom.png. Each matrix directory contains results.json. The permission and filter runs are release-controls.log and release-dashboard.log. Credentials and screenshots stay outside Git. Temporary captures may be cleared by the OS.
- Production launch is blocked on the outstanding matrix, managed Supabase rehearsal including regenerated types, real provider grants, scheduling, accessibility and release review. No production migration, commit, merge, push or deployment was made.

## Local handoff check

The running preview returned 200 for /login. A fresh Chromium check opened the Google settings and Time screens as the first owner. The expanded dashboard run exercised Today, Yesterday, This week, This month, Last 30 days and Previous month while preserving seven other Last 7 days selections. In four contexts a reversed range and a window over 93 days displayed separate validation messages and disabled Apply. A valid range rendered its Cairo dates and reset independently. The expanded controls run counted nine rows on the final invitation page, eight expired invitations with both actions and four failed deliveries with resend controls. It repeated the twelve Time role checks. No email was sent.

See handoff-controls.log, handoff-dashboard.log, handoff-validation.log and handoff/ in the same temporary evidence directory. The extra checks changed only the seed test harness and validator. Targeted ESLint, Chromium and PostgreSQL checks passed after these extensions. Application files, migrations and the tests invoked by the CI command match the tested clean build.
