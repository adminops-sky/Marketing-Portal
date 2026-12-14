# Skill usage

## T01 — Baseline

- Read Find Skills and checked the installed inventory, official skill directory and enabled tools. Selected Playwright CLI and Codebase Design for later browser and boundary checks. No external skill installed. UX Pilot is unavailable, so use the implementation plan's Lyra and local-browser fallback.
- Read Superpowers Using Superpowers, Using Git Worktrees, Executing Plans, Systematic Debugging, Test-Driven Development, Writing Good Tests and Verification Before Completion. Captured the incoming dirty state, created and attached the isolated branch, ran baseline tests, and recorded failure evidence before editing. The task extraction script rejects the supplied T-numbered headings. Use the original section headings in the persistent ledger.
- Read Supabase, checked the current changelog and confirmed the project by configured host plus connected metadata. Queried history, schema summaries and advisor results with no remote writes. Version parity and findings are recorded in the baseline.
- Read Ponytail and Codebase Design. Inventory the current interfaces and use existing policy, session, navigation, reporting and UI components where possible. Existing lint, TypeScript, 36 Node tests and the production build passed at baseline. Browser fixtures and SQL replay are tracked separately.

## T02 — Hydration and theme

- Used Superpowers Systematic Debugging and TDD, Playwright CLI guidance and the installed Next.js script, layout and CSP references. Applied the React Best Practices rule for running a synchronous saved-theme bootstrap before hydration.
- The new browser regression failed against the baseline because the theme was unset when framework script requests were blocked. The initial `next/script` rendered a bootstrap queue consumed by the runtime. A static nonce-bearing script in the server root head applies the theme earlier. The hydration exception remains limited to the root HTML element.
- Green on development and locally served production: two browser tests in each mode, including persisted/system themes, refresh, storage synchronization and nonce rotation. Lint, 36 Node tests, and the production build passed. A real extension profile remains unverified.

## T03 — Privileged roles

- Used Superpowers TDD and Verification Before Completion, Supabase and Postgres Best Practices (constraints, least privilege, RLS), both Frontend Design briefs, shadcn UX, and Impeccable Operate with the project design files. The Impeccable native engine could not start, so its reference guidance was applied directly.
- RED: the new SQL fixture reached the real database and failed because Admin accepted a department. It now covers Admin/MD versus ordinary department assignment, promotion from a department-bearing role, valid and invalid supervisors, and cycle prevention. Existing access and invitation fixtures now explicitly reject an ordinary workspace Admin as supervisor for a Super Admin invite.
- Applied an additive migration and server validation for role/department invariants, plus conditional Lyra fields in staff, team and platform UI. The existing workspace Owner role and platform capability remain separate. The hosted preflight query found zero affected existing Admin, MD or Super Admin department rows.
- GREEN: 128 migrations and ten integrated transaction/RLS fixtures passed on synthetic local PGlite. Root lint, typecheck and 36 Node tests passed. The migration is deferred for compatibility with the current app's legacy role forms and unverified hosted recovery checks.

## T04 — Team authorization

- Used Superpowers TDD and Supabase/Postgres RLS, policy and grant guidance. RED: as a synthetic authenticated Member, the legacy directory returned a contact on another reporting team. GREEN covers both roster RPCs, direct member rows, task people, avatar and profile contacts, an unassigned Member, a Manager of another team, a pending account and a foreign workspace.
- Reused the existing reporting relationship table. Team contacts follow assigned reporting groups; approved Admins/Owners retain their workspace roster. Kept the operational profile scope separate from contact fields. Existing SQL fixtures still passed.
- Verified 129 migrations, eleven integrated SQL suites, TypeScript and diff hygiene. Treat `20261213203243_team_roster_boundary.sql` as compatibility-sensitive because it narrows existing directory and assignment-picker reads.

## T05 — Auth origins and callback

- Used Systematic Debugging, TDD, Supabase SSR and the installed Next.js Route Handler/header documentation. Verified the SSR library uses PKCE and reviewed the current Supabase token-hash template.
- RED: the origin contract accepted the retired preview, and the built callback response sent the global referrer header. Differentiated canonical config from request origin, bounded callback codes, and configured strict-origin for auth form routes with no-referrer on the callback. Added signup token-hash confirmation alongside the legacy PKCE callback.
- GREEN: three auth-origin tests and fourteen provider tests passed. The local production HTTP regression passed with forged host headers and an invalid code. Hosted Auth Site URL, provider redirects, SMTP and actual email-based cross-device confirmation remain operator verification.

## T06 — Invitation entry and identity binding

