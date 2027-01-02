# Route, role and action matrix

Baseline **b5461125e3804eb53b034290ca03d8d41a0aa6c4**. Each row below records the expected behavior from the checkout. Runtime combinations remain **pending** unless a result is explicitly recorded in [release verification](release-verification.md), [database evidence](database-evidence.md) or [findings](findings.md). Test names identify relevant coverage, with no pass inferred from file presence.

[Source inventory](source-inventory.tsv) lists the 579 paths from `git ls-tree -r --name-only b5461125`, including 146 migrations, 24 SQL tests, 21 unit test files and eight HTTP or browser suites. It indexes 24 page files, 18 handlers, 102 exported actions in 36 server modules, five inline actions across four more files and 157 TSX sources. The two inline `remove` functions are distinct category and sentiment forms. The last column includes direct literal RPC calls only. Follow imported helpers and SQL wrappers for the rest. A dash means no matching declaration was indexed. This file-level inventory does not establish runtime use, test success or accessibility.

Graphify returned the baseline SHA for `graphify_file_neighbors` and `graphify_tests_for` on navigation, shell, platform landing and time actions. Navigation links to `tests/portal-search.test.ts` through `featureSearchResults`. The other three had no direct or one-caller test link. HTTP, SQL and rendered behavior need separate verification.

## Reading the access rules

The symbols below describe intersections. A visible page never grants a mutation. Check session and approval, actual membership or explicit platform authority, enabled feature, access level, operation overrides, target relationship, current workspace and record ownership. Recheck the same action after disabling the actor or revoking access. Use separate sessions for equal roles with matching assignments, a third with a different department or supervisor, and a second tenant containing similarly named records.

| Actor or condition | Expected boundary |
|---|---|
| Anonymous | Public entry, recovery or connector metadata. Protected pages redirect to sign-in. API exceptions are listed below. |
| Session | Verified identity after the password setup gate. Pending accounts can see their own status and limited notification or invitation surfaces. Missing, disabled and unapproved actors cannot enter an approved workspace. |
| Approved | `authenticated()` in `lib/supabase.ts` checks approval before loading workspace or platform data. User metadata is presentation only. |
| Workspace | Approved actor, valid workspace, readable workspace row, and membership or explicit Super Admin capability. A foreign ID must not confer access. |
| Super Admin | Platform capability via `is_platform_admin`. Uses effective owner policy in workspace views. Keep the platform label and check the actual platform flag for platform-only changes. No ordinary role promotion from a display label. |
| Owner | Workspace authority, department administration, role management, making another member an Owner, and changing an Owner while another approved one stays. Ownership alone does not open platform administration. |
| Admin | Scoped platform directory for actual Admin memberships. Full Staff is separately required for staff management operations. Admins manage department heads and below. Only an Owner or Super Admin manages Admins and Managing directors. |
| MD | Managing director, executive reporting, Team management where enabled, head review. Invites and removes department heads and below, and does not delete or move them. MD alone does not open Platform. |
| Head | Assigned department and reporting scope. Manager, lead, analyst and member task review subject to relationship. Can request team time review. |
| Manager | Departmental lead, analyst and member task scope. Approves the hours of the people who report to them, except across departments. |
| Lead | Departmental member or analyst assignment and review. Approves the hours of the people who report to them, except across departments. |
| Analyst, member | Personal task view, tasks for themselves and own time. A CRM Manager or Team Leader with this role also assigns and reviews for people below them in their CRM teams. Analyst can have additional listening rights. |
| Viewer | Read-only within allowed sections and row scope. Reads the tasks of the own department. No task or timer edits. |
| Custom or renamed role | Apply effective built-in role, feature grants, section levels and operation overrides. Preserve custom label. Re-evaluate after role assignment, archive or revocation. |
| View, editor, full | View is the minimum to open an enabled section. Editor includes full for minimum-level checks. Full has additional configuration or destructive rights only where the action and SQL allow them. |
| Operator | Shorthand below for owner, admin, MD, head, manager and lead, from `taskOperators`. |
| Listening writer | Listening editor or full with owner or admin, or DG department head, manager, lead or analyst. Additional per-action role constraints still apply. |

