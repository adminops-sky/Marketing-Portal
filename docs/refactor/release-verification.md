# Local verification and release gates

See [the 17 December hosted update and verification](permissions-invitations-verification.md), [the preceding verification](resume-verification.md), [the 16 December follow-up](followup-verification.md) and the current deployment sequence below. Earlier checkpoints remain here as baseline evidence.

15 December 2026 · **Integration on hold**. Work is on local `main`, tracking `origin/main`. The initial fetch, local HEAD, tracking reference and Graphify all identified `b5461125e3804eb53b034290ca03d8d41a0aa6c4`. A repeat local and graph check matched. Graphify reported 3,413 nodes, 8,419 edges and 252 communities. The graph covers the base revision. No commit, push, merge, deployment, live migration or remote workflow run was made.

See the [source inventory](source-inventory.tsv), [route and feature matrix](route-role-matrix.md), [findings](findings.md), [architecture](architecture-decisions.md), [database evidence](database-evidence.md), [integration evidence](integration-evidence.md) and [measurement log](measurement-log.md). The inventory classifies baseline paths and actions. Exhaustive manual inspection of every state of every component is still open.

## Live schema · 17 December 2026

The confirmed jupiterdashboard project now has 159 versions. The earlier list below is historical. All listed versions except `20261215110001_google_reporting.sql` were applied, along with the following four migrations.

- `20261217065346_workspace_role_section_access.sql`
- `20261217065416_platform_staff_invitation_picker.sql`
- `20261217122158_social_app_configuration.sql`
- `20261217123335_social_rpc_boundaries.sql`

The missing version retires an active Tag Manager connection. Review it as a separate cutover with the owner. Do not blindly apply all earlier missing versions or mark the migration as applied. No application release or scheduler activation accompanied this database update.

## Reproduction