- Used Systematic Debugging, TDD, Supabase SSR/Auth and Playwright. RED: the built app redirected a signed-out invitation to sign-in and offered no setup entry. The pure next-step tests cover unverified visitors, password-required accounts, established users and mismatched or unavailable recipients.
- The join page now chooses a safe setup or sign-in route without looking up account existence. Verified sessions use the recipient RPC before showing acceptance or setup. A staff email link can no longer replace another account's session silently.
- GREEN: three state tests, typecheck, local production build, and signed-out Chromium invitation/callback tests. Existing SQL fixtures cover expiry, revocation, recipient checks and activation guards. Real GoTrue account-switch and cross-device email delivery remain unverified.

## T07 — Setup email delivery

- Used Superpowers TDD, Supabase, Email Best Practices and Postgres least-privilege guidance. Read the provider reliability reference and current Supabase SMTP and Auth rate-limit docs.
- Removed the public resend action. The administrative action rotates the code under the same workspace lock used by revocation. Authenticated actors must have authority over the invitation and its role. A private attempt record deduplicates delivery per version and stores a sanitized outcome. Ordinary password recovery remains separate.
- Explicit link-only delivery is available to authorized Super Admin invitations. A link always requires the matching verified recipient. Provider acceptance stays separate from invitation and inbox delivery. When a request's provider status is uncertain, the UI supports a scoped retry after cooldown with a new code. An automatic delivery worker and actual SMTP verification remain open.
- Green: 130 migrations and twelve integrated SQL fixtures, including protected rotation, stale code, duplicate attempts and 429 cooldown. Lint, typecheck and 43 unit tests passed. Added a public-route browser regression for the full release run.

## T08 — Approval scope and revocation

- Used Superpowers TDD, Supabase/Postgres role checks and Lyra form controls. RED: a banned account still resolved as approved under the legacy data check. The new approval action requires a selected, currently eligible workspace and rechecks it under the workspace lock. The revoked-link eligibility check also enforces current Auth status.
- The pending page explicitly distinguishes suspended accounts and refreshes approval while visible. Approval leaves invitation acceptance and password completion to the verified recipient.
- GREEN: 131 migrations and thirteen integrated SQL fixtures, including assigned/foreign/no-workspace approval, idempotent approval, suspended identity and activation only after redemption. Typecheck and lint passed. Concurrent real PostgreSQL sessions and production-auth cookie flows remain open.

## T09 — Staff lists and avatar

- Applied Systematic Debugging/TDD, Impeccable Operate, both Frontend Design references under the pinned Lyra design, shadcn UX and React stable identity/state guidance. The lifecycle RPC provides an immutable key. Old fallback data returns one row per workspace/email.
- Replaced email/timestamp keys in staff, team and platform lists. Repeated identities render once and cancelled invitations leave recent rows. The account dropdown now renders the shared avatar with its existing authenticated image path and initials fallback.
- Two invitation list tests, lint, typecheck and diff review passed. The authenticated avatar storage round trip and screenshot evidence remain pending.

## T10 — Individual inbox

- Used Superpowers TDD, Supabase/Postgres private-table and recipient-key guidance, shadcn/React accessibility patterns, and the existing notification endpoint. RED: a synthetic member joining later received a previous workspace notification.
- New events persist a unique recipient snapshot and continue to check resource access at read time. Previously issued events retain explicit recipients and respect member/admin join time. The inbox, mark-read and badge use the same visibility check. Added a generic live announcement with an account-scoped watermark, bigint-safe ordering and cross-tab deduplication.
- Green: 132 migrations, fourteen integrated SQL fixtures, four focused inbox tests, lint and typecheck. Live polling remains the existing delivery transport. Realtime subscriptions, Web Push and non-auth notification email delivery are open. No provider credentials or delivery claims.

## T11 / T11-B — Team targets and elapsed durations

- Used Superpowers TDD, Supabase/Postgres authorization and concurrency guidance, React derived-state guidance, and the project's Lyra controls. The existing weekly model uses Sunday-start Cairo time. A synthetic manager with no reporting relationship could update another team member in the same department before the migration.
- Retained the existing target and calendar model. Manager target changes now use the assigned reporting tree, and new or changed targets have private audit records. The duration model uses exact whole seconds. Time Log filters individual stopped entries, and Task Time sums authorized entries by task before filtering. The export uses the same filters and server-side totals with a strictly bounded request. Closed-entry semantics exclude running timers, and started-at dates use the original Cairo period window.
- Green: 133 migrations, fifteen integrated SQL fixtures, lint, typecheck and 49 unit tests. SQL verified Task A with two 40-minute logs is included at 60 minutes while individual entries are excluded, strict max, inclusive bounds, filtered pagination and a foreign-workspace denial. Browser unit switching and representative performance measurement remain open.

## T12 — Mobile, theme and dashboard audit