Source anchors are `modules/workspace/{session,contracts,navigation,features,time-management}.ts`, `modules/google/server.ts`, `modules/notifications/topic-admin.ts`, and the SQL definitions for `workspace_role`, `member_section_level`, `workspace_feature_access`, `can_administer_accounts` and each operation. Account administration requires approved non-OAuth Super Admin or an Owner, Admin or MD membership outside a demo workspace. Test denial before a protected response or state change, including direct submission outside the UI.

## Standalone pages

Paths follow the corresponding `app/**/page.tsx` file. The workspace prefix **W** means `/w/[workspace]`. The notification settings page also passes through the portal layout. Other dedicated W pages enforce their own access checks.

| Feature | URL | Expected actor and action |
|---|---|---|
| F01 | `/` | Missing configuration shows setup. Otherwise approved entry resolves workspace or platform. New workspace requires account administration. |
| F01 | `/login` | Public sign-in and continuation. Existing sessions route by approval, setup and invite state. |
| F01 | `/register` | Public signup, confirmation and safe invite or OAuth continuation. |
| F01 | `/auth/confirm-email` | Public review, explicit verification with valid link credentials. |
| F01 | `/auth/forgot-password` | Public recovery request under budget. No account enumeration. |
| F01 | `/auth/reset-password` | Public entry, valid recovery credentials for change and matching password inputs. |
| F01 | `/auth/staff-invitation` | Public invitation entry. Verify recipient before session replacement. Password setup requires the eligible session. |
| F01 | `/join` | Signed-out choices or authenticated redemption. Recipient, issuer, expiry and password checked again on redeem. A valid invitation approves the account. |
| F01 | `/pending-approval` | Session status, continuation on approval, login on missing user. |
| F01 | `/workspace-access` | Public guidance for a missing database update. A short failure keeps the address and shows Try again there. Workspace link returns through the workspace gate. |
| F02 | `/platform` | Super Admin or actual workspace Admin. Directory scope and pending approval scope are separate. Require confirmed email and an authorized workspace for approval. Only a Super Admin declines a request. |
| F02 | `/platform/users` | Global Super Admin directory. With workspace, require Staff and Super Admin or Admin. Full Staff for edit. Distinguish access removal, successor transfer, account deletion and invitation cleanup. |
| F02 | `/platform/logs` | Super Admin or Admin. Filter, page, hide and restore only permitted events. Visibility changes must preserve audit history. |
| F08 | W`/reports/[report]` | Reports and readable saved snapshot. An owner or admin editor shares it with one person, who opens it also without access to its clients. |
| F14 | W`/admin` | Workspace shortcut to accounts, Team or Staff depending on panel and MD role. Destination rechecks access. |
| F15 | `/settings/account/password` | Approved actor, current user, current password and change budget. |
| F15 | `/settings/account/delete` | Approved account administrator, current email confirmation and last-owner safeguards. |
| F15 | W`/settings/account/delete` | Workspace plus account administration. Deletes own account, distinct from leaving a workspace. |
| F15 | W`/settings/delete` | Workspace owner policy and exact workspace name. RPC rechecks authority. |
| F15 | `/settings/demo` | Approved user can inspect own demo. Creation requires account administration. Removal restricted by demo membership. |
| F17 | `/oauth/consent` | Approved user matching the authorization request. Allow read or explicit management for one eligible workspace and client, or deny. |
| F18 | `/notifications` | Session, personal history, filters and preferences. Approved user for external channel settings. |
| F18 | W`/settings/notifications` | Owner or Admin with full Staff. Preview, edit, archive, pause or enable topics with revision checks. |

## Workspace dispatcher

The remaining page file is `app/w/[workspace]/(portal)/[[...view]]/page.tsx`. All 22 destinations require Workspace. The second path where shown is an accepted legacy alias under W. Unrecognized paths and blocked sections return unavailable. Staff, Departments and Roles do not accept bare view IDs.

