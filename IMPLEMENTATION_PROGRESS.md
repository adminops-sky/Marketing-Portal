# Marketing Portal implementation progress

Plan: `/Users/omarkhaled/Downloads/marketing-portal-codex-implementation-plan-skills-db-only-.md`
Base: `bc727f8abb2821bacded553c585fa673fed69d4d`
Branch: `main`

## Current task

T15 local release checks completed. The full plan remains open for the explicit missing channels and the deployment gates. All recovered implementation and follow-up work is on local `main`.

## Evidence so far

- Existing Node test suite: 36 passed, zero failed using `node --conditions=react-server --test` across the app, components, lib, modules and tests.
- Installed versions: Next 16.4.6, React 19.3.1, Supabase JS 2.119.2 and SSR 0.12.7. Package declares Node 24.x; the installed shell runtime is Node 26.13.1.
- Supabase project identity matched the repository's configured host and connected project metadata. Remote history has 127 versions, including the ten December 13 migrations already present as untracked files in the starting checkout. Full version parity and content drift review are pending.
- The requested UX Pilot canvas is unavailable. The plan explicitly permits local Lyra design and browser testing as equivalents for unblocked changes.
- T01 baseline inventory and available checks are recorded in `docs/portal-remediation/baseline.md`. Full production-equivalent auth and browser fixture reproduction remains pending. Incoming work is captured in commit `a1654c8`.
- T02 pre-paint theme regression is verified. `app/layout.tsx` now renders the static nonce-bearing bootstrap synchronously. `tests/browser/theme.mjs` passed two cases each against local development and a production build. Real extension verification remains pending.
- T03 locally verified role invariants, staff and platform controls, and a focused SQL regression. PGlite replayed 128 migrations and passed ten integrated fixtures. Lint, type check and 36 Node tests passed. Migration `20261213202823_privileged_role_invariants.sql` is deferred from remote apply pending deployed-app compatibility and hosted recovery verification. Native hosted-equivalent replay is pending.
- T04 scoped Team directory and related surfaces to existing reporting assignments. Added `tests/team-roster-boundary.sql`; eleven SQL fixtures and typecheck passed. Migration `20261213203243_team_roster_boundary.sql` is deferred pending deployed-app compatibility checks.
- T05 pinned app and provider origins to the two authorized addresses. Auth origin/provider tests and production callback HTTP checks passed. Signup template is local, with hosted confirmation and Auth settings pending.
- T06 split signed-out invitation entry from authenticated acceptance and protected existing signed-in sessions. Onboarding state tests, typecheck, local production build and Chromium checks passed. Full provider-backed E2E remains open.
- T07 verified scoped redelivery, attempt idempotency and email outcome classification with twelve integrated SQL fixtures and 43 unit tests. Migration `20261213204029_scoped_staff_delivery.sql` is local. Automatic delivery retry and live SMTP verification are still open.
- T08 verified assigned-workspace approval, suspended-account denial and later recipient activation. Thirteen integrated SQL fixtures, typecheck and lint passed. Migration `20261213204435_workspace_approval_boundary.sql` remains local.
- T09 verified stable invitation identity and deduplication tests. Staff, team and platform lists no longer use timestamp keys. Account popup reuses the authenticated profile avatar. Lint and typecheck passed.
- T10 verified individual recipient snapshots, join-time history, isolated read state and live toast watermark. Four inbox unit tests and fourteen integrated SQL fixtures passed. Migration `20261213204819_individual_notification_recipients.sql` remains local. Realtime, push and notification email remain open.
- T11 and T11-B verified weekly assignment scope, exact duration conversion, server-side aggregate versus row filters, totals and pagination. Fifteen integrated SQL fixtures and 49 Node tests passed. Migration `20261213205236_scoped_time_duration.sql` remains local.
- T12 passed production Chromium widths and both themes for public entry, sign-in and not-found. Dashboard/filters got scoped accessibility refinements. The authenticated device and screenshot matrix remains open.
- T12-B verified role-scoped entity search, literal query and pagination tests, actual authenticated PostgreSQL role checks and local production palette navigation in Chromium. Migration `20261213205948_portal_permission_search.sql` remains local.
- No migrations applied during this work. No application deployment, GitHub push, pull request merge or workflow trigger.