Use the [clean checkout instructions](../../README.md#verify-a-change-locally). Local verification used macOS, Node 24.23.0, npm 11.20.0, Next 16.4.6 with webpack and PGlite 0.6.3. The final clean copy at `/private/tmp/portal-final-b546` excluded ignored environment files. Fixture origins used ports 3216 and 54328, with the configured application origin at localhost port 3000 for origin checks. No production keys were required. The first comparison used Chromium 160.0.8195.19. The repeatable CI run used the pinned Playwright 1.62.1 with Chromium 151.0.7922.34.

| Gate | Baseline | Latest local candidate |
|---|---|---|
| Installation | Clean npm ci passed | Clean `npm ci --offline --no-audit` installed 643 packages. npm warned about install script policy for optional fsevents. No script policy changed. |
| Dependency check | No comparative result | `npm audit --audit-level=high --json` reported zero known advisories. No automatic updates. |
| `npm run lint`, `npm run typecheck` | Passed | Both passed |
| Node test runner | 70 passed | `npm run test:unit` passed 83 with zero skips |
| SQL replay | 146 migrations, 24 fixtures | `npm run test:sql` passed 146 migrations, 27 fixtures, 295 RPC argument contracts and 23 application table column contracts |
| Production | Build passed | `npm run build` passed with 36 static pages and the dynamic routes listed in the log |
| HTTP | Existing HTTP and browser set passed 24 of 25 combined | `npm run test:contracts` passed 5, including inactive callbacks and connector configuration |
| Browser | Dashboard retry failed | `npm run test:browser` passed 68 including nested route subtests, zero skips. The injected PGRST500 log belongs to the passing retry case. |
| Entire sequence | No combined script | `npm run test:ci` exited 0. The earlier chart test failed against a zero-width surface, then passed with visible dimensions and zero horizontal overflow. |

## Browser coverage

The platform session exercised 22 dispatcher views at widths 320, 375, 390, 768, 1024, 1440 and 1920 in light and dark with reduced motion. The 768 case used short landscape height 320. The member session checked 22 expected allowed and denied views. Restricted project controls and task denial were exercised for Owner, Admin, MD, Head, Manager, Lead, Member, Analyst, Viewer and a custom role. Pending and disabled accounts were redirected and denied search. The fixture models a particular feature set per session. It cannot prove the database grants or every actor relationship.

An additional Chromium 160 run used a separate page per identity with touch and reduced motion. It covered the ten restricted roles above, pending, disabled, an assigned member and anonymous access across all 22 views. Each of the 308 navigations matched its expected heading. Seven widths and two OS preferences produced 4,312 measurements with zero page errors and zero settled horizontal overflow. This includes redirected and denied pages. It complements the separate Super Admin run. The final 30-path screenshot and axe pass retained the two navigation cancellation types documented in H07.

History separately used heights 480, 760, 780, 320, 768, 900 and 1080 at those widths. Keyboard tests include history End, search arrows, Enter, Escape and focus return. Touch activation was used for directory pagination. Tests include storage preference changes, startup before hydration and forced colors on the dashboard. A separate probe switched LTR and RTL on nine views with forced colors and touch at widths 320 and 640. This is a directional layout check. A 640 CSS pixel viewport is only a proxy for a 1280 px desktop at 200% zoom.

## Local evidence

The temporary evidence root is `/private/tmp/mp-b546-1215`. Captures are synthetic, intentionally outside Git and subject to OS cleanup. Recreate the browser artifacts with `PORTAL_TEST_SCREENSHOTS` as described in the README.

| Evidence | Relative path in the local evidence root |
|---|---|
| Starting behavior | `base-build.log`, `base-unit.log`, `base-browser2.log`, `red.log`, `red-inbox.log`, `task-red.log` |
| Isolated checks | `02-sql.log`, `02-auth.log`, `target.log`, `task-green.log`, `chart-red.log`, `probe.log` |
| Final clean run and audit | `ci-final.log`, `full.log`, `audit.json` |
| Screen comparisons | `before/`, `expanded-before/`, `after/`, `verified/results.json`, `roles.json`, `matrix.log`, `matrix.mjs` |
| Timing and query plans | `perf.mjs`, `perf.json`, `directory.sql`, `directory-measured.log` |
| Local Git checkpoints | `checkpoints/01.patch` through `05.patch`. These are snapshots with overlapping paths, not a patch series. Use the last snapshot for the aggregate diff. |

## Earlier release gates and recovery · 15 December

1. Rehearse on a disposable native Supabase stack. This host has no Docker runtime, and native PostgreSQL 17 initdb failed with shared memory ENOSPC. PGlite uses Auth and Vault stubs. Regenerate and diff database types and run simultaneous sessions, managed services, RLS, PostgREST embedding and worker lease tests. Reconcile the last recorded 130 hosted migrations against the 146 local files. Verify a restorable recovery point and review every deferred migration before any rollout.
2. Finish the [feature queue](route-role-matrix.md) for live recovery, invitation delivery, integration grants, scheduled providers, asset cleanup, cross-tab changes and all role/action combinations. The workspace menu and several project and source selectors remain bounded. Retest large offsets and concurrent inserts. Never broaden access to make a fixture pass.
3. Verify real browser zoom, screen readers, native touch, Safari and Firefox, remaining Arabic text and full keyboard workflows. The Impeccable native engine was unavailable. Written guidance, actual captures and axe were used. The user chose local unscored measurements. No independent judges, field performance or complete accessibility certification.
4. Rerun the workflow on the intended reviewed revision and obtain authorization before any publication or integration. This earlier checkpoint preceded the follow-up migration files. For a rollback, use the reviewed aggregate patch on an isolated clean copy, check reverse applicability and restore related application files together. Never reverse over unrelated user edits or reset tenant data. Retain the schema guard, inspect worker failures and stopped schedules, verify approvals, scoped exports and dashboard reads, then re-run the same gates. Hosted schema repairs require a separate reviewed forward plan.

## Historical deployment order · 16 December 2026

**Integration remains on hold.** The configured Supabase migration ledger contained 130 versions through 20261214205301. These were an exact prefix of the 156 local migration versions. No separate Supabase development branch was available. The first 25 files upgraded a seeded 130-version local copy to 155. The final migration was verified on the three populated 155-version profiles. A separate fresh database replayed all 156 files. Check all 26 versions below against the destination ledger again at release.

1. Confirm the destination, version ledger and backups again. Check the data recovery point and rehearse restoring to a separate project. Compare generated types and check Auth, Vault, extension and Realtime availability in an isolated Supabase environment. Do not load the local test bootstrap or fictional identities onto a shared project.
2. Review the following ordered delta in supabase/migrations. Apply only missing versions using the normal reviewed Supabase release workflow. Stop on divergence or any failed migration. Confirm that the API schema cache is refreshed and that the expected RPCs and RLS grants are present. Retain archived Tag Manager rows.
3. Configure approved provider redirects and secrets separately using [integration setup](../integrations-setup.md) and [company social setup](../social-setup.md). Verify scheduler and delivery configuration with sandbox credentials. Keep external workers paused until scope, lease and retry checks succeed.
4. After authorization and all gates, release the compatible application. Smoke-test Google reporting, time destinations, role changes, notification separation, invitation rotation, dashboard ranges, tenant-scoped exports, and disconnected providers before restoring jobs. Review logs without printing tokens.
5. For recovery, pause affected jobs, restore the last compatible application and use a reviewed forward schema correction. Rehearse point-in-time recovery in isolation if data repair is required. Do not reverse the permission or invitation migrations by deleting user records. No deployment, Git publication or hosted migration was performed in this session.

- `20261214205302_privileged_role_invariants.sql`
- `20261214205303_team_roster_boundary.sql`
- `20261214205304_scoped_staff_delivery.sql`
- `20261214205305_workspace_approval_boundary.sql`
- `20261214205306_individual_notification_recipients.sql`
- `20261214205307_scoped_time_duration.sql`
- `20261214205308_portal_permission_search.sql`
- `20261214205309_pause_google_permission_retries.sql`
- `20261214205310_automatic_staff_invitation_delivery.sql`
- `20261214205311_personal_notification_realtime.sql`
- `20261214205312_notification_external_channels.sql`
- `20261214205313_platform_log_query_and_audit.sql`
- `20261214205314_scoped_task_board_duration.sql`
- `20261214205315_personal_dashboard_listening_range.sql`
- `20261214205316_task_analytics_title_search.sql`
- `20261214205317_email_invited_account_cleanup.sql`
- `20261215090001_platform_invitations.sql`
- `20261215090002_personal_history.sql`
- `20261215090003_operational_demo.sql`
- `20261215100001_scoped_reporting.sql`
- `20261215100002_permission_groups.sql`
- `20261215100003_time_eligibility.sql`
- `20261215110001_google_reporting.sql`
- `20261215120001_company_social_accounts.sql`
- `20261215130001_notification_visibility_cost.sql`
- `20261216210000_account_approval_plan.sql`