| Feature | W path and alias | Read boundary | Actions and additional checks |
|---|---|---|---|
| F03 | root, `/overview` | Workspace | Operators get management sections, others personal sections. Range requests match viewer and enabled section. KPI toggle requires owner or admin and Tasks. Advice uses scoped evidence. |
| F04 | `/portfolio` | Portfolio | Owner or admin with full Portfolio for connect, refresh, select and disconnect. Page-token setup requires full Integrations and Portfolio visibility. |
| F05 | `/listening` | Listening | Current coverage and scoped analytics. Advice requires listening writer and budget. |
| F05 | `/listening/signals`, `/signals` | Listening | Listening writer for review. Full listening owner, admin, DG head, DG manager or DG analyst for keywords and sentiments. Tasks permission separately required for conversion. |
| F06 | `/listening/sources`, `/sources` | Listening | Register as listening writer limited to owner, admin, head, manager or analyst. Edit, approve, schedule and collect as owner or admin editor. Full for deletion and history removal. Check source rights and budgets. |
| F07 | `/listening/competitors`, `/competitors` | Listening | Full writer with keyword roles for categories. Editor and eligible RPC for classification. Owner or admin for comment collection. |
| F07 | `/listening/watch`, `/watch` | Listening | Read alerts in scope. Full owner or admin for dismissal. |
| F08 | `/listening/reports`, `/reports` | Reports | Create with Reports editor and listening writer except lead. Owner or admin with full Reports for deletion. Saved snapshots and export have independent checks. |
| F09 | `/listening/google`, `/googleReports` | Full Integrations owner or admin, or Accounts and Google reports with Google reporting enabled | Read scoped mappings. Manager configuration requires full Integrations owner or admin. Preserve exact distinct totals and published tag history. |
| F10 | `/operations` | Any of Tasks, Time, Accounts, Projects, Campaigns | Task chart and timer visibility checked separately. Range change for mission review requires Tasks. |
| F10 | `/operations/projects`, `/projects` | Projects | Owner, admin, head or manager editor creates. Owner or admin editor updates, full deletes only eligible records. |
| F10 | `/operations/campaigns`, `/campaigns` | Campaigns | Owner, admin, head or manager editor creates and changes. Meta import requires owner or admin editor plus Portfolio and Projects. |
| F11 | `/operations/tasks`, `/tasks` | Tasks and assignment scope | Editor except viewer creates for themselves. Operator editor assigns, and a CRM Manager or Team Leader within their CRM teams. Editor for authorized transition or reviewer. Whoever opens the task reads its comments and files. Full operator and confirmation for deletion. Protect project, campaign, signal, account, lead, deal and assignee scope. |
| F12 | `/operations/time`, `/time` | Time | Personal rows for member, analyst and viewer. Operators may request visible and review. `time_reviewed_by` decides whose hours are in the review. Task report requires Tasks. See timer rules below. |
| F13 | `/operations/accounts`, `/accounts` | Accounts | Owner, admin or MD editor saves and assigns accounts. Full to delete. Full owner for groups. Others receive allowed options only. |
| F14 | `/team` | Team | Scope directory by reporting group. MD full Team can administer eligible reports. Owner or admin staff actions still require Staff. |
| F14 | `/settings/team` | Staff and owner or admin | Full for invitations, permissions, role and supervisor changes. Transfer, deletion, move, resend and cancellation recheck target policy. |
| F14 | `/settings/team/departments` | Staff and owner or admin | Full for creation, editing and deletion with reference checks. The department DG cannot be deleted. |
| F14 | `/settings/roles` | Owner policy | Custom roles and editable built-ins. Super Admin only for built-in permission changes. No deletion of assigned roles. |
| F15 | `/profile` | Workspace | Own profile and photo changes. A member ID requests a scoped read-only team profile. |
| F16 | `/assets` | Assets | Owner, admin, head, manager or lead with editor for upload or replacement and full for deletion. Validate format, revision, size and budget. |
| F17 | `/settings/integrations`, `/integrations` | Integrations | Full owner or admin for configuration, provider, quota and management changes. Whoever opens Integrations sees and revokes their own AI apps. |

Time edits use Time editor access and current SQL scope. The UI excludes MD and viewer from self logging. The live timer uses the session-bound `change_live_timer` RPC directly. The unique index in `20261205132704_workspace_task_analytics_and_controls.sql` is per user, workspace and task, allowing different tasks in parallel. A start or resume on a later Cairo day saves the earlier entry and opens a new one, unless the timer is still running. `20261206212500_task_time_destination.sql` requires a visible, non-cancelled task for starts and locks current state. Exercise simultaneous starts on the same task separately from parallel distinct tasks.

