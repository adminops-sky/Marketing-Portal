# Regression matrix

**Pass** denotes the named behavior verified in the local boundary shown. **Partial** denotes a covered subset of the original scenario. **Open** denotes missing implementation or missing verification.

| ID | Status | Evidence or remaining gap |
|---|---|---|
| R01 | Pass | Clean development and production Chromium theme tests verified pre-paint, persistence and CSP. |
| R02 | Open | A real extension profile was unavailable. The reproduced pre-paint issue is independent of extension injection. |
| R03 | Partial | Privileged department SQL checks and typed forms pass. End-to-end platform creation and edit across all roles are open. |
| R04 | Pass | SQL tests enforce eligible Super Admin supervisors and reject cycles. |
| R05 | Pass | Scope and role SQL tests deny unauthorized privilege changes. |
| R06 | Partial | Synthetic SQL covered matching scopes. Older versus newly created Auth profiles were not compared end-to-end. |
| R07 | Pass | Team and inbox fixtures exercise different teams, same roles and late joins. |
| R08 | Pass | Unassigned member receives no roster. |
| R09 | Partial | SQL role and workspace isolation verified. Complete storage, export and app role-by-route coverage remains open. |
| R10 | Partial | Live database authorization and disabled-account behavior tested with synthetic identities. Real stale sessions are open. |
| R11 | Pass | Signed-out join entry preserves code and offers account creation or sign-in in production Chromium. |
| R12 | Partial | State and invite SQL tests pass. Cross-device hosted OTP/password setup remains open. |
| R13 | Pass | SQL invitation cases preserve prior workspace access. |
| R14 | Partial | Recipient binding tested and session replacement guarded. Real wrong-account switch flow remains open. |
| R15 | Pass | Invite SQL tests cover expiration, revocation, replay and stale code. |
| R16 | Partial | Callback HTTP regression passes. Real signup/recovery mail proof is open. |
| R17 | Pass | Canonical allowlist and hostile forwarded-host regression. |
| R18 | Partial | Local queue, 429 and timeout retry, provider hint, stale lease and cancellation pass. Hosted SMTP and concurrent workers are open. |
| R19 | Pass | Production browser finds administrator instructions and no public resend form. |
| R20 | Partial | Private-link issuance, queued status and separate authorized delivery lifecycle verified locally. Real SMTP path is open. |
| R21 | Pass | Approval SQL rejects foreign or missing assignments and suspended accounts. |
| R22 | Pass | Approval SQL tests activate membership only after redemption. |
| R23 | Partial | Sequential idempotency verified. Native concurrent-session tests remain open. |
| R24 | Pass | SQL revocation and stale-code denial plus invitation list tests. |
| R25 | Pass | Separate invitation IDs sharing an email and timestamp remain separate. |
| R26 | Pass | Duplicate joined ID appears once. |
| R27 | Partial | Existing authenticated image and initials fallback reused. Provider-backed avatar failure flow is open. |
| R28 | Pass | Late joiner does not inherit project history. |
| R29 | Partial | Recipient-isolated SQL and production Chromium sign-out/account switch pass with synthetic users and a mock transport. |
| R30 | Partial | Mock Realtime, refresh deduplication and service-worker foreground acknowledgement pass locally. End-to-end hosted Push and Realtime are open. |
| R31 | Partial | Chromium denied/unsupported cases, device endpoint isolation, SQL expiry and mocked email 429 pass. Provider-backed delivery is open. |
| R32 | Pass | Same-department manager denied unless assigned in reporting tree. |
| R33 | Partial | Cairo workweek and period tests pass. Full zero, DST and historical audit UI cases remain open. |
| R34 | Partial | Dashboard and scope SQL, accessible table and denominator. Full authenticated dashboard visual matrix remains open. |
| R35 | Pass | No registered catalog route or consumer in local history or build. Local production returned the normal 404. |
| R36 | Partial | Production smoke covers 400, 401, 403 and 404. SQL cooldown and providers cover selected 409/429/5xx cases. |
| R37 | Partial | Provider fixtures classify production entitlement and scheduled pause. Live production approval is external. |
| R38 | Partial | Six widths and both themes on three public screens, plus signed-in search at 320 px. Dense authenticated tables are open. |
| R39 | Partial | Signed state tampering, redacted errors and local source scan. No live provider callback or registry vulnerability audit. |
| R40 | Partial | Local production build and PGlite clean replay. Recovery rehearsal and hosted-equivalent upgrade remain open. |
| R41 | Pass | Equivalent elapsed units tested with exact seconds. |
| R42 | Pass | Strict and inclusive bounds tested. |
| R43 | Pass | SQL distinguishes task aggregate and individual log filtering. |
| R44 | Pass | Unit validation for zero, fractions, reversed and non-representable bounds. |
| R45 | Partial | Bounded report filters compose in SQL. Complete browser interaction and reset round trip remain open. |
| R46 | Partial | SQL tests filtered count and paging. CSV uses the same RPC. High-volume export parity smoke remains open. |
| R47 | Partial | Foreign user aggregate denied. Complete manager/viewer/direct API matrix remains open. |
| R48 | Partial | Closed-entry filter and Cairo half-open window are explicit. Running/overnight and missing-row browser cases are open. |
| R49 | Partial | Exact unit-switch state is tested at the contract. Full mobile/time control exercise is open. |
| R50 | Partial | Signed-in synthetic workspace palette opened at 320 px and restored focus. All authenticated layouts remain open. |
| R51 | Pass | Permission-filtered registry alias and restricted-feature tests. |
| R52 | Partial | Project navigation, task ID and rank checked. Full client navigation and duplicate-title browser flow remain open. |
| R53 | Pass | SQL denies foreign workspace and unrelated assigned-task search. |
| R54 | Partial | Search is workspace/identity keyed. Live role revocation during browser search is open. |
| R55 | Pass | Unit and SQL cases for repeated params, length, category, cursor, literal wildcards and case. |
| R56 | Partial | Abort and stale-signature guards implemented. Delayed-out-of-order browser test remains open. |
| R57 | Partial | Deterministic entity order, bounded cursor and stable result identity. Concurrent pagination changes remain open. |
| R58 | Partial | Keyboard arrows, Escape and focus, narrow search and width checked. Physical keyboard/screen reader remains open. |
| R59 | Partial | Measured 3,000-task synthetic SQL workload. Hosted latency and upgrade rehearsal remain open. |


