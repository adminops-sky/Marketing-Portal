# Permission groups, invitations and social accounts

17 December 2026 · Local main at `b5461125e3804eb53b034290ca03d8d41a0aa6c4`. The owner authorized database updates to the main jupiterdashboard project and confirmed an independent backup. The application remains local. No hosted workflow, app release, role impersonation, provider activation or production seed.

## Reported failures

The platform invitation form and the permission editor both depend on `workspace_permission_groups(wid,member)`. Company profiles use `social_accounts(wid)`. Neither function existed at version 20261214205301. A stale local schema reproduced SQLSTATE 42883. The live API had returned HTTP 404 for both. The latest aggregate log check found the following results on the same project.

| Read | Earlier 404 responses | Subsequent 200 responses | Independent anonymous check |
|---|---:|---:|---|
| Permission group catalog | 29 | 4 | 401, SQLSTATE 42501 |
| Company account directory | 21 | 2 | 401, SQLSTATE 42501 |

The response counts are observed requests. They do not establish an individual user's identity or visual experience. Anonymous calls to the invitation workspace picker and Time capabilities also returned 401. The authenticated role has execution grants on all four. Actual saves and identity switches were exercised locally.

## Database release and recovery

The application URL, project metadata, migration prefix and routine bodies agreed. The CLI listed no physical backups or PITR. Recovery relies on the separate backup the owner confirmed. It was not restored during this session. No Supabase development branch was available.

- The first 130 versions were an exact prefix. The 548 public and private routine bodies matched the native replay by sorted hash `c083e7eb1424f4686b9fd1d33c677eb3`. Privileged department conflicts and running Google jobs were both zero. Vault and Realtime were present.
- The version-preserving Supabase CLI ran against an isolated manifest of the reviewed files, with a fresh dry run before each update. The first ten versions applied through 20261214205311. Hosted PostgreSQL denied the request JWT setting in 20261214205312. The failed version was absent and left no channel tables or push RPC. All 580 function bodies matched the local checkpoint.
- The corrected notification worker checks the saved recipient, active account, current membership, feature scope, preferences and resource relationship directly. It leaves request claims untouched. Delivery scheduling is a separate owner step. The compatible upgrade rehearsal and regression passed before resuming. The remaining 18 files applied. The CLI warned that standalone SET LOCAL lock timeouts were ineffective outside explicit transaction blocks. No timeout or remaining failed migration was observed.
- A final migration pinned the section helper search path and kept the four public social functions as invoker wrappers around private implementations. Live Supabase now has **159 of 160** repository versions with no additional remote versions. Review the [release ledger](release-verification.md) before any further change.
- **Deferred** `20261215110001_google_reporting.sql` would disable one active Tag Manager sync, retire its API and alter constraints. It must remain pending until a coordinated cutover. The current application supports the older settings projection. Do not run a blanket migration push, repair the ledger or enable a new Google worker against an unreviewed contract.
- Post-update counts matched the initial two workspaces, 17 memberships, 22 tasks, 15 time entries, one active Tag Manager mapping and one stored Graph observation. RLS is on for the new group, app and social account tables. Only service role can read or save OAuth credentials or claim social jobs through the exposed API. No app pairs were installed by this work.
- The follow-up advisor check removed the mutable path finding. Existing warnings remain for leaked-password protection, 78 signed-in executable definer functions and a permissive policy overlap. These findings require individual review. No Auth settings were changed.

## Scope and evidence