## HTTP contracts

The handlers below map to `app/**/route.ts`. Test malformed input, absent configuration, current and stale authority, hidden foreign records and upstream failures separately.

| Feature | Method and path | Boundary and expected result |
|---|---|---|
| F01 | GET `/auth/callback` | Configured origin, code exchange and validated continuation. Redirect on invalid code. |
| F04 | GET `/api/auth/meta/login` | Full Portfolio owner or admin, session, OAuth configuration and budget. |
| F04 | GET `/api/auth/meta/callback` | Signed state, same user and session, current full Portfolio owner or admin, server token storage. |
| F08 | GET W`/reports/[report]/export` | Reports plus owner, admin, head, manager, analyst or MD. Budget and readable snapshot. |
| F09 | GET `/api/auth/google/start` | Full Integrations owner or admin, enabled workspace, configured origin and budget. |
| F09 | GET `/api/auth/google/callback` | Signed state, user and session match, current manager permission and bounded code. |
| F11 | GET W`/tasks/files/[file]` | Whoever can open the task. Ready file, budget and valid format before signed redirect. Not found for everyone else. |
| F12 | GET W`/operations/time/export` | Time plus Tasks for task report. Same scopes, duration filters and export budget. Reject over 5,000 matches. |
| F15 | GET `/api/me/avatar` | Live approved user and own revision. |
| F15 | GET `/api/workspace-avatar` | Claims and scoped roster RPC with matching workspace, member and revision. |
| F16 | GET W`/assets/[asset]/download` | Assets, workspace-scoped ready record, budget, valid format and current revision before signed redirect. |
| F17 | GET `/.well-known/oauth-protected-resource/api/mcp` | Public discovery for configured connector resource and issuer. |
| F17 | POST, GET `/api/mcp` | POST checks origin when supplied, bearer, issuer, audience, client, role, subject and bounded JSON body. Each tool needs current RPC grants. GET returns 405. |
| F18 | GET, POST `/api/notifications` | Personal RPC. Anonymous count returns 204 while bell or history requires sign-in. POST requires canonical origin and one target. |
| F18 | POST `/api/notifications/device` | Canonical origin, validated endpoint, non-client session, matching viewer for changes and service RPC. |
| F18 | GET `/api/search` | Approved session, optional Workspace, scoped shortcuts and entities. Validate cursor, term and limit. |
| F19 | POST `/api/internal/delivery` | Worker bearer, authorized invitation and channel claims. |
| F19 | POST `/api/internal/google/sync` | Worker bearer, configured Google adapter and current mapping lease. |
| F19 | POST `/api/internal/meta/snapshots` | Worker bearer and service client, due portfolios only. |

The public files are `/robots.txt`, `/favicon.ico`, `/logo.svg`, `/logo-email.png` and `/portal-push.js`. The push worker still retrieves private data through authenticated endpoints. `/api/website/catalog` has no handler and is an intentional 404 test.

MCP read tools cover workspaces, overview, projects, recent topics, competitor classifications and record lists. Management tools cover competitor classification save, project and task creation, update and deletion, task move and review, campaign creation, update and status, source creation and update, signal review and dismissal. Check each tool against the user-token RPCs in `app/api/mcp/route.ts`, `modules/integrations/mcp-tools.ts` and `mcp-workspace-operations.ts`. Management requires explicit consent and current authorized membership. Test revoked grants independently from lost membership.

The [worker map and integration tests](integration-evidence.md) cover the separate POST Edge `collection-scheduler` route, dispatch secrets, classifications, the three internal handlers, schedules, claim limits, provider deadlines, retry and settlement. Hosted settings remain unverified.

## Verification queue by feature

For every UI row above, cross allowed and denied actors with normal, empty, loading, failure, long content, limit plus one and concurrent updates as applicable. Required widths are 320, 375, 390, 768, 1024, 1440 and 1920 px, plus short landscape. Include explicit light, dark and system, mixed Arabic and English, keyboard, touch, 200% zoom, forced colors and reduced motion. Each unrecorded combination remains open. Protocol and worker rows need state and role tests without a viewport. Shared primitives, form controls, menus, charts, date pickers, sheets, loading and error boundaries are indexed in the TSV and exercised through their owning routes.

