# Local measurement log

15 December 2026 · Baseline `b5461125e3804eb53b034290ca03d8d41a0aa6c4` and uncommitted local main. No judge scores were requested after the user selected unscored measurements. Compare the checks below with [release verification](release-verification.md). Keep and reject decisions are specific to the workload. No production speed, reliability or WCAG conformance claim is implied.

## H01, H02 and H04 · route reads and rendering

Two webpack production builds, one synthetic Supabase fixture and separate authenticated Chromium 160 contexts, 1440 × 900, reduced motion. Discard one warmup, then alternate which build goes first in 20 pairs per route. Wait for fonts and a 300 ms observation window. Median and nearest-rank p95 in milliseconds. The comparison used the first passing candidate before the subsequent task picker, chart and directory count changes. The fixture responds locally and does not model PostgREST latency. The largest-contentful-paint samples and layout shift are early lab observations. The refresh interval runs from clicking Apply until the URL reflects the new range.

| Observation | Baseline p50 / p95 | Candidate p50 / p95 |
|---|---:|---:|
| Command center first byte | 26.60 / 38.30 | 23.25 / 38.40 |
| Command center observed LCP | 112 / 152 | 108 / 144 |
| Team totals, Last 7 days | 46.92 / 55.37 | 46.83 / 56.04 |
| Projects first byte | 25.35 / 29.00 | 24.80 / 31.40 |
| Projects observed LCP | 88 / 100 | 92 / 104 |

- H01. The baseline failed to retry the same period after an injected section error. The analytics counter advanced from 9 to 10 and stayed there on retry. The candidate issues one additional read and recovers. Ordinary period changes used one additional analytics read per sample on each build. Keep the retry for correctness. The small p95 increase does not show a speedup.
- H02. Median decoded document sizes moved from 158,583 to 158,597 bytes on the dashboard and 83,516 to 83,535 on Projects. Median decoded script resources went from 1,823,169 to 1,823,119 bytes on both. These are browser resource sizes, not isolated RSC payloads. Keep request-local caching and dispatch. No new cross-user cache, lazy imports or registry. Recheck the modest Projects p95 increase against native data.
- H04. Observed layout shift was zero in these samples. A separate desktop-to-320 px resize caught up to 601 px of transient overflow before chart reconciliation. A focused run reproduced 345 px for the first frame. Reject the first max-width rule. Its reference was a zero-width Recharts sizing element, so the apparent zero overflow hid the chart. Instead size against the responsive container. The browser test checks width immediately and over two frames, plus rendered chart dimensions at six sizes. Keep charts interactive. There is no evidence to justify virtualization or blanket memoization.

## H03 · bounded directories and selectors

The first paging iteration used exact counts. With row policies active a full count can dominate an indexed range. Compare a first page of IDs plus a separate count against a first page with one extra ID. PGlite 0.6.3, authenticated synthetic owner, two warmups and 20 alternating pairs. Milliseconds include the in-process query overhead. These are simplified SQL probes, without embedded resources, JSON serialization or network time.

| Collection | Rows visible | Page size | Exact p50 / p95 | Extra row p50 / p95 |
|---|---:|---:|---:|---:|
| Projects | 1,501 | 100 | 124.24 / 158.08 | 8.21 / 10.35 |
| Sources | 1,500 | 100 | 77.83 / 97.79 | 5.39 / 8.52 |
| Reports | 1,500 | 50 | 137.67 / 204.39 | 68.04 / 109.19 |
| Non-cancelled tasks | 1,502 | 150 | 238.24 / 313.73 | 117.94 / 124.17 |

Use the search fixture setup before its role switch. Give the synthetic first actor ownership in its workspace. Add 1,500 rows per collection with repeated names or dates, plus time entries and signals. Use the application sort followed by ID and scope each query to the current workspace. Run EXPLAIN ANALYZE with buffers on the first two ranges and the count. Results for the two consecutive pages had 200, 200, 100 and 300 unique IDs respectively. Time entries and signals returned 50 distinct IDs each across two 25-row pages. This checks a stable snapshot. Concurrent insertions can shift offset pages.

Keep the bounded extra row in new pagers. Present the current page and actual next/previous availability. Retain totals where the original product exposed them. No new SQL index or migration. See `directory-measured.log` and `directory.sql` in the local evidence directory. Production write overhead, large offsets and native plans remain unverified.

## H05 · notifications and search

The [search workload](database-evidence.md) used a member with 3,000 additional tasks, five warmups and 25 samples per run. Local p50/p95 went from 140.81/177.00 to 139.74/152.15 ms with no query change. Preserve the current refresh and search policy. Tests cover account changes, deduplication, expired sessions, Escape, arrow navigation and authorized search. Live reconnect latency, search request counts under rapid typing and full optimistic race coverage are pending.

History with 31 items and bilingual text rendered 25 and then six. At 320 × 480 and 768 × 320 in both themes, the sticky date covered the final title in four of fourteen cases. List heights were 120 and 80 px. The initial fallback lost to a later CSS declaration and collapsed the list. Reject it. Moving the fallback after the base rule left zero occluded final titles in the same fourteen cases. Accept. Visual evidence includes `before/history-light-320.png` and `after/history-light-320.png`.

