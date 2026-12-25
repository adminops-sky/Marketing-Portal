# Integration and worker evidence

Baseline `b5461125e3804eb53b034290ca03d8d41a0aa6c4`. The timings below use synthetic responses in memory. No provider, customer, live Auth, production schedule or hosted database was exercised.

## A18 · F06 · H06 collection

Graphify returned this SHA for callers, impact and test links. Both `collectQueuedPage` in `modules/listening/web-collection.ts` and the Edge scheduler's `collect` call `processCollectionPage`. The latter is the sole direct caller of `collectProviderPage`, which dispatches to `collectCreatorCrawl` or `collectPage`. No direct or one-caller test links were returned for those four collection symbols. Local inspection confirmed no collector fault-injection test on the base revision.

| Synthetic input to the existing worker | Observed at baseline | Expected |
|---|---|---|
| Already aborted job, Instagram, either supplier | One request with an active signal, a successful mock response and a complete settlement | Zero supplier requests and a failed settlement |
| HTTP 401 with two reported credits | Both suppliers chose the rate-limited RPC with a five-second cooldown | Same terminal restricted state as 403 with the supplier charge retained |
| HTTP 429, Retry-After 55, two credits | Both returned 55 seconds and retained both credits | Preserve |
| CreatorCrawl returns an empty successful page, then every storage call fails | Three commit attempts and a further two-second sleep after the last attempt | Same three attempts and one supplier call with delays only between attempts |

The baseline uses `process-collection.ts` lines 13–45, `creatorcrawl.ts` lines 55–69 and `scrapecreators.ts` lines 156–164. Classification already observes the caller deadline. The supplier request used its own 20-second timeout alone. In migration `20261128101255`, restricted stops the affected schedule, while failed applies backoff. Migration `20261130211726` separates supplier charge from portal quota. Verify the **final** SQL definitions after all migrations.

Node 24.23.0, 20 concurrent independent synthetic jobs, cold process, no network, no I/O beyond the existing worker logging. Timed from calling the worker until its storage rejection, using the sorted samples' middle pair and nearest-rank p95. Baseline median 3,506.3 ms, p95 3,507.6 ms, min–max 3,506.3–3,515.4 ms. All 20 rejected after 60 storage attempts and 20 supplier requests. This measures the retry budget under failure only.

**Keep the change.** On the same workload the median was 1,508.1 ms, p95 1,508.5 ms and min–max 1,507.8–1,518.4 ms. The final failed attempt returns immediately. The two intervals between attempts remain 500 and 1,000 ms. The same 20 jobs rejected with 60 storage attempts and 20 supplier requests. Both adapters now combine the 20-second timeout with the job deadline. They skip requests when already expired and retain an unknown charge when interrupted mid-request. The worker logs provider, operation, attempt and elapsed milliseconds alongside outcome counts. A 401 follows the existing restricted path. Owners must correct the credentials and re-enable a stopped schedule.

To reproduce the timing, run the final case of `tests/collection-worker.test.mjs` in a fresh Node process with 20 concurrent copies under `Promise.all`. Supply an independent resolved empty page and a failed storage RPC in each, and measure each rejection with `performance.now()`. Repeat with the three worker files from the baseline revision. No production data or credentials are required. The rollback unit consists of the three worker files together. No schema or public route change is involved.

## Local regression results

| Check | Observed |
|---|---|
| `node --conditions=react-server --test tests/collection-worker.test.mjs` | 2 pass, 8 fail at baseline. 10 pass after changes. Both suppliers cover cancellation before and during the request, authorization failure, throttling and redacted telemetry. A lost storage response repeats only settlement. |
| `node --conditions=react-server --test tests/export-assets.test.ts` | 3 pass covering quoted CSV, spreadsheet prefixes, Arabic text, seconds, snapshot windows, MIME/signature, size boundary and object-key isolation. |
| `node tests/sql/run-pglite.mjs` with `PORTAL_PGLITE_DIST` pointing at 0.6.3 | All 27 fixtures at this checkpoint passed. New `tests/collection-settlement.sql` covers service-only settlement, lost-response replay, cursor, duplicate evidence, supplier versus workspace and client charges, schedule pause and source revocation during collection. New `tests/mcp-grants.sql` covers wrong client and audience, unsupported operation, member without grant, authorized write, management downgrade and full revocation. The existing `tests/dashboard-scope.sql` covers membership removal. These use transaction-local synthetic roles and claims. |
| ESLint on the three edited worker files and `git diff --check -- modules/listening` | Passed. The local Node harness imports the shared worker. It does not run the deployed Edge Function. |

## F19 worker map