Test paths below are relative to `tests/` unless prefixed with `modules/`. They identify baseline entry points, including indirect coverage. Use the release log for actual commands, results and any new tests.

| ID | Baseline evidence anchor | Pending scenarios for sign-off |
|---|---|---|
| F01 | `browser/auth-callback.mjs`, `browser/invitation-entry.mjs`, `onboarding-state.test.ts`, `invited-password.sql` | Cross-device recovery, duplicate credentials, wrong account, expired invite and disabled sessions |
| F02 | `browser/portal-v5-regression.mjs`, `platform-log-page.sql`, `workspace-admin-peer-deletion.sql`, `workspace-approval-boundary.sql` | All role edits, final-page deletion, missing options, stale access and approval races |
| F03 | `dashboard-scope.sql`, `dashboard-range.test.ts`, `management-advisor-scope.sql`, `modules/workspace/dashboard-counts.test.ts` | Equal-role scope, independent refresh, stale responses, zero and partial series |
| F04 | `modules/meta/{graph,server}.ts` source only | Mock OAuth, account selection, revocation, rate limits, linked Instagram and snapshot parity |
| F05 | `signal-topics.test.ts` | Filter persistence, pagination, repeated task conversion, human override and classification failure |
| F06 | `modules/listening/{process-collection,web-collection}.ts` source only | Source rights, scheduled versus manual claims, cooldown, quota settlement and large selectors |
| F07 | `modules/listening/{competitor-watch,category-settings}.tsx` source only | Revoked sources, human category override, mixed scripts and stale alerts |
| F08 | `modules/listening/report-snapshot.ts` and report handlers | Snapshot immutability, sharing with one person, cross-tenant export and CSV formula safety |
| F09 | `google-report-scope.sql`, `google-providers.test.ts`, `modules/google/report-math.test.mjs` | Grant revocation during sync, client switches, partial coverage, throttling and distinct users |
| F10 | `browser/portal-v5-regression.mjs` dashboard subset | Project and campaign lifecycle, dependencies, selected ID beyond page and independent totals |
| F11 | `time-duration-report.sql`, `browser/portal-v5-regression.mjs` | Concurrent transitions, hierarchy, denied direct edit, board keyboard and long task content |
| F12 | `modules/workspace/time-management.test.ts`, `weekly-hours.sql`, `time-duration-report.sql`, `logged-time.test.ts` | Fortnight review, saved filters, double start, stale tab, DST and 5,001-row export |
| F13 | `modules/workspace/account-actions.ts` source only | Archived references, group assignment, historical logs, concurrent edits and unrelated workspace |
| F14 | `staff-invitation-lifecycle.sql`, `scoped-staff-delivery.sql`, `team-roster-boundary.sql`, `privileged-role-invariants.sql` | Delivery retry, rotation, role changes, custom overrides, same-role peers and last-owner transitions |
| F15 | `browser/theme.mjs`, `browser/api-contracts.mjs` | Avatar revision, invalid photo, self-deletion guards, session revocation and demo isolation |
| F16 | `modules/integrations/assets-actions.ts` and download handler | Invalid content, size limit, stale revision, forbidden download, replacement and cleanup |
| F17 | `app/oauth/consent/actions.ts` and connector handlers | Issuer, client, audience, consent revocation, grants per operation, credential masking and bounded AI failure |
| F18 | `search-scope.sql`, `individual-notifications.sql`, `notification-external-channels.sql`, `browser/portal-search.mjs`, `browser/notification-delivery.mjs` | Cross-tab updates, rollback, reconnect, short history, pagination and authorization after search |
| F19 | `modules/notifications/delivery-policy.test.ts`, `scoped-staff-delivery.sql`, `google-report-scope.sql` | Synthetic duplicate dispatch, provider timeout, crash after success, stale token and backlog age |

## Candidate verification overlay

This section updates the baseline queue. All results are local. “Rendered” means the page was requested directly, the expected heading and selected content were present, and layout was checked. A rendered empty state exercises neither a successful provider fetch nor all mutations. See [release verification](release-verification.md) for actor coverage and the [register](findings.md) for corrections.