| Plan | Implemented change | Checks and limitations |
|---|---|---|
| 1 | Shared validated catalog in `modules/workspace/permission-group-data.ts`. Empty, forbidden, expired, missing schema and transient errors stay distinct. | `portal-boundaries.mjs`, `workspace-access-followup.sql`, real local PostgREST. No fallback grants. Hosted reads succeeded. |
| 2 | `section-access-row.tsx` and the role forms share Visibility and Access level. Audited, revision-checked writes for built-in and custom settings. | `workspace-role-sections.sql` and seeded roles workflow. Tested stale writes, protected owners, another workspace, downgrade during a timer, group ceiling, custom create/edit and reload. |
| 3 | `app/platform/invitations/new` selects the workspace, role, department, reporting manager, authorized groups and delivery. Changes preserve identity and clear scoped choices. | `platform-workspace-invitations.sql` and `portal-v5-regression.mjs` cover scoped selection, existing membership, private link and separate platform invitations. The model has one workspace per invitation and optional departments. No independent team relation exists. Email transport remains external. |
| 4.1 | Compact Notifications header and filters, independent scrolling, active tab, retention message and empty state. | The Apply button ended 42 CSS pixels below Date at 768, 1024, 1440 and 1920 in both themes. Final offset within two pixels. Keyboard End, pagination, 320–1920 widths and automated mobile checks passed. |
| 4.2–4.5 | Retained earlier directory, dashboard, Google and Time changes. Isolated unsupported optional GA4 groups from core compatibility checks. | [Google evidence](google-followup.md), [Lyra evidence](lyra-refresh.md), independent dashboard range and retry tests. A full live provider comparison remains open. |
| 4.6, 5 | Server-only OAuth settings, per-account statuses and provider controls in Integrations. Corrected empty TikTok revoke responses, bounded refresh under lease, optional profile totals, Instagram fallback and blank Meta Graph version. | `social-apps.sql`, `social-scope.sql`, `social-providers.test.mjs`, `feature-routes.mjs`. Fixture tests cover save, reload, denied callback and replay. Production grants unavailable. |
| 6–9 | Local dependency audit, rollback performance measurements, clean build and scoped Supabase updates. | See measurements below. The [larger requirement register](requirements-matrix.md) is an earlier checkpoint. No percentage was inferred from test counts. |

The effective resolver first requires a valid account and workspace. Existing role visibility and individual settings still govern the ungrouped decision. An applicable group deny or explicit block wins over a group grant. Member and read-only limits remain in force, and the new role cap can only lower the result. Staff and Integrations remain outside group grants. A Super Admin configures built-in section rules. The Owner retains custom roles and existing name and lifecycle controls. Role changes do not transfer ownership or platform authority.

## Primary role and multiple permission groups · 20 December 2026

Keep one primary built-in or custom role per workspace. Additional duties can use several permission groups. Reporting relationships, record scope and review authority remain governed by the existing role and reporting rules. Changing groups cannot transfer ownership, grant workspace deletion, assign platform access or grant Staff or Integrations permissions.

1. As an authorized owner or Super Admin, open **Workspace roles → Permission groups** and create a group for each recurring duty. Set only the relevant sections.
2. In **Staff management**, open the member’s permissions. The editor shows the primary role and links to group setup if no active groups exist. Choose the groups and use **Preview permissions**. Changing the selection hides the previous preview.
3. Check the effective levels and their sources before **Save group assignments**. Removing a restrictive group may restore access. Review the resulting preview when removing groups too.

A browser fixture verified that two group revisions survive a save and reload with the same primary role. A separate workspace with no groups offered setup without carrying over either selection. The SQL regression verified that assigning two groups preserves role, department and supervisor and does not add deletion or platform rights. It also rejects group definitions targeting Staff or Integrations. Both the isolated migration replay and the native PostgreSQL transaction passed. No change to the hosted schema or real member assignments was needed.

## Provider data

One legacy Facebook Page has a saved Graph observation, a Page-only grant with an access error and no linked Instagram identity. There were zero new company mappings. A connection must be authorized before a real refresh. Mapping or renewing a matching Page or Instagram identity imports only real, same-workspace Graph totals with conflict protection. It preserves zeros, skips missing data and never replaces a saved observation with an import. No eligible mapped identity existed for a live backfill. The scheduler's normal settlement upserts by account and observation day. TikTok content uses publication times and observed lifetime counts. No historical follower totals were synthesized.

Use [Social accounts setup](../social-setup.md) for credential fields, consent, callback details, grants and post-authorization checks. Use [the delivery runbook](../portal-remediation/release-runbook.md) after the owner has verified the application and channels. Keep scheduled delivery off until then.

## Local verification

`npm run test:ci` in an isolated copy excluded all real environment files. It ran ESLint, TypeScript, 106 Node results, all 160 migration files, 33 SQL fixture files, 318 RPC and 23 table contract comparisons, a local production build with 40 static pages, five HTTP cases and 80 Chromium results including 22 nested route checks. No skipped cases. SQL assertions, contract comparisons and repeated widths are separate measurements. The native PostgreSQL runs used local Auth and Vault stand-ins. A second server could not start because of the macOS shared memory limit. The existing private socket server supported the upgrade and browser runs.

