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