## Final local evidence

- TypeScript, ESLint, production webpack build on Node 26.13.1, 53 unit tests, 20 SQL fixtures, and eight final Chromium/HTTP checks passed.
- Independent review found four important issues. Repairs cover competing invitation versions, legacy approval, platform time notification eligibility, and manual Google sync messaging. Dedicated SQL regressions exercise the authorization findings.
- T13–T14 modified the API route handlers, Next.js security headers, Google provider/worker flow, role and inbox migrations, and local fixtures. See local commit history and `docs/portal-remediation/implementation-report.md`.
- Hosted ledger is 127 versions through `20261213093341`. All eight remediation migrations are deferred. No application deployment or remote repository write.

## Remaining tasks and dependencies

- T07 durable automatic delivery retry and live SMTP exercise.
- T10 Realtime subscription transport, device Web Push and notification email dispatch.
- Other partial and open R01–R59 cases in `docs/portal-remediation/regression-matrix.md`, including host-equivalent Auth, concurrency, full role/browser coverage, and Node 24 deployment parity.
- Hosted recovery readiness, full function-body drift and current-app upgrade rehearsal before database changes. Operator-owned Google production approval and Vercel deployment.

## Resume

Work in this checkout on local `main`. It fast-forwarded to `5582207` and recovered the previous executor's uncommitted T13 and T14 edits. The original dirty snapshot and older checkpoint are preserved in the local stash named `Preserve main before integrating recovered portal implementation`. Leave the stash intact. Check `git log -15 --oneline` and `git status --short`, then use the release reports and evidence in `docs/portal-remediation`. The deployed database still lists 127 versions through `20261213093341`. Verify compatibility and hosted recovery before considering any deferred migration. The npm advisory submission was blocked and the user chose to keep dependency metadata local. Do not send it.

## V5 continuation on local main

Plan: `/Users/omarkhaled/Downloads/marketing-portal-codex-continuation-plan-v5.md`
Starting commit: `e2e1490`
Local continuation commit subject: `Complete portal notification delivery and invitation retries`

### Completed and verified

- T07 automatic setup email retry. The worker stores an authenticated encrypted copy of the current link, leases due jobs, honors provider cooldowns, stops on stale or revoked invitations, and records delivery separately from invite acceptance. Live SMTP remains open.
- T10 personal Realtime. A session-scoped RLS policy protects an opaque wakeup row. Chromium exercised reconnect, sign-out, account switching and event deduplication. Push device enrollment/removal, opt-in email and Push outboxes, safe click handling and generic messages passed local tests. Live hosted transport and delivery remain open.
- T16 related React key fix. Local production headers render one Search and one Notifications control across account changes and bell re-renders. Reusing the separate running development server was outside the synthetic test fixture.
- Final verification on Node 24.22.3. `npm run typecheck`, `npm run lint`, local webpack `npm run build`, 64 Node tests, replay of 138 SQL migrations and 21 SQL fixtures, and 13 local production Chromium/HTTP checks passed. The worker lint and diff whitespace check also passed.
- Changed files cover the notification and staff modules, App Router routes and headers, public service worker, typed Supabase contracts, three migrations, focused tests and the linked implementation, skill, security, regression and release reports.

### Remaining and deployment status

- Local-only migrations are `20261214110406_automatic_staff_invitation_delivery.sql`, `20261214110648_personal_notification_realtime.sql` and `20261214110803_notification_external_channels.sql`. Hosted Supabase history remains 127 migrations through `20261213093341`. The prior eight remediation migrations are also deferred. Recovery readiness, native concurrency and deployed-app compatibility are still open.
- Hosted Realtime and live browser Push, SMTP and notification email require configured staging. No production mail or alerts were sent. Runtime dependency metadata stayed local.
- The expanded V5 regression matrix records the other open original and T17–T20 cases. The current repo still lacks independent date ranges for each Command Center section. No application deployment, remote repository write or migration apply was performed.