`node tests/architecture.mjs` inspected 326 source files and 1,325 import edges. No cycles, unresolved imports or server-only client imports were reported. Graphify covers the base commit. The changing index was checked locally. The implementation used Superpowers diagnosis and test guidance, Supabase and Postgres guidance, Ponytail, React guidance and installed Next documentation. The design review used shadcn Base Lyra, frontend design, Unslop and written Impeccable guidance. The native Impeccable engine was unavailable. Measurements are unscored.

The three local profiles passed `tests/seed/validate.sql`. Each has four workspaces, 50 identities, 49 memberships and 12 explicitly marked demo social profiles without credentials or scheduled jobs. Minimal, realistic and stress contain 32, 320 and 1,600 tasks and 64, 1,600 and 8,000 time entries respectively. No listening signals or market intelligence data were added.

On the realistic profile, `tests/seed/check-current.sh connections compat matrix rtl` exercised the production build with PostgreSQL 17 and PostgREST. Seven signed-in checks confirmed visible group options in the invitation picker, group lists and company navigation for two identities, and restricted credential controls. Google reporting and Time entry controls loaded. All 28 destinations returned 200 at the expected paths. Both themes at 320, 390, 768, 1024 and 1440 pixels produced 280 LTR and 280 forced RTL layout checks without document overflow or recorded page errors. Axe found zero violations in 56 LTR scans at 390 pixels. These are repeated observations. Forced direction does not test Arabic translations. Automated scans cannot establish full WCAG conformance.

### Performance

An initial role implementation increased the quiet stress medians from 573 to 610 ms for Time and 1,628 to 1,757 ms for the inbox. Repeated platform-level resolution was unnecessary once workspace visibility and platform authority had been checked. The final comparison used one warm-up and five timed reads per query in isolated, rolled-back transactions on each profile. The before case used the 156-version template. These are local query medians, not field latency.

| Profile and read | Before, ms | After, ms | Same count |
|---|---:|---:|---:|
| Realistic Time | 124.11 | 103.18 | 400 |
| Realistic inbox | 324.29 | 270.69 | 1,923 |
| Stress Time | 585.38 | 457.76 | 2,000 |
| Stress inbox | 1,653.59 | 1,373.61 | 9,287 |

### Evidence register

Local evidence is under `/private/tmp/portal-role-resume-1217`, outside Git. It can be removed by the operating system.

- `compatible.log`, `native-final.log`, `pglite-160.log`, `native-social-trial.log` and `verified.log` cover upgrade, native and application checks. The native 33-file pass preceded the managed worker correction. The affected worker fixture was repeated on the corrected compatible upgrade. The final social fixture ran in a rolled-back native transaction. The full final SQL suite ran on PGlite.
- `checked-dry.log`, `apply.log`, `resume-dry.log`, `resume-apply.log`, `social-dry.log` and `social-apply.log` record the live sequence and recovery from the failed version.
- `notification-red.log`, `credential-red.log`, `ci-shots/history-dark-1024.png`, `verified-shots/history-dark-1024.png`, `verified-shots/social-settings-1440.png` and `verified-shots/platform-workspace-invitation.png` cover the UI work.
- `seed-roles.log`, `seed-check.log`, `connections/`, `arch.json`, `validate-portal_demo-*` and `perf-160-*` cover the seeded workflows, structure and timings.
- `matrix/results.json` and `rtl/results.json` contain route, status, heading and layout results alongside screenshots.

### Manual handoff

Refresh the affected pages against the updated database. After reviewing the staged application and open gates, the owner can release it separately. Test an invitation with a fresh account in the intended workspace, reload role settings and verify the company directory with a restricted account. Configure approved apps in Integrations, renew provider consent and compare two successive syncs against the same source account and date. Keep delivery scheduling off until the worker and its channels have been verified. Keep the Tag Manager migration out of the release until the active connection has an agreed replacement. Manual Safari, assistive technology and field performance checks remain open.
