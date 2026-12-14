# Marketing Portal remediation

Local `main` was fast-forwarded from `bc727f8` to the recovered implementation at `5582207`, using snapshot `a1654c8` to reconcile the original 88 changed paths. The original dirty tree and older progress checkpoint are retained in the local stash `Preserve main before integrating recovered portal implementation`. The release follow-up commits are visible in local history. No remote Git operations, Vercel deployment or CI/CD workflow was triggered.

## Status

| Task | Implementation and evidence |
|---|---|
| T01–T02 | Baseline inventory, real hydration root cause, pre-paint theme script and nonce coverage. Real extension profile remains open. |
| T03–T04 | Privileged role invariants, authorization and Team contact scoping. Local SQL verified. Remote compatibility and full route/role coverage remain open. |
| T05–T06 | Canonical origins, confirmation template, invitation state and recipient binding. Hosted cross-device flows and provider Auth settings remain open. |
| T07–T08 | Administrative resend, durable delivery attempt tracking, manual invitation links, scoped approval and revoked/disabled identity checks. Automatic retry, hosted SMTP and native concurrency verification remain open. |
| T09–T10 | Immutable invitation IDs, avatar fallback, durable inbox recipients, isolated reads and polling announcements. Realtime and Web Push/email channels remain open. |
| T11/T11-B | Team-scoped weekly targets, duration controls, task aggregates, log filters and bounded CSV export. Full authenticated browser/export matrix remains open. |
| T12/T12-B | Lyra and mobile refinements, scoped search, direct record selection and keyboard palette. Public viewport matrix and synthetic member palette verified. Authenticated coverage remains partial. |
| T13–T14 | Local API audits and negative tests. No local catalog consumer exists. Google v26 entitlement, revoked auth and scope classification, operator diagnostics and pause of automatic permission retries. Live Google and npm registry audit remain open. |
| T15 | Local verification, independent review, migration classification and handoff. Hosted recovery/compatibility and remaining regression cases prevent unconditional release sign-off. |

## Access and state

| Role | Verified scope model |
|---|---|
| Super Admin | Explicit platform capability. No department. Only an eligible Super Admin can supervise another Super Admin. |
| Owner | Workspace ownership, distinct from platform elevation. Existing ownership protections remain. |
| Admin | Authorized workspace and staff roles, no department, no Super Admin escalation. |
| MD | Executive capabilities in assigned workspace, no department. Existing scope-specific administration preserved. |
| Head, Manager, Lead | Team contacts follow reporting groups. Targets follow explicitly managed reporting chains, with role checks. |
| Member, Analyst, Viewer | Approved workspace membership and feature permissions; directory limited to assigned team. Viewer mutations remain subject to existing read-only policies. |

A signed-out invite shows identification choices without account lookup. Verified recipient setup precedes password completion if required. An approval selects an existing eligible workspace and leaves activation to the authorized recipient. Acceptance is transactional and consumes the invite. Revoked, expired, suspended and mismatched identities do not activate membership. Delivery attempt state is separate. Future notification events keep a recipient snapshot, and read state checks recipient identity and current permission.

The two reproduced UI defects had different causes. The old pre-paint code depended on the Next.js runtime queue, and invitation rows used email plus timestamp even when two immutable invitation IDs differed. The new changes have distinct browser and data tests.

## Evidence and release dependencies

- [Baseline and architecture inventory](baseline.md)
- [API audit and local search latency](api-audit.md)
- [Regression matrix R01–R59](regression-matrix.md)
- [Security audit](security-audit.md)
- [Skill usage and independent review](skill-usage.md)
- [Migration classification and manual release runbook](release-runbook.md)

The remote project still reports 127 migrations through `20261213093341`. No database change was applied. The eight local migrations include compatibility-sensitive authorization, contacts, notification and provider scheduling behavior. Verified backup/restore readiness and deployed-version compatibility are missing. Consult the runbook before applying any version. For search, the local synthetic server p95 was 125.10 ms, excluding network and debounce.

## Final local checks

| Check | Result |
|---|---|
| `npm run typecheck` and `npm run lint` | Exit 0 |
| Node test runner with the React server condition | 53 passed |
| Clean SQL migration replay and scoped fixtures using `tests/sql/run-pglite.mjs` | 135 migration files and 20 SQL fixtures passed |
| `npm run build` with synthetic loopback runtime configuration | Exit 0, Next.js 16.4.6 on Node 26.13.1 |
| Chromium and production HTTP contracts | Eight passed. Public viewport checks covered six widths in light and dark. The authenticated search fixture verified keyboard navigation and saved mobile and desktop screenshots. |