## V5 additional regression coverage

| ID | Status | Evidence or remaining gap |
|---|---|---|
| R60 | Pass | Production Chromium rendered one search trigger and one notification trigger. Header siblings use distinct account-keyed identities. |
| R61 | Partial | Bell re-render kept one live channel. Full shared-header navigation and reconnect exercised only in the local fixture. |
| R62 | Pass | Synthetic Chromium accounts signed out and back in with isolated badges and subscription filters. |
| R63 | Partial | Local webpack production browser smoke passed on platform and workspace. Full authenticated header coverage remains open. |
| R64 | Pass | Synthetic Super Admin saw the separate scoped action across all ten role labels. |
| R65 | Pass | SQL exercises removal of Admin, MD, Manager, Member and Viewer, with unrelated workspace access intact. |
| R66 | Pass | SQL covers protected sole owners, owner transfer and retention of another Super Admin’s platform grant. |
| R67 | Partial | Lower-role direct owner transfer denied and role matrix verified. Hosted stale/forged session coverage remains open. |
| R68 | Partial | Self-removal, last-owner and atomic transfer verified. Independent concurrent database sessions remain open. |
| R69 | Partial | Scoped removal preserves another workspace and rejects missing or unauthorized targets. Full multi-workspace pending invite and suspended-user lifecycle needs staging. |
| R70 | Pass | SQL blocks deletion of an assigned custom role, permits deletion after reassignment/removal, rejects invalid built-in identifiers, and preserves global deletion guards. |
| R71 | Partial | Actor/subject/workspace audit verified. Existing SQL covers revoked scope and invite redemption. Full live search, notifications and re-invite round trip remains open. |
| R72 | Pass | SQL timestamp-plus-ID paging and date/count scope, and Chromium recent/removed, filter and page transitions passed. |
| R73 | Pass | Immutable audit rows and scoped hide, restore and audit of clear verified locally. Chromium exercised confirmation and restore. |
| R74 | Pass | SQL declines non-admin reads and verifies scope. Public projection carries event label, authorized actor/subject and workspace only. |
| R75 | Partial | Synthetic 110-event log verified at 320, 375, 768, 1024 and 1440 px. Dark/light screenshots captured. Real screen-reader verification remains open. |
| R76 | Partial | Platform browser verified role-labeled removal, confirmation, ownership controls and success. Staff reuses the control. Full staff device and error matrix remains open. |
| R77 | Pass | Unit tests cover zero, 25m, 90m, 26h and unknown. Chromium exercises the Tasks list and board readout. |
| R78 | Pass | Equivalent display changes tested without changing the duration threshold. Report CSV keeps canonical seconds. |
| R79 | Pass | Contract preserves 120 minutes in hours and rounded days. Chromium switches minutes to hours and asserts the exact bound survives. |
| R80 | Pass | Role-scoped SQL filters before pagination and distinguishes task aggregates from individual logs. Synthetic CSV exports preserve seconds and totals. |
| R81 | Pass | Unit validation covers zero, fractions, reversed, malformed and unsafe values. |
| R82 | Pass | SQL fixture separates running from saved time and counts an overnight entry under its Cairo start date. Foreign access is denied. |
| R83 | Pass | Chromium exercises the narrow Tasks board/list and both time reports, including controls, summaries and CSV. |
| R84 | Pass | All manager and personal sections have a separate range. Mission Control task history has its own range. Current timers and shortcuts are documented snapshots. |
| R85 | Pass | Chromium holds Team performance at This month while changing Team totals, with one additional authorized range query. |
| R86 | Partial | Unit coverage verifies bounded inclusive Cairo days and invalid custom dates. SQL verifies Cairo date boundaries. Native DST transition coverage remains open. |
| R87 | Pass | Local range validation, reset, no-data handling and isolated retry are exercised. Snapshot sections explain their live semantics. |
| R88 | Pass | Chromium retries an injected section failure and keeps the latest of rapid date changes while the other selection stays fixed. |
| R89 | Partial | SQL denies foreign workspace/date queries and isolates role scope. The app scopes each section request to the verified workspace/account. Full hosted drill-down/export matrix remains open. |
| R90 | Partial | 320 px light and 1440 px dark screenshots and mobile control interactions verified. Full keyboard and screen-reader matrix remains open. |

The follow-up browser fixture dispatches a keyless keydown event before testing the normal Search shortcut. Task analytics checks tracked-time thresholds and equivalent units, keeps the date range when clearing the filter, and exercises the compact layout. The invitation fixture recreates the hosted email-only policy and missing delivery reservation without contacting a real mail provider.