| Entry and authentication | Scheduling and limits in source | Settlement, observation and remaining risk |
|---|---|---|
| Edge `collection-scheduler`, dispatch secret validated by RPC | Configured minute job, up to five workspace/provider rows concurrently. 90 s provider lease, 85 s batch deadline. Manual claims use 45 s. One running job per workspace under the claim lock. | Run ID, coverage, saved count and credits in logs/history. Running jobs older than three minutes or queued jobs older than an hour can be failed. Missing supplier response leaves actual charges unknown. A late settlement must preserve the terminal state. |
| Classifier and competitor categorization, server credential from worker RPC | On collection or explicit request. Structured outputs, up to four concurrent batches per classification path, 15 s request deadline. | Cached labels, keyword fallback, separate human review. No live model-quality, cost or prompt-resilience assessment. |
| `/api/internal/google/sync`, dedicated bearer | Due-work minute dispatch, up to three claims in parallel, two-minute lease, 42 s deadline per claim. One due day per mapping or a Tag Manager snapshot. | Prepare and finish check the lease. Jittered backoff for transient failures. Automatic permission pause requires migration `20261214205309`. Manual recheck remains available. Inspect attempted/synced/failed counts and mapping status. |
| `/api/internal/meta/snapshots`, dedicated bearer | Optional external hourly POST. Up to eight portfolios in parallel. Five-minute claim spacing, ten-second portfolio and eight-second request deadlines. | Lease-matched updates and one daily metric per workspace, Page, origin and Cairo date. Attempted/captured counts are route observations. A void finish RPC cannot attest to an affected row. Live revocation and stale-result reporting remain open. |
| `/api/internal/delivery`, dedicated bearer, invitation branch | Minute dispatch, at most two parallel claims, two-minute lease bounded by invitation expiry, 15 s mail timeout. | Active version and issuer checks, encrypted envelope, up to five attempts. Provider acceptance differs from inbox arrival. A lost response after Auth acceptance may duplicate mail. |
| Same endpoint, optional notification branch | Up to eight claims, two sends at once, two-minute lease, seven-second request timeout. | Read state, preferences and current access checked at claim. Lease-matched completion. Stable email idempotency key and push topic. Rate/transient retries respect provider hints up to an hour and stop by attempt five. Expired push endpoints retire. Provider outages and cross-process races need staging. |

Sources include `supabase/functions/collection-scheduler/index.ts`, `modules/{google/sync,meta/server,meta/graph,workspace/staff-delivery-worker,notifications/channel-worker,notifications/delivery-policy}.ts`, `app/api/internal`, and migrations `20261126131756`, `20261128101252`, `20261201023100`, `20261205221826`, `20261205221847`, `20261214205309–12`. Queue age, quota and failure-rate trends require an operational sample. No production throughput or exactly-once delivery is asserted.

## Other reviewed contracts

| Area | Source evidence and boundaries | Open checks |
|---|---|---|
| A17 · F17 MCP | `app/api/mcp/route.ts` bounds the body at 65,536 bytes and checks origin, token claims, issuer, audience and client. The user-token client calls SQL. Public `read_agent_workspace` in `20261128101312` filters the private projection in `20261213093253`. The operation dispatcher in `20261201155851` uses `require_agent_management` for grant, current membership, role, section and budget. | Hosted token hook, live verifier, revoked Auth sessions, transport compatibility across OAuth clients. |
| F04 · F09 OAuth | Google and Meta callbacks bind state to the current user, session and workspace. Google requires full Integrations and source-specific scope, Meta full Portfolio and an elevated role. Both use configured return URLs. Google daily totals and exact-period distinct users are separate reads. | Real consent, refresh, provider entitlement, mapping reconciliation and provider dashboards. |
| F08 · F12 exports | Both export routes use `modules/workspace/csv.ts`. Listening checks report role, workspace, snapshot and approved draft. Time uses a 5,000-row ceiling and canonical seconds. | Live role changes during export, large exports and spreadsheet-client interpretation. |
| F16 assets | `assets-actions.ts` checks feature level and task manager role, strips path fragments and checks MIME plus signatures up to 3 MiB. Downloads check current workspace, ready state, format and object revision. `cloudinary.ts` requests an authenticated attachment link for 120 seconds. | Signature checks do not establish full file validity. Provider-side verification, expired downloads, replacement race and orphan cleanup need a disposable provider fixture. |
| A16 · F18 notification delivery | Account-specific wakeups refresh the authenticated feed. Device and channel checks are covered in `tests/notification-external-channels.sql`, `tests/individual-notifications.sql` and the existing notification unit suites. | Hosted Realtime reconnect, actual OS push, real mail and native multi-session races. |