Four important independent review findings were addressed. SQL regressions now cover the approval guard, competing invitation history and a platform reviewer's inbox. Manual Google sync carries allowlisted diagnostics through the integration settings rather than raw provider responses. The scheduler SQL case verifies automatic permission pause and explicit manual recheck.

## V5 local continuation

| Work | Result |
|---|---|
| T07 | Durable invitation retry uses bounded leases, existing Supabase Auth mail, and encrypted setup links bound to the current invitation digest. Administrative lists expose delivery and invitation state separately. |
| T10 Realtime | Authenticated browsers subscribe to a personal, opaque wakeup row. SQL RLS verifies the recipient, current authentication session and account approval. The inbox fetch remains the source for unread state. |
| T10 Web Push and email | External channels are opt-in. The app binds Web Push to the current browser and session, and rechecks active access, preferences and read state before the worker sends. Browser and email alerts use generic copy. |
| T16 | Namespaced the search and notification keys across shared headers. Local Chromium checks covered re-render and account switch. |

Node 24.22.3 passed TypeScript, ESLint, the webpack production build, 64 Node tests, 21 SQL fixtures after replaying 138 migrations, and 13 Chromium/HTTP checks. PostgreSQL replay uses PGlite, and browser transport and provider fixtures use synthetic accounts and addresses. Hosted Realtime, SMTP, notification email and OS-level Web Push require authorized staging verification. The database ledger still ends at `20261213093341`. The eight prior remediation migrations and three continuation migrations remain local. The V5 regression matrix records the other open work, including full role removal, User Logs and staff UI, duration display controls, and independent Command Center date filters.

## T17–T20 follow-up

| Task | Implementation and evidence |
|---|---|
| T17 | The platform workspace directory offers scoped membership removal independently of global account deletion. The existing transactional RPC handles ownership transfer, workspace-scoped cleanup and audit. Chromium exercised all role labels and scoped confirmation. PostgreSQL tests covered transfer, self-removal, lower-role denial and custom-role dependencies. |
| T18 | User Logs now has a bounded, compact record list, authorized result counts, Cairo date filters and stable timestamp/ID pagination. Display removals stay personal and write an audit entry. Staff removal uses the same accessible row menu and confirmation patterns. |
| T19 | Tasks, Task Time and Time Log offer separate Auto, Minutes, Hours and Days display. Tasks uses the caller’s RLS and applies aggregate duration filters before pagination. Closed time is assigned to its Cairo start date and running time stays out of the totals. CSV retains canonical seconds. |
| T20 | Date changes fetch their own section, retain other selections in the URL and leave the rest of the dashboard usable during a failure. A user can reset a single section. Current timers, account/source inventories and shortcut lists use current state. |

### Dashboard date bases

| Section | Date basis |
|---|---|
| Team totals | Tasks by creation, hours by entry start. Roster, projects and client directory counts are current. |
| Member progress | Task creation and recorded completion history. |
| Task analytics | Task creation. The assignment list, status counts and pagination share the same Cairo interval. |
| Team performance | Tasks by creation, hours by entry start, and current roster with scheduled weekly targets. |
| Assigned projects | Existing projects with tasks created in the selected range. |
| Client accounts | Current account assignments, task creation and entry start. |
| Listening analytics and personal listening | Signal collection time. Assigned sources and last provider sync are current. |
| Management advisor | Recorded transition and review history with a backlog snapshot at the selected cutoff where available. |
| Personal totals | The task cohort is date-filtered. Project and listening cards show current totals. |
| Work queue and task progress | Tasks created during the selected Cairo interval, grouped according to current status. |
| Mission Control | Task progress has its own date range. Active timers and navigation shortcuts describe current state. |

Local production verification used Node 24.22.3. ESLint, TypeScript, the webpack build, 69 Node tests, 22 PostgreSQL fixtures after replaying 142 migrations, and 22 Chromium/HTTP checks passed. Screenshots were captured at 320 and 1440 pixels. The regression matrix records the hosted, concurrency and accessibility gaps that still need verification.

Task analytics applies tracked-time thresholds and preserves the exact seconds when the display unit changes. The filter and responsive table were checked with the Search keyless-event case and the legacy invitation flow. The invitation form preserves the draft after a rejected submission. The email regression used a mocked provider.