### Resume

Start on local `main` and verify `git status --short --branch` and `git log -1 --oneline`. Keep the prior recovery stash. Read `docs/portal-remediation/regression-matrix.md` and `docs/portal-remediation/release-runbook.md` for the remaining release gates. Continue with the open cases and staging checks there, using the synthetic Supabase fixture and the declared Node 24 runtime. Run the SQL fixture with `PORTAL_PGLITE_DIST=/private/tmp/marketing-portal-remediation-pai56xlz/pglite-runtime/package/dist node tests/sql/run-pglite.mjs` if that local runtime is still available. Use the checked-in browser fixtures on loopback and the canonical localhost Origin for authenticated device mutations. Keep hosted schema changes deferred until recovery, drift and deployed-app compatibility have been verified. Application deployment stays with the portal operator.

## V5 T17–T20 and follow-up on local main

Starting commit `4573888`. Implementation commit subject `Finish portal administration and dashboard regressions`. The remediation and fix branches were already ancestors of main. The historical `backup-main` tree matches main ancestor `9b7e7ae` exactly. The local history merge retains the verified main tree.

- T17. The platform and staff views use scoped removal with a separate global account action. SQL verification covers self and last-owner protection, transfer, scoped audit, role eligibility and protected custom role dependencies.
- T18. User Logs has date and email filters, bounded records, accurate scoped totals, timestamp/ID pagination and audited visibility changes. Chromium exercised scoped removal, filters, paging and restore with synthetic data at 320 through 1440 pixels.
- T19. Tasks, Task Time and Time Log support independent display units and exact duration filters. SQL distinguishes saved from running time and uses the Cairo start date for overnight entries. CSV retains canonical seconds.
- T20. Datable Command Center sections update independently. Chromium exercised range isolation, failure and retry, latest-selection protection, and personal Listening access. Live timers and shortcuts show the current snapshot.
- Follow-up. Task analytics applies tracked-time thresholds in minutes, hours or days before status counts and pagination. Search ignores keyless keydown events. The invitation form retains its draft and supports explicit legacy email delivery for a freshly issued active link. Hosted Super Admin code-only invitations still require the newer database policy.
- Final Node 24.22.3 checks passed: TypeScript, ESLint, production webpack build, 69 Node tests, 22 SQL fixtures after replaying 142 migrations, and 22 production Chromium/HTTP checks. Synthetic screenshots are outside the repository in the `portal-v5-t17-t20` visualization folder.

### Database status and remaining verification

The local migrations added by this follow-up are `20261214113137_platform_log_query_and_audit.sql`, `20261214113407_scoped_task_board_duration.sql`, `20261214115232_personal_dashboard_listening_range.sql` and `20261214154913_task_analytics_duration_filter.sql`. The hosted ledger remains 127 migrations through `20261213093341`. Hosted inspection confirmed the missing duration prerequisite and invitation reservation/outbox RPCs. The migrations remain queued locally with the earlier pending chain. Native concurrency, hosted recovery and live mail and push verification are still open. No production invitations or external alerts were sent.

### Resume

Start on local `main` and verify `git status --short --branch`, `git log -2 --oneline` and `git merge-base --is-ancestor codex/portal-remediation main`. Keep the older worktree and recovery stash. The next work is the open matrix in `docs/portal-remediation/regression-matrix.md` and the staging upgrade/recovery checks in `docs/portal-remediation/release-runbook.md`. Run the existing Node 24 local harness and synthetic Supabase browser fixture. For local SQL replay, use `PORTAL_PGLITE_DIST=/private/tmp/marketing-portal-remediation-pai56xlz/pglite-runtime/package/dist node tests/sql/run-pglite.mjs` while that runtime is available. Treat the migration chain as local until hosted recovery, order and compatibility are verified.

