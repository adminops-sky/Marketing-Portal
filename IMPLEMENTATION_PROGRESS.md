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
