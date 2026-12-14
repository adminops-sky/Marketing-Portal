# Portal API audit

## Route and authorization inventory

| Route | Method and consumer | Identity, authorization and data | Error and cache contract |
|---|---|---|---|
| `/auth/callback` | GET, legacy Supabase PKCE email link | Configured origin and validated continuation cookie. Code exchange owns session writes. Signup token-hash flow uses `/auth/confirm-email` and its form. | Canonical 307 on invalid or expired code. 503 if origin config is missing. No-store and no-referrer. |
| `/api/auth/google/start` | GET, Connect in integration settings | Approved actor, full Integrations, Google admin validation and workspace mutation budget. Signed state binds user, session, client and workspace. | 404 invalid/forbidden, 503 unavailable origin, status redirect when integration is disabled. No-store. |
| `/api/auth/google/callback` | GET, Google OAuth | Valid signed state plus the same live user and session with full Integrations. Server-only code exchange and credential storage. | 400 state, 403 session/scope, 503 setup, otherwise scoped settings redirect. No-store and no-referrer. |
| `/api/auth/meta/login` | GET, Brand Portfolio | Full Portfolio and elevated workspace role. Signed state bound to user and session with scoped budget. | 404/redirect on denial or setup. No-store and no-referrer on authorization redirect. |
| `/api/auth/meta/callback` | GET, Facebook OAuth | Signed state, actor and session recheck; Vault storage behind server-only adapter. | 400 state, 503 setup, scoped Portfolio redirect for provider failures. No-store and no-referrer. |
| `/api/me/avatar` | GET, own profile and account dropdown | GoTrue user verification, current account approval and active avatar revision. Authenticated image provider request. | 401 unauthenticated, 403 unapproved, 404 absent/stale, 503 missing configuration. Private response. |
| `/api/workspace-avatar` | GET, member chips and profiles | Bounded UUIDs, authenticated caller and database roster/feature scope. Revision match before image fetch. | 401 unauthenticated, 404 concealed bad/missing resource, 503 upstream. Private response. |
| `/api/notifications` | GET count, bell, history; POST single read state or read-through | Verified session. POST requires the configured app origin and exactly one bounded target. RPC verifies personal ownership and current scope. | 400 malformed query, 401 anonymous, 403 invalid origin, 404 hidden/missing event, 503 unavailable. No-store. |
| `/api/search` | GET, authenticated command palette | Approved session and optional exact workspace context. Permission-filtered features and security-invoker entity SQL. Bounded term, filter, cursor and limit. | 400 invalid input, 401 unauthorized account, approval/workspace concealment, 503 entity failure or partial result when shortcuts are available. No-store. |
| `/api/mcp` | POST bounded JSON-RPC, GET advertises allowed method | OAuth bearer issuer, audience and client claims. Stateless transport. Workspace tools use a user-token data client and per-operation grants. | 401 OAuth challenge, 403 origin, 413 body, 415 content type, typed JSON-RPC errors, 405 GET. No-store. |
| `/.well-known/oauth-protected-resource/api/mcp` | GET, OAuth resource discovery | Public metadata from canonical portal and expected issuer configuration. | 404/503 when unavailable, public metadata only. |
| `/api/internal/google/sync` | POST, Google worker | Timing-safe bearer secret check, OAuth/provider config, bounded DB lease batch. | 404 worker disabled, 401 wrong secret, 503 setup or job failure. No-store. |
| `/api/internal/meta/snapshots` | POST, Meta scheduled snapshots | Timing-safe bearer check, up to eight workspace snapshots per batch. | 404 worker disabled, 401 wrong secret, 503 query error. No-store. |
| `/w/[workspace]/assets/[asset]/download` | GET, asset download | Current Assets feature, workspace/resource RLS, budget and ready object revision. | 302 signed object URL, 404 concealed missing, 422 format, 429 budget, 503 unavailable. Private no-store on redirect. |
| `/w/[workspace]/reports/[report]/export` | GET, listening report export | Reports capability, export role, bounded budget, workspace-scoped report and approved draft. Formula-safe CSV serialization. | 404 concealed missing, 403 permission, 422 invalid snapshot, 429 budget and 503 unavailable. Private no-store. |
| `/w/[workspace]/operations/time/export` | GET, Time Log and Task Time export | Current Time feature, Tasks feature for aggregates, identical report scope and duration predicates, export budget. | 400 filter, 404 concealed unauthorized task view, 422 over 5,000 matches, 429 budget, 503 unavailable. Private no-store. |
| `/api/website/catalog` | No registered consumer or route | Source, local history and build manifest contain no live catalog contract. | The normal 404 is expected. Local production smoke verifies it. The hosted request was inaccessible to the read-only web tool. |

Review also covered server actions for access and onboarding, mutation RPCs, OAuth state, worker leasing, Supabase Edge collection authorization and signed asset exports. No portal inbound webhook route was found. The current production branch's external callers were not identifiable from the workspace.

## Measured local search

The same synthetic workspace held 3,000 tasks assigned across two users. A normal authenticated role ran `portal_search_entities` after five warm-ups. Across 25 runs, server-side PGlite p50 was 122.34 ms and p95 was 125.10 ms. The corresponding bounded task predicate returned 20 rows with an actual 37.697 ms last-row time in one `EXPLAIN ANALYZE`. These results exclude network and UI debounce. The app previously had no global search endpoint for a before/after comparison. No speculative trigram index was added. Hosted workload and cross-session concurrency remain unmeasured.

## Dependency metadata

The runtime lockfile has 435 package records with registry resolution and integrity verification. Automatic approval review blocked the npm advisory submission, and the user requested that dependency metadata stay local. There is no registry CVE result to report.