## December 14, 2026 Supabase migration and recovery checkpoint

**Status** · The hosted database rollout is blocked at the first pending migration. Read-only checks and the local rehearsal ran from `main` at `4f21933`. No hosted migrations, configuration changes, production test writes, Git pushes or deployments were performed. Only this progress file changed.

- **Ledger** · Supabase project `afabqlqtjaxhqncjezmc` (`jupiterdashboard`, healthy, PostgreSQL 17.12) returned the same 127 versions on the final read, through `20261213093341`. All 127 versions and names match the local prefix. All ledger entries contained recorded SQL. Fingerprints matched 109 entries after normalization of comments, whitespace and statement separators. Fourteen more matched after accounting for outer transaction wrappers. The four remaining entries, `20261130063125`, `20261130063147`, `20261130063153` and `20261130063209`, matched after accounting for the hosted `SET LOCAL lock_timeout = '5s'` prefix. This comparison covers recorded SQL history. The live check compared the bodies, security, volatility, search path and grants for the invitation function and all five existing functions redefined by the first pending migration. All six matched the replayed local baseline.
- **Hosted data preflight** · The first migration's constraint was absent. There were zero Admin or MD membership rows with departments, zero Super Admin membership rows with departments, and zero active privileged invitations with departments. Vault, `pg_cron`, `pg_net` and the Realtime publication were present.
- **Local recovery and regression** · Restored a PGlite snapshot taken after the 127-migration baseline with two synthetic workspaces and one active Admin invitation. Workspace and invitation counts, the invitation RPC body, function grants and RLS policies matched after restore. Applied all 15 pending SQL files in order to that restored database. All 22 SQL fixtures passed on Node 24.22.3. Native PostgreSQL 17 initialization in an isolated temporary directory stopped at macOS shared-memory allocation (`shmget`, `ENOSPC`).
- **First migration compatibility** · The staff form at `origin/main` snapshot `bc727f8` enables Department for Workspace Admin. The old authenticated `public.issue_staff_invitation` payload with Admin and department `QA` succeeded on the restored baseline, then failed with `23514` after `20261213202823_privileged_role_invariants.sql`. The existing unscoped Admin invitation survived. The app revision serving production was not independently confirmed. Pair the verified app cutover with the schema change, or validate a reviewed transitional migration sequence before applying it.
- **Hosted recovery** · The CLI had no Supabase management session. The Dashboard fallback timed out and the project had no development branch available as a rehearsal target. The latest usable hosted backup or PITR window and a restore in an approved disposable environment remain unverified. Use the operator's authenticated Supabase Dashboard or Management API to confirm the recovery point. [Supabase backup and recovery documentation](https://supabase.com/docs/guides/platform/backups)

### Ordered pending versions

`20261213202823`, `20261213203243`, `20261213204029`, `20261213204435`, `20261213204819`, `20261213205236`, `20261213205948`, `20261214102225`, `20261214110406`, `20261214110648`, `20261214110803`, `20261214113137`, `20261214113407`, `20261214115232`, `20261214154913`. The first pending migration remains blocked, so all 15 remain queued.

### Resume the database release