## H06 · supplier settlement

In 20 concurrent synthetic storage failures the last delay served no subsequent attempt. Removing it reduced median/p95 rejection time from 3,506.3/3,507.6 to 1,508.1/1,508.5 ms. Both runs made 20 supplier calls and 60 storage attempts. A pre-aborted job went from one dispatch to zero. Keep. See [integration evidence](integration-evidence.md) for the fault model and unverified live quotas.

## H07 · theme and layout

Two dark declaration blocks became one. Explicit and OS preference token comparisons cover foreground, background, cards, primary, muted foreground and sidebar. Light muted foreground lightness moved from 0.547 to 0.53 in OKLCH. At 390 px axe flagged 50 metadata nodes at 4.4 to 1 on the light history fixture. The repeated checks found zero on this fixture after the change. Keep the shared palette and square corners.

The extended Chromium 160 pass captured 30 paths at 390 and 1440 px in both themes. It checked seven widths in each theme after two animation frames and recorded zero settled horizontal overflow. Axe ran on six selected surfaces in both themes at 390 px. Two types of aborted resources were observed on immediate navigation away from the workspace, the logo and notification request. These cancellations warrant distinction from server errors. The original fixture lacked several routes, so unsupported baseline views cannot establish visual parity. Native mobile, font payload analysis, real zoom, assistive technology and full RTL remain open.

## Final build timing check

Repeated the same 20-pair comparison after all UI and paging changes. Then swapped localhost ports and reversed the initial sampling order. Each cell gives p50 / p95 in milliseconds. The first swapped dashboard attempt timed out on navigation after four pairs during the interruption. Preserve those partial data separately and use the complete 20-pair rerun below.

| Metric | Base | Final | Swapped base | Swapped final |
|---|---:|---:|---:|---:|
| Dashboard first byte | 25.65 / 47.40 | 34.65 / 93.60 | 28.50 / 77.60 | 31.55 / 53.20 |
| Dashboard observed LCP | 128 / 188 | 128 / 212 | 126 / 336 | 118 / 176 |
| Apply until URL changes | 47.22 / 76.19 | 47.19 / 52.39 | 47.63 / 65.50 | 47.66 / 66.34 |
| Projects first byte | 23.30 / 33.70 | 23.05 / 45.80 | 24.50 / 35.00 | 23.90 / 36.60 |
| Projects observed LCP | 90 / 116 | 96 / 144 | 90 / 140 | 88 / 120 |

The dashboard kept one measured range analytics call on entry and one on Apply. Early layout shift remained zero. Tail latency varied with run order. The dashboard median first byte and Projects p95 first byte were higher in both final comparisons. Keep the correctness fixes and leave the performance gate open for production-like profiling before release. The local files are `perf-verified.json`, `perf-swap.json`, `perf-swap.log`, `perf-dashboard.json` and `probe-verified.log`.

## Seeded replay · 16 December 2026

Node 24.23, production Next webpack, loopback PostgREST 16.8, PostgreSQL 17.5, one platform actor, four workspaces. The earlier 52-path build and first follow-up build ran sequentially. The operational volume was the same, with new groups and provider snapshots on the follow-up. Each HTTP row uses three warm requests followed by 20 sequential full-body requests. Times are milliseconds, nearest rank p50 / p95. These are small diagnostic samples, independent of layout checks.

| Route | Earlier staged build | First follow-up |
|---|---:|---:|
| Platform | 25.8 / 35.7 | 40.5 / 52.1 |
| Command center | 28.8 / 35.3 | 29.4 / 37.8 |
| Projects | 18.8 / 26.1 | 20.4 / 25.6 |
| Time | 272.1 / 282.3 | 259.8 / 271.1 |
| Notifications count | 899.5 / 960.0 | 518.5 / 526.7 |

Platform now includes a scoped RPC and a page of up to fifteen invitation rows, forms and deletion confirmations. Retain that functional cost for review. The new dashboard also fetches reporting relationships. The small Projects median increase coincided with a lower p95. These runs do not isolate all variance in dashboard and Projects timing. No scored convergence claim.

The inbox count was dominated by submitted time records. In an otherwise identical native clone the reviewer check repeated a feature query already performed for every item. Before and after applying only 20261215130001, median latency over five calls fell from 761.992 to 480.587 ms, with 1,923 unread in both runs. Stress fell from 4,642.794 to 2,874.110 ms at 9,287 unread. This eliminates a redundant check while keeping current reviewer authorization. The stress tail still warrants profiling. See the local evidence files native-before, native-after, stress-pre, stress-post and before-perf.log / after-perf.log.

Owner analytics selected 1 / 2 / 4 tasks on minimal, 3 / 13 / 40 on realistic and 12 / 64 / 199 on stress for 7 / 30 / 90 Cairo days. All nine windows matched an independent count of source tasks and all contained 12 roster members. Run tests/seed/dashboard.sql in each profile.

### Final build repeat