- Applied Impeccable Operate, Audit and Harden, both Frontend Design references, shadcn UX, React guidance and the bundled Web Interface Guidelines. Preserved burnt orange, Lyra taupe, Geist/Oxanium, and existing semantic chart colors from DESIGN.MD. Focused on visible action targets, labels and daily data fallback.
- Made task chart data keyboard-scrollable, announced the completion denominator in the status breakdown, improved long names and team progress copy, and checked mobile entry targets. The locally served production build passed Chromium document-width and keyboard-entry checks on sign-in, join and not-found at 320, 375, 390, 768, 1024 and 1440 px in both themes. Saved representative captures for both themes at 390 and 1440 px.
- The post-polish 44 px CTA assertion and authenticated desktop/mobile flows remain part of the final release checks.

## T12-B — Global search

- Used Superpowers TDD, established Next.js navigation/handler docs, Supabase/Postgres RLS and query guidelines, the existing Lyra dialogs, and React request cancellation guidelines. Reused the workspace navigation registry and added a bounded, security-invoker entity query. Task, project and client links select scoped records on their existing pages. Platform search shows permitted features and does not pick a workspace implicitly.
- Three search unit cases and a PostgreSQL SQL fixture verified aliases, protected features, literal wildcard input, exact task references, cross-workspace and unrelated-assignee denial, archives, validation and scoped cursors. Lint and TypeScript passed. A loopback synthetic Auth/Data API fixture exercised a signed-in member opening the workspace palette at 320 px, keyboard Escape and focus return, arrow selection and navigation to an authorized project in the production build.
- Entity SQL scope was checked using actual PostgreSQL roles under PGlite. The rendered login and provider boundary used synthetic responses. Hosted query latency and Google/other provider access were not inferred from either.

## T13–T15 — Recovery, API, provider and release review

- Recovered the existing commits and uncommitted changes under the user's explicit local-main workflow. The original checkout was preserved with a named local stash before fast-forwarding. No new branch or worktree was created on resume.
- Applied Superpowers Systematic Debugging, TDD and Verification Before Completion. Production-mode HTTP checks reproduced missing anonymous-session and duplicate-query handling. Added focused checks and used the application API and root error boundaries. Checked the provider's current v26 and legacy authorization codes against official Google Ads references.
- Applied Supabase and Postgres guidance to preserve worker leases and distinguish scheduled retries from explicitly requested rechecks. The provider test distinguishes cloud access, customer permission, revoked credentials and scopes. No live Google account or email provider was called.
- Used Requesting Code Review and Receiving Code Review for one independent reviewer. Addressed four findings: competing invitation versions, legacy approval bypass, inconsistent platform reviewer notification visibility, and lost actionable Google sync diagnostics. Local verification and limitations are recorded in the release report.

## V5 continuation

- Superpowers plan execution, systematic debugging, test-driven development and verification guided the checkpoint recovery and local release gate. The Realtime SQL fixture failed first on the missing table, then caught the independent approval policy and session rules. The provider tests exercise accepted, throttled, transient and permanent outcomes and bound invitation ciphertext.
- Ponytail kept the existing inbox and Auth invitation sender, one shared delivery endpoint and the original RPCs for compatibility. Browser Push has no custom message payload or additional package.
- Supabase and Supabase Postgres Best Practices guided authenticated session checks, RLS at the publication table, explicit grants, indexed due-queue claims using `SKIP LOCKED`, and read-only hosted migration/advisor checks. Local SQL tests replay all migrations and query through authenticated and service roles.
- Frontend Design, Impeccable, UI Design, shadcn Lyra and React Best Practices kept the existing preference sheet, local typography, labeled native controls, stable account-keyed components, cleanup and deduplication. UX Pilot is unavailable. Narrow-screen Chromium covered preference interaction and the existing local design tokens.
- The installed skill catalog and Find Skills guided the choice of Playwright and Email Best Practices. The repository browser fixtures use Playwright directly for the production app and synthetic socket messages. Email Best Practices informed generic transactional copy, bounded retries and provider idempotency.

## T17–T20 follow-up

- Superpowers checkpoint execution and targeted verification kept work on local main. PostgreSQL role fixtures and the production browser suite exercised the normal entry points. The first narrow dashboard run exposed an overflowing workspace exit control, which was fixed and rerun at 320 pixels.
- Ponytail reused workspace removal, role safeguards, Cairo reporting intervals, duration parsing, CSV, and dashboard analytics RPCs. Supabase and Postgres guidance informed current-actor checks, fixed search paths, least-privilege RPCs, and an ordered migration gate.
- Frontend Design, Impeccable, shadcn Lyra, and React Best Practices guided the compact log layout, labeled actions, shared time display, independent section updates, and stale-result guards. Playwright captured both themes and multiple viewport widths using synthetic records.