1. Start on local `main`. Check `git status --short --branch` and list the linked project's hosted migration ledger again. Use `git ls-files 'supabase/migrations/*.sql' | sort | tail -15` to confirm the pending order against the list above. Preserve applied history.
2. Obtain the timestamp or recovery window of a usable hosted backup or PITR point. Restore into an approved disposable Supabase/PostgreSQL 17 environment, then verify schema, privileges, policies, representative tenants, active invitations and lock behavior against the hosted baseline. The local SQL harness command above remains available for regression checks.
3. Confirm the active application revision. In the restored environment, verify expected behavior for the old and new Admin invitation, staff access and reporting flows. Resolve the reproduced Admin-with-department break and repeat compatibility checks before sending any production DDL.
4. Once the preceding gates pass, start at the earliest pending migration and apply only the verified safe prefix. After each successful write, re-read its ledger and the affected live catalog. Stop on drift, lock timeouts or failed compatibility. Follow the [manual release runbook](docs/portal-remediation/release-runbook.md) for worker and tenant smoke checks. Leave the application release to the operator.

## Task Analytics database fix

- The duration-form warning is triggered because the live database lacks `public.command_center_duration_tasks`. Read-only preflight confirmed that both new RPC functions and the validator are absent, the six existing authorization functions and 13 required columns are present, and the hosted ledger still ends at `20261213093341`.
- Moved only unpublished SQL. The former `20261214154913_task_analytics_duration_filter.sql` is now the first pending migration at `20261213202822_task_analytics_duration_filter.sql`. It owns the shared duration validator, and `20261213205236_scoped_time_duration.sql` grants access to the validator as needed by the invoker reports. The early migration adds three functions, changes zero data rows, and leaves the unfiltered RPC untouched. The other 14 pending versions keep their order.
- On the restored 127-version synthetic baseline, tested the duration migration by itself. Verified existing-page parity at a zero minimum, inclusive and exclusive bounds, counts, pagination, cross-workspace denial, anonymous and service-role grants, and rejection of reversed bounds. Verified DDL rollback and exact reversal of the three additions before applying the whole 142-migration chain locally. All 22 SQL fixtures passed.
- Resume the database release with the recovery checks above, then apply `20261213202822` independently and verify the hosted ledger, grants and RPC availability. Hold `20261213202823` and its successors until the invitation compatibility and remaining rollout gates pass.

### Hosted recovery follow-up

- Supabase confirmed that the linked project is healthy and belongs to a Free organization. Supabase provides scheduled backup access and the PITR add-on on paid plans and recommends logical exports for Free projects. A separate backup file was not found in the checked workspace and Downloads paths, the available browser session returned to Supabase sign-in, and the local environment has no direct PostgreSQL connection configured. The connector provides no backup inventory or dump tool. [Supabase backup and recovery documentation](https://supabase.com/docs/guides/platform/backups)
- The connector rechecked the exact hosted ledger. It still matches the 127-version local prefix through `20261213093341`, and the live duration RPC is absent. No hosted change occurred. All 15 migrations remain pending, with `20261213202822` first in order.
- Resume with a project-specific logical backup stored outside the repository, or an authorized PostgreSQL connection configured locally so a private logical backup can be taken and rehearsed. Verify the recovery point before applying the isolated Task Analytics migration. The following role-policy migration remains gated on invitation compatibility.

### Task Analytics hosted apply

- The operator authorized applying only the Task Analytics migration without a verified full backup. Supabase applied the exact verified SQL to `afabqlqtjaxhqncjezmc` and recorded it as `20261214164259`. Hosted verification found 128 migrations, with the same 127 prior entries. The new migration's recorded SQL matched the local SHA-256, its three functions were present, and the unfiltered assignment RPC definition was unchanged. Postgres grants the duration RPC to `authenticated` and denies `anon` and `service_role`.
- Automatic approval review blocked a direct edit to change the generated ledger timestamp to the originally planned local timestamp. Kept the hosted record as generated. Renamed the local SQL to `20261214164259_task_analytics_duration_filter.sql` and reversioned the 14 unapplied files to `20261214164300` through `20261214164313`, preserving their relative order. Updated the Google-report fixture and [release runbook](docs/portal-remediation/release-runbook.md) to use the new filenames. The hosted ledger matches the first 128 local filenames by both version and name.
- The signed-in portal returned the expected empty state for “At least 1 hour” without the database-update warning. Supabase gateway logs recorded three requests to the duration RPC, all HTTP 200. The four duration unit and boundary tests and all 22 SQL fixtures passed after replaying all 142 local migrations. Supabase security advisors returned no finding for the new functions.
- Only the Task Analytics migration was applied. No push or application deployment occurred. Resume future database work at `20261214164300_privileged_role_invariants.sql`. Require the hosted recovery and invitation compatibility checks before applying another version. The backup exception was specific to Task Analytics.

## Super Admin private invitations

- Read-only hosted inspection confirmed that the issuer at hosted version `20261214164259` returns `42501` for private Super Admin invitations while permitting the email flow. Isolated that delivery check into `20261214164300_super_admin_private_invitations.sql`. The migration preserves issuer authorization, department checks, rate limits, token handling and verified-recipient redemption. The application uses the same invitation errors for all roles.
- The database regression reproduced `42501` at the hosted baseline. It passed with only the new migration added, and all 22 SQL fixtures passed on the full 143-migration chain. The invitation fixture checks the standard private-link lifetime and rejects issuance by a workspace owner, redemption by a different verified account, redemption with an unconfirmed email, and reuse. Focused Node tests, lint, TypeScript, and the local production webpack build passed. Chromium verified private-link creation and explicit setup email in the production build with a loopback-only Supabase fixture.
- The 14 previously deferred files keep their relative order as `20261214164301` through `20261214164314`. Updated the exact SQL fixture path and release runbook. No hosted migration, push or deployment occurred. Resume at `20261214164300` after the applicable hosted recovery and release authorization checks. The separate role-policy migration remains gated on Admin invitation compatibility.

### Super Admin invitation hosted apply

- Applied only the authorized `20261214164300_super_admin_private_invitations.sql` to `afabqlqtjaxhqncjezmc`. Supabase assigned version `20261214171949`. The recorded statement matched the reviewed migration's SHA-256. The ledger grew from 128 to 129 entries and all 128 prior entries matched. The live issuer changed only its email delivery check. The existing owner, grants, fixed search path, issuer role checks, recipient eligibility and redemption function all matched preflight.
- Recovery evidence is scoped to the changed function. The exact pre-apply hosted issuer is in `/private/tmp/portal-super-admin-issuer-before-NtogMc` with SHA-256 `eeced104da7efd52f624850e743223327a2336d37f85f399a57db26d9baaff20`. The isolated PostgreSQL replay restored the definition and grants, reinstated email-only issuance, and cancelled a synthetic private link issued before the restoration. No production test invitation was created.
- All 129 hosted entries match the local file versions and names. All 22 SQL fixtures passed after replaying the 143 local migrations in order. The hosted security advisor reported no finding for the invitation issuer. The remaining 14 migrations keep their prior order as `20261214171950` through `20261214172003`. Resume at `20261214171950_privileged_role_invariants.sql` only after the Admin invitation compatibility and recovery gates pass. No other migration was applied. Nothing was pushed or deployed.

## Notification, Task Analytics and invitation follow-up

- An expired badge session now returns an empty, uncached count response, clears the browser badge, and stops polling and Realtime. Hidden tabs no longer schedule new polls. Notification feed details and mutations still enforce authentication and the existing authorization checks.
- Task Analytics supports literal title search before duration aggregation, totals, and pagination. It starts its assignment read alongside the dashboard query, uses a workspace/date index, and adds Yesterday and Previous month presets. Date changes reset stale pagination and preserve the other dashboard ranges.
- The invitation screen distinguishes active links opened by the wrong account, cancelled and expired links, and temporary verification failures. Switching accounts preserves the link and successful verification no longer requires re-entering the code. The platform directory offers a separate, confirmation-gated action for unconfirmed, unused email-created sign-ins. The database rechecks authority, provenance, account use and competing invites and revokes the selected active link in the same transaction as removal.
- Added the local migrations `20261214184343_task_analytics_title_search.sql` and `20261214184344_email_invited_account_cleanup.sql`. Both remain pending behind the existing chain. Hosted Supabase was not modified. No existing account was removed, and nothing was pushed or deployed.
- Verification passed on Node 24.22.3. There were 42 Node tests, 23 SQL fixtures after replaying 145 migrations, seven production Chromium and HTTP checks, TypeScript, lint, and the production webpack build. No Strix result artifacts or CLI were available. Verification used defensive application and database regressions.

## Peer Admin deletion and pending rollout

- `20261214185655_workspace_admin_peer_deletion.sql` enables **Delete account** in Manage Users for an eligible peer Workspace Admin. Existing typed confirmation, audit, role, approval and workspace checks still run. The action excludes self, protected roles, and peers with access or records in another workspace. Editing a peer's role follows its existing policy.
- The new regression failed on the prior schema and passed with the new migration. All 24 SQL fixtures passed after the full 146-file replay. The fixture checks the Manage Users flag, actual deletion and audit entry, and denial for cross-workspace, protected-role, self and incorrect-confirmation cases. Diff hygiene passed.
- Hosted verification found 129 entries through `20261214171949`, with 17 local migrations pending. The hosted issuer still accepts the legacy Admin-with-department shape. The first pending version, `20261214171950_privileged_role_invariants.sql`, rejects that shape. Older app source still allows it. A verified hosted backup or an authorized direct PostgreSQL connection for a private backup is still unavailable. No migration was applied out of order, no account was deleted in production, and nothing was pushed or deployed. Resume with verified recovery and deployed-app compatibility before applying the first pending version.
- Resume check confirmed that peer Admin deletion works in isolation after replaying only the 129 hosted versions. The exact live function definitions were captured at `/private/tmp/peer-admin-policies-before-0TZlHs`. Rehearsal restored the previous permission policy from those definitions and recovered a committed synthetic account deletion from a full local snapshot. The hosted ledger remains at 129. Production account recovery still needs a verified database backup.

### Peer Admin deletion hosted apply

- The operator authorized only `20261214185655_workspace_admin_peer_deletion.sql` without a verified full database backup. Applied the exact reviewed SQL to `afabqlqtjaxhqncjezmc`. Supabase recorded it as `20261214205301`. The recorded SHA-256 and both deployed function bodies matched the reviewed change exactly. The prior 129 ledger entries and both sets of function grants matched preflight. The public deletion RPC remains callable only by authenticated users, with the existing checks inside the function.
- Local migration filenames follow all 130 hosted entries. The remaining 16 versions retain their relative order as `20261214205302` through `20261214205317`. All 24 SQL fixtures passed after replaying 146 files. Verification used synthetic accounts and read-only hosted checks. No production account was deleted, no other migration was applied, and nothing was pushed or deployed.
- Resume at `20261214205302_privileged_role_invariants.sql` once recovery and older-app invitation compatibility have been verified. The backup exception was scoped to peer Admin deletion.

## Ordered rollout and legacy Admin invitation compatibility

- Older Admin invitation forms could submit a department that the first pending constraint migration rejected. The unpublished `20261214205302_privileged_role_invariants.sql` now strips the department from a legacy Admin invitation request before storage and normalizes privileged membership on redemption. Already-issued invitation rows keep their original data. `20261214205304_scoped_staff_delivery.sql` retains the same handling when it replaces the issuer.
- Reproduced the original `23514` failure. The isolated 130-migration baseline then showed an already-issued Admin link with a department redeeming into an Admin membership without a department, and both legacy email and private-link requests issuing successfully. Verified the same legacy requests immediately after the scoped delivery replacement. Replayed all 16 pending migrations individually in order and passed all 24 SQL fixtures on the resulting 146-migration schema.
- Read-only hosted checks found no conflicting Admin/MD memberships or active legacy invitations with departments. Cron and HTTP extensions and the Realtime publication were present. Delivery Vault keys were absent. The 130-version hosted ledger still ends at `20261214205301`, and the next migration is `20261214205302`.
- The broad rollout remains pending because there is no verified hosted backup, recovery point, or configured direct PostgreSQL connection to take a private backup. Earlier backup exceptions were scoped to their respective migrations. Resume by verifying hosted recovery and testing the remaining old-app flows against a restored environment. Apply eligible migrations in order and verify the ledger and affected behavior after each. No hosted writes, pushes or deployments occurred.
