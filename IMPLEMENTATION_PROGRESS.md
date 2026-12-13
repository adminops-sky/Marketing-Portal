# Marketing Portal implementation progress

Plan: `/Users/omarkhaled/Downloads/marketing-portal-codex-implementation-plan-skills-db-only-.md`
Base: `bc727f8abb2821bacded553c585fa673fed69d4d`
Branch: `codex/portal-remediation`

## Current task

T13 — Audit route and mutation contracts, cover the absent website catalog contract and finish security/performance evidence. The source checkout was on `main` with 65 tracked paths changed and 23 untracked paths. Those changes are the starting application state. An isolated branch is attached to this chat. Its direct writes are sandboxed, so implementation and checks run in a writable isolated local checkout before verified commits are transferred to the attached branch. The source checkout was neither switched nor staged.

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

## Remaining tasks and dependencies

T13 API/performance → T14 Google Ads → T15 release gate.

## Resume

Read this file, `docs/portal-remediation/baseline.md` when present, and the recorded skill evidence. Check `git log -8 --oneline` and `git status --short` on `codex/portal-remediation`. The working copy for this run is `/private/tmp/marketing-portal-remediation-pai56xlz/jupiter-dashboard-main`; the attached handoff worktree is `/Users/omarkhaled/.codex/worktrees/portal-remediation/jupiter-dashboard-main`. Resume from the current task or next incomplete gate and preserve the source checkout. Use only loopback/synthetic identities in local tests. Remote writes require the database-only compatibility and recovery gates in the plan.