Same loopback method, 20 measured requests per route. Final p50 / p95 in ms were Platform 42.0 / 47.5, Command center 29.4 / 32.6, Projects 16.9 / 18.7, Time 243.2 / 261.6 and Notifications 534.6 / 597.9. Compared with the earlier staged build the higher Projects tail did not recur. Dashboard median remained 0.6 ms higher and the p95 was 2.7 ms lower. Platform remains the largest added cost. No attempt was made to remove authorization or omit invitation content to improve that number. Real devices, network conditions and cold provider synchronization remain unmeasured.

The browser dashboard test exercised all available section selectors for an owner, analyst and member. It made 16 changes across 13 distinct section IDs including Mission Control. It checked a reload, an invalid window, a valid inclusive window at 320 px and an independent reset in each of four contexts. See release-dashboard.log. The seeded narrow navigation was reduced from four rows of links to one keyboard-reachable strip with local scrolling. At 390 px the first date header moved from y=421 to y=321 in the captured platform view.

## Resumed checks on 16 December

Unscored local measurements. The directory controls now reach row 101 for projects, sources, files and workspaces. A realistic campaign draft retained both the project and entered name across a page change and an empty search in the oversized browser fixture. The stress profile contains 105 projects and 400 tasks per team. The final page and selected value were reachable without fetching the full directory.

The table compares a single production build before and after the final database change. The same platform identity, workspace, loopback origins, Chromium harness and database profiles were used. The harness measures full response time with Node fetch, discards three warmups and reports positions 10 and 19 of 20 sorted observations per endpoint. It does not measure the time to paint the page. The first realistic run after the directory changes showed dashboard and Projects p95 changes of +0.2 and +0.3 ms against the earlier build. Their medians decreased 0.5 and 0.7 ms. Those small changes do not establish a regression or a speedup.

### Approval query experiment

The realistic and stress Time routes return a page of rows while computing totals over 400 and 2,000 entries respectively. The platform inbox counted 1,923 and 9,287 unread items. In separate read-only PostgreSQL sessions, transaction-local function statistics showed 4,354 and 18,952 calls to private.account_is_approved for the two Time reads and 9,198 and 45,534 for the two notification counts. Approval self time on stress was 376 and 943 ms. Counts include nested checks. Adding inclusive times would double count calls.

The single controlled change was to run the same approval predicate in PL/pgSQL, allowing the database to reuse its prepared plan. See [PostgreSQL 17 plan caching](https://www.postgresql.org/docs/17/plpgsql-implementation.html#PLPGSQL-PLAN-CACHING). Three combined Time and unread count samples before and three after within each transaction gave the following medians. Each experiment ended in a rollback.

| Profile | Before, ms | After, ms | Reduction | Entry and unread counts |
|---|---:|---:|---:|---|
| Realistic | 657.301 | 454.632 | 30.8% | 400 and 1,923, unchanged |
| Stress | 3,259.829 | 2,235.525 | 31.4% | 2,000 and 9,287, unchanged |

Retained in [the forward migration](../../supabase/migrations/20261216210000_account_approval_plan.sql). The approval decision is reevaluated against the current statement snapshot. No account decision is stored across sessions. The migration retained owner, ACL, security definer, stability and search path settings. All 50 local identities in each populated profile matched before and after. The regression test in tests/workspace-approval-boundary.sql alternates pending and approved actors, tests null input, bans and restores an actor, then checks deletion in the same session. See resume-profile-portal_demo_*.log, resume-ab-portal_demo_*.log and resume-156-apply.log in the temporary evidence directory.

### Full route responses before and after migration 156

| Endpoint | Realistic before p50 / p95 ms | Realistic after | Stress before | Stress after |
|---|---:|---:|---:|---:|
| Platform | 38.9 / 41.5 | 32.6 / 40.7 | 56.6 / 60.6 | 43.5 / 46.3 |
| Command center | 28.9 / 32.8 | 27.4 / 31.6 | 31.8 / 44.4 | 30.0 / 39.5 |
| Projects | 16.2 / 19.0 | 14.5 / 17.0 | 56.1 / 64.7 | 44.5 / 51.6 |
| Time | 242.6 / 260.4 | 175.9 / 186.8 | 964.4 / 1,028.1 | 654.3 / 683.3 |
| Notifications | 523.1 / 546.8 | 367.8 / 427.8 | 2,562.3 / 2,598.0 | 1,776.9 / 1,824.9 |

The stress notification median fell 30.7% and the Time median fell 32.2%. The repeated authorization work still grows with the number of eligible rows. The application was rebuilt with the same application sources before the second run. Only the rollback experiment above isolates the predicate change. These sequential runs are indicative. Do not use small differences as evidence that a component render improved. The inbox still took over 1.7 s at the stress median. Further work should measure how to share identical actor checks within a single statement without bypassing per-record eligibility, and collect cold and real-device samples. The Hill Climb remains open.

Compare resume-perf.log and resume-stress-perf.log with resume-156-perf.log and resume-156-stress-perf.log. Raw sorted observations are in next-preview and verified156 under perf/timings.json and stress-perf/timings.json. Use the [local preview procedure](../demo-accounts.md) with each profile to repeat.
