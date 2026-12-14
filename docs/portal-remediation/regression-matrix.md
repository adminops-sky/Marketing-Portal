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
| R64 | Open | Full Super Admin role-by-role removal control coverage remains open. |
| R65 | Partial | Workspace member authority SQL exercises role restrictions and scoped removal. Full browser role matrix is open. |
| R66 | Partial | SQL rejects removal of the sole owner and preserves platform privilege. Verified transfer and privileged-peer UI are open. |
| R67 | Partial | Actor/target role matrix executes under the authenticated role. Stale hosted session cases are open. |
| R68 | Partial | Sole-owner invariant verified. Independent concurrent database sessions are open. |
| R69 | Partial | SQL preserves unrelated membership and protects invite issuance/revocation. Full multi-workspace lifecycle exercise is open. |
| R70 | Open | Custom-role dependency and global deletion matrix not exercised for this continuation. |
| R71 | Partial | SQL covers revoked inbox and chart scope and invite redemption. Full audit/search/re-invite browser flow is open. |
| R72 | Partial | Existing SQL covers visibility and filters. End-to-end filtered pagination is open. |
| R73 | Partial | SQL verifies display removal leaves immutable events intact. Browser confirmation and scope exercise are open. |
| R74 | Partial | SQL denies unauthorized log access and direct audit deletion. Full sensitive-field browser matrix is open. |
| R75 | Open | Dense User Logs responsive and keyboard visual matrix is open. |
| R76 | Open | Staff action-menu browser matrix is open. |
| R77 | Open | Auto display labels and missing-value UI matrix are open. |
| R78 | Open | Independent display-unit selector acceptance is open. |
| R79 | Partial | Exact 120-minute bound survives hours and a rounded display in days at the query contract. Browser interaction remains open. |
| R80 | Partial | SQL verifies aggregate duration versus individual rows and paginate-after-filter. Full sort/export parity is open. |
| R81 | Pass | Existing boundary unit tests cover zero, fractions, malformed, unsafe and reversed values. |
| R82 | Partial | Authorization and closed-log boundaries exercised. Running and overnight browser cases remain open. |
| R83 | Open | Authenticated responsive duration toolbar coverage is open. |
| R84 | Open | The current chart range is shared. Independent per-section date controls remain open. |
| R85 | Open | Requires independent section state. |
| R86 | Partial | Dashboard SQL exercises inclusive Cairo calendar dates and bounded range validation. Full DST and section fixture matrix remains open. |
| R87 | Partial | SQL rejects overlong ranges. Independent reset and historical limitations remain open. |
| R88 | Open | Requires independently loaded section data. |
| R89 | Partial | SQL denies foreign dashboard rows after membership revocation. Section-specific export and drill-down parity are open. |
| R90 | Open | Independent section date controls and device matrix remain open. |