| Feature | Evidence obtained | Remaining gate |
|---|---|---|
| F01 | Callback rejection, public setup instructions, account change on an invite, pending and disabled redirects, password and invitation SQL | Real Auth recovery, interrupted verification and multi-device sessions |
| F02 | Platform controls, stale page recovery, scoped removal, logs and filters, approval and privilege SQL | Approval and destructive action races, live audit outcomes |
| F03 | Independent range reads, failed refresh and retry, stale response protection, personal listening, chart width and content bounds | Representative charts with many series and field performance |
| F04 | Portfolio rendered, restricted actor denied provider entry, unconfigured callback handled | Meta account selection, token refresh, daily totals and revocation |
| F05 | Listening activity and empty signals, filter at source 101, topic tests | Real evidence correction, classification and repeated conversion |
| F06 | Source paging, previous run naming, worker deadlines, cooldown, charge and settlement cases | Scheduler races, quotas, recovery after provider acceptance |
| F07 | Competitor and crisis empty states, permission-denied screens | Nonempty classification and stale alert workflows |
| F08 | Report page 51, snapshot windows, approved CSV, formula escaping, member export denial and wrong workspace | Immutable provider-backed evidence |
| F09 | Google empty state, denied entry, disabled callback, resource and scope tests | Live grant and mapping changes during synchronization |
| F10 | Mission Control, project detail and 101st record, create/edit visibility and empty campaigns | Full mutation lifecycle and large project selectors |
| F11 | Fixture task, list and board display, assignment scope, logged durations and dashboard analytics | Simultaneous transitions, full board keyboard and touch edits |
| F12 | Note units, timer and manual task 151, review policy, stored seconds, Cairo midnight, 5,001-entry export rejection | Native concurrent sessions, offline recovery and DST transition matrix |
| F13 | Empty client registry and denied route, time account option fixture | Archive, reassignment and historical group lifecycle |
| F14 | Staff, roles, departments, team, private invitation link and email options, custom and revoked role SQL | Concurrent invitation issuance, real delivery and audit recovery |
| F15 | Profile, notification topics, theme startup and storage, account password and demo screen captures | Avatar revision, self-deletion and live demo isolation |
| F16 | Files empty, missing and ungranted downloads, local asset input cases | Real signed file expiry, invalid object replacement and orphan cleanup |
| F17 | Integrations rendered, disabled local connector, consent and management grant SQL | Real issuer, client, OAuth and consent transport |
| F18 | Search keyboard, focus, session switch, notification history, delivery, preferences and device cases | Hosted reconnect, multi-tab rollback, actual push and email |
| F19 | Mocked settlement, scheduled worker authorization and aggregate response, delivery policy and SQL | Native leases, queue age, rate budgets and production observability |

## Current follow-up cases · 16 December

| Surface | Scope | Evidence |
|---|---|---|
| Platform pending invitations | Super Admin across eligible workspaces, admin only under existing staff authority. Member listing empty. Revocation keeps cancellation time and actor. | platform-pending.sql, seed/permissions.sql, seed/concurrency.mjs |
| Permission groups | Owner or platform identity with full staff permission. No assignment to self, owner or platform administrator. Explicit denials and per-action limits remain effective. | workspace-access-followup.sql and [decision rules](access-followup.md) |
| Command center | Eight manager sections for the owner, four personal sections for an analyst, three for a member without listening. Mission Control has a separate task period. | seed/browser.mjs dashboard, seed/dashboard.sql |
| Time | Owner, both admins, head, manager, lead, analyst and assigned member had manual entry. MD and viewer had no personal entry. Denied member got 404. Taskless and unassigned member received destination guidance. | seed/browser.mjs controls, seed/permissions.sql, workspace-access-followup.sql |
| Legacy settings and Time | Missing diagnostic columns retry the same authorized mapping query with base columns. A missing capability function uses existing workspace limits. Denial, timeout and null results stay closed. | seed/browser.mjs compat, time-management.test.ts |
| Reports and personal inbox | Role and reporting relationships are checked separately from immutable notification ownership. Legacy unaddressed events stay hidden. | seeded legacy.sql, SQL dry run, [native tests](native-followup.md) |
