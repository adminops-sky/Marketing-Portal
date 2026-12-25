# Marketing Portal — Dashboard Layout and Collapsible Section Refactor

## Shell, overview and deletion review · 20 December 2026

### Workspace controls

The switcher previously stayed open as the page scrolled. The two sidebar menus now share fixed positioning and a capture listener that ignores their own scrolling content. Escape restores focus. Personal demos link to the existing demo cleanup flow. Normal deletion still needs the exact workspace name, followed by an alert with Cancel initially focused. Enter in the name field, Escape and Cancel all left the submission count at zero. Explicit confirmation sent one request and a simulated rename was rejected.

The shared alert in `modules/workspace/record-controls.tsx` handles existing record dialogs and form actions. The audit covered accounts and demos, invitations, member and owner removal, roles, profile photos, credentials, social and Google disconnects, push devices, listening rules, assignments, files, time records and directory records. The focused browser checks exercise representative controls including a named submitter. They do not delete real provider data.

Supabase recorded the [creator migration and verification](portal-resume-verification.md#workspace-deletion-verification) as `20261220053123` on jupiterdashboard. It stores the actor at creation and backfills personal demos and unambiguous workspace creation events. Admin membership alone does not prove creation. The shell uses the same permission function as the guarded route, and the mutation checks again with the workspace and current membership locked. Direct RPC deletion previously bypassed the shared demo member restriction. A native PostgreSQL reproduction failed before the added guard and passed afterward.

### Overview and advisor checkpoint

- Consolidated workspace reads in the authenticated shell RPC. The fallback supports installations that lack the RPC. Personal totals avoid unnecessary aggregation. No additional browser call is needed for the delete menu.
- Advisor results load on demand. The settings action replaces the missing pilot export. Owners and admins with full Tasks access can set the workspace instructions, criteria and priority. The provider selects from constrained recommendations. The configured text can reach the provider, so keep sensitive data out of those fields. Provider tests used fixtures.
- The header groups workspace identity and page title with search and account controls. Tested search focus return, forced colors, settings persistence, denied member access and eight advisor accessibility scans at 320, 390, 768 and 1440 px. The previous dashboard sweep covered 460 layout samples and 184 automated accessibility scans across both themes and directions. Manual screen reader review and field interaction latency remain open.

Local PostgreSQL and Chromium medians over nine loads per role before and after the overview changes, prior to the final switcher work. Timings are in milliseconds. REST counts reflect server requests. Resource counts are browser resources.

| Overview | Load | TTFB | LCP | CLS | Resources | REST calls | Median REST time | HTML kB | Decoded JS kB |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Owner | 395 → 236 | 83 → 65 | 272 → 200 | 0 → 0 | 47 → 47 | 12 → 8 | 11.8 → 11.8 | 277 → 278 | 1,866 → 1,867 |
| Member | 181 → 163 | 51 → 40 | 136 → 136 | 0 → 0 | 42 → 42 | 11 → 8 | 5.5 → 8.4 | 110 → 110 | 1,866 → 1,867 |
| Super Admin | 220 → 183 | 48 → 34 | 200 → 152 | 0 → 0 | 49 → 49 | 10 → 7 | 5.9 → 5.8 | 279 → 280 | 1,866 → 1,867 |

Personal totals, five native EXPLAIN ANALYZE samples per profile, had median times of 23.072 → 3.866 ms for 12 visible records and 129.436 → 26.103 ms for 105. The member median per REST call rose while total calls fell. Owner load still exceeded the older 186 ms run. Decoded JavaScript grew by 591 bytes. These measurements do not establish production latency.

### Release evidence

`npm run test:ci` passed in an isolated checkout with alternate loopback ports. The run included lint, strict typecheck, 119 unit results, 34 SQL files, the production build, eight HTTP tests and 113 browser results including 22 nested route checks. An additional assignment test passed alongside the four switcher and deletion cases. After tightening the demo guard all 34 SQL files passed again. PostgreSQL 17.5 passed both fresh creation and historical backfill in separate rolled-back transactions, including unknown creators, other admins, demotion, OAuth, stale names and multi-member demos. The local import scan found 333 files and 1,361 edges, zero cycles, zero unresolved imports and zero server-only modules reachable from client entries. Both dependency audits at the overview checkpoint reported zero vulnerabilities.

Temporary local evidence under `/private/tmp/portal-evening-1217` includes `advisor-before.log`, `advisor-final.log`, `advisor-verified/`, `verify-settings.log`, `switch-repro.log`, `switch-extra.log`, `switch-shots/`, `workspace-final-ci.log`, `creator-pglite.log`, `creator-native.log` and `creator-backfill.log`. See the [migration record](portal-resume-verification.md#manual-release-sequence) for hosted and staged versions.

## Implementation record · 19 December 2026

This revision supersedes the earlier accordion layout. The original brief and acceptance list follow the verification record. The supplied conversation, product direction, working tree and the dashboard plan were the design inputs. The route inventory uses `/w/[workspace]` as its prefix except for platform administration.

### Layout decisions and route coverage

| Destination | Visible information and controls | Implementation and evidence |
| --- | --- | --- |
| Overview and Command center | Member progress, five upcoming tasks, team totals, performance, assignments and advice, client and project delivery, then listening. Each permitted section has its own dates. The section menu and total links focus the target directly. | `modules/workspace/dashboard-range-*.tsx`, `dashboard-summary.tsx`, `manager-overview.tsx`. Browser range, keyboard, forced colors, error recovery and reset tests. |
| Personal overview | Daily volume first where assigned tasks are available. Personal totals and queue follow. Listening-only users start with collection activity. | `personal-section.tsx`, `command-center-charts.tsx`. Personal range changes and native reconciliation of 36 personal windows. |
| Operations overview | Live timer state, daily volumes, status shares, deadlines, ratings and links. | `task-review-summary.tsx`, `task-review.module.css`. Seed checks compare plot and deadlines. Project-only and restricted roles stay scoped. |
| Tasks, list and board | Status distribution with counts and shares, bounded assignee breakdown, current time filters and task records. Progress covers all assignment dates. | `task-progress.tsx`, `assignee-progress-chart.tsx`. Duration, board, assignment and permission tests. |
| Time tracker and task time | Timer, entries or tasks, approved share of logged seconds, review controls, saved timers and working hours. Units do not change the fraction. No bar for a zero denominator. | `time-view.tsx`, `time-report-controls.tsx`, `task-time-report.tsx`, `working-hours.tsx`. Role checks, entry units, CSV, paging and keyboard navigation. |
| Company Portfolio, also called Brand Portfolio | Scope, observed coverage and sync, full-width current trend, grouped provider metrics, content, available history and notes. | `modules/meta/social-view.tsx`, `portfolio-view.tsx` and `social-trend.tsx`. Four fixture provider views distinguish gaps from measured zeros. Realistic local account is explicitly labeled demo. |
| Google reports | Ads, Analytics 4 and Search Console keep scoped source and dates. Plot precedes selectable KPI groups, notes, opportunities and paged source rows. | `modules/google/report-*.tsx`. Fixture tests cover every mapped source, metric selection and chart focus, CSV access, unmapped clients, invalid dates, sorting and detail dialogs. |
| Market Intelligence and Competitor Watch | Activity above totals and topic breakdowns. Share-of-voice bars use the returned mention denominator. Evidence, coverage and urgent reviews stay available. | `modules/listening/activity-chart.tsx`, `views.tsx`, `competitor-watch.tsx`. Seeded empty states plus isolated populated browser fixtures. No fabricated listening records added to any seed. |
| Reports, Signals and Crisis watch | Snapshot records and queues keep their existing scopes and row actions. | Existing `modules/listening` views. Checked route and access behavior. No additional analytics source. |
| Client accounts, Projects and Campaigns | Existing filtered directories and pagers retain their row actions. The client and project charts on Command center have independent full rows. | Directory, account archive, project and campaign browser tests. |
| Platform administration | Account approvals, invitations, workspaces and user logs retain their permission gates. | Existing `app/platform` views. Fixture tests cover invitation state, access, paging, role administration and workspace routing. |

The shared chart height follows the content container between 15 and 22 rem. Quantitative data is available without expanding a dashboard. Exact-value alternatives for plots, evidence for a specific item, filter controls, setup, confirmation, editing and creation forms retain their distinct interactions. The task chart keeps its existing bounded initial assignee list and show-all control. No new chart library, design system or CRM functionality was added.

### Architecture, data and security

Graphify reported 3,413 nodes and 8,419 edges at `b5461125e3804eb53b034290ca03d8d41a0aa6c4`, matching local HEAD. The promoted graph excludes staged work. The local TypeScript import scan covered 332 files and 1,348 runtime edges. It found zero import cycles, unresolved local imports or server-only modules reachable from the 81 client entry points. The scan counted 34 direct test targets, which is not a statement coverage percentage.

- Removed the shared dashboard disclosure branch, redundant open state and manual ancestor opening. Task status links now inherit live ranges. Only an explicit range override may change a range. This prevents a reset date from returning through old links.
- Personal totals start their independent overview and task reads together. The manager avoids unused sentiment catalog requests and role lookups. Workspace context and section date selection still gate analytics. Team rows only receive the fields they display. Google row details no longer receive the complete report and mapping.
- Listening registers signal insert handlers only on destinations showing new signals. Source history listens for run inserts and updates. Channel cleanup stays scoped to the mounted workspace. No shared data cache or policy exception was introduced.
- All 20 runtime dependencies have source references. The 11 development dependencies are accounted for by tools and ambient types. Both full and production-only npm audits returned zero known vulnerabilities. No package or lockfile changes were warranted.
- PostgreSQL 17 checks ran as authenticated demo users through isolated Unix sockets. Dashboard and permissions suites passed in realistic and stress profiles, including workspace denial, supervisor and time capability checks, invitation scope and pagination. The permissions test originally assumed six invites per workspace. It now checks distinct IDs through the extra lookahead row for both 24 and 120 seeded invitations.
- Three authenticated EXPLAIN ANALYZE runs of the existing task-duration query yielded median 275.3 ms on realistic and 1,292.4 ms on stress. A grouped aggregate candidate measured 272.8 ms and 1,316.6 ms respectively. It was rolled back and discarded. The stress result remains a performance risk. No migration, new index or RLS change is included in this revision.
- The read-only Supabase issue scan reported [disabled leaked-password checks](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection), [78 authenticated security-definer grants](https://supabase.com/docs/guides/database/database-linter?lint=0029_authenticated_security_definer_function_executable) and [one multiple permissive policy warning](https://supabase.com/docs/guides/database/database-linter?lint=0006_multiple_permissive_policies). These need separate grant and policy review before any hosted changes. The scan alone cannot establish exploitability. No hosted service was mutated.

### Reading order and measured layout

The graph leads each analytical dashboard. The primary selector and date controls sit directly above the plot. The legend, date inspector and related records follow. Command center orders the Sections menu and the reports identically. Team activity and performance come first. Workload pairs assignment analytics with management advice. Clients and projects share a delivery view. Listening keeps its own scope. These are visible reports, with no extra clicks to reveal the metrics. Personal dashboards lead with the permitted activity series. Operational screens keep controls for starting a timer or choosing a task in reach.

These are plotted bounds in CSS pixels on the realistic demo profile. Vertical positions are measured from the top of the viewport on load. The early position probes predate the full-width chart change. The performance baseline below was taken later, just before removing the remaining folds.

| View | Mobile plot top at 390 px | Desktop plot at 1,440 px |
| --- | ---: | ---: |
| Member progress | 1,376 → 451 | 679 × 224 → 1,078 × 335 |
| Personal overview | 1,352 → 330 | 514 × 304 → 1,086 × 326 |
| Company Portfolio | 920 → 659 | 737 × 208 → 1,107 × 332 |
| Operations overview | 643 → 431 | 1,075 × 304 → 1,075 × 323 |
| Google Ads | 2,356 → 660 | 1,107 × 336 → 1,107 × 333 |
| Analytics 4 | 2,198 → 660 | 1,107 × 336 → 1,107 × 333 |
| Search Console | 1,674 → 660 | 1,107 × 336 → 1,107 × 333 |

At 390 px, pairing Apply with the comparison period and aligning the metric picker with the title moved the Google plot from an intermediate 805 px to 660 px. Long labels can wrap. Source or access warnings remain visible. The Tasks rating shares the assignment header, removing the vacant mobile half-card. The time reports use a share bar with exact text values. The timer remains above the log. On the smallest screens some plots still require scrolling to read in full.

### Performance evidence

Local production builds, Chromium at 1,440 × 900, Next.js, loopback PostgREST and PostgreSQL 17. Each side contains 20 route and viewer combinations with one warmup and three measured navigations per combination. The baseline reused a tab. The final sweep opened a fresh page per route to avoid retaining earlier screens. Compare sizes and counts directly. Treat local timing differences as observations only. The before and after tabs have different cache and garbage collection histories.

Each entry gives the median before → after. Times are milliseconds. Load is the navigation load event. LCP and cumulative layout shift were sampled through 480 ms after fonts were ready. Resources count completed browser resource entries, including local cache hits. REST counts are server calls observed between START and MEASURE. Their timing column is the median per-navigation median, including the local proxy. These calls can overlap. Document and script sizes are decoded decimal kB. The same JavaScript can serve several routes.

| Route and viewer | Load | TTFB | LCP | CLS | Resources | REST | REST ms | HTML kB | JS kB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Owner overview | 186 → 188 | 50 → 56 | 168 → 164 | 0.000 → 0.000 | 47 → 47 | 13 → 12 | 5.6 → 4.0 | 280 → 276 | 1,867 → 1,866 |
| Owner portfolio | 141 → 162 | 34 → 47 | 120 → 136 | 0.000 → 0.000 | 43 → 43 | 10 → 10 | 2.4 → 3.3 | 103 → 100 | 1,867 → 1,866 |
| Owner operations | 184 → 172 | 59 → 51 | 164 → 140 | 0.000 → 0.000 | 49 → 49 | 9 → 9 | 6.4 → 3.8 | 126 → 125 | 1,867 → 1,866 |
| Owner tasks | 484 → 445 | 48 → 51 | 536 → 504 | 0.000 → 0.000 | 50 → 50 | 14 → 14 | 17.3 → 13.1 | 441 → 454 | 1,867 → 1,866 |
| Owner time | 577 → 543 | 47 → 54 | 184 → 164 | 0.086 → 0.000 | 48 → 46 | 15 → 15 | 12.4 → 10.4 | 669 → 665 | 1,867 → 1,866 |
| Owner time by task | 426 → 412 | 51 → 40 | 140 → 144 | 0.000 → 0.000 | 47 → 47 | 9 → 9 | 6.0 → 2.1 | 111 → 111 | 1,867 → 1,866 |
| Owner Google ads | 235 → 162 | 63 → 47 | 152 → 124 | 0.000 → 0.000 | 46 → 43 | 12 → 12 | 7.7 → 6.5 | 136 → 130 | 1,867 → 1,866 |
| Owner Google ga4 | 185 → 158 | 46 → 45 | 128 → 128 | 0.000 → 0.000 | 46 → 43 | 12 → 12 | 6.6 → 6.3 | 128 → 122 | 1,867 → 1,866 |
| Owner Google search-console | 187 → 153 | 50 → 46 | 140 → 132 | 0.000 → 0.000 | 46 → 43 | 12 → 12 | 6.9 → 4.8 | 118 → 112 | 1,867 → 1,866 |
| Owner listening | 169 → 148 | 49 → 46 | 132 → 116 | 0.000 → 0.000 | 46 → 46 | 11 → 11 | 6.0 → 3.6 | 85 → 84 | 1,867 → 1,866 |
| Owner Competitors | 214 → 149 | 49 → 46 | 160 → 124 | 0.000 → 0.000 | 44 → 44 | 14 → 14 | 8.9 → 4.0 | 84 → 84 | 1,867 → 1,866 |
| Owner Reports | 174 → 149 | 42 → 47 | 120 → 120 | 0.000 → 0.000 | 43 → 43 | 8 → 8 | 3.9 → 2.7 | 76 → 76 | 1,867 → 1,866 |
| Owner accounts | 191 → 154 | 52 → 45 | 148 → 136 | 0.000 → 0.000 | 44 → 44 | 9 → 9 | 7.6 → 3.8 | 201 → 201 | 1,867 → 1,866 |
| Owner projects | 184 → 155 | 52 → 45 | 148 → 124 | 0.000 → 0.000 | 44 → 44 | 8 → 8 | 6.2 → 3.5 | 183 → 183 | 1,867 → 1,866 |
| Owner campaigns | 206 → 158 | 51 → 45 | 164 → 140 | 0.000 → 0.000 | 44 → 44 | 9 → 9 | 5.0 → 3.6 | 217 → 217 | 1,867 → 1,866 |
| Member overview | 288 → 158 | 72 → 48 | 208 → 124 | 0.000 → 0.000 | 42 → 42 | 11 → 11 | 7.3 → 3.6 | 110 → 109 | 1,867 → 1,866 |
| Member operations | 219 → 162 | 44 → 47 | 152 → 144 | 0.000 → 0.000 | 49 → 49 | 10 → 10 | 6.8 → 2.9 | 109 → 108 | 1,867 → 1,866 |
| Member tasks | 251 → 174 | 55 → 50 | 472 → 468 | 0.000 → 0.000 | 48 → 48 | 13 → 13 | 16.5 → 12.6 | 285 → 284 | 1,867 → 1,866 |
| Member time | 324 → 487 | 51 → 65 | 448 → 440 | 0.000 → 0.000 | 46 → 44 | 16 → 16 | 12.9 → 24.7 | 563 → 562 | 1,867 → 1,866 |
| Platform | 159 → 164 | 49 → 51 | 128 → 148 | 0.000 → 0.000 | 48 → 48 | 7 → 7 | 6.7 → 5.6 | 144 → 144 | 1,104 → 1,104 |

The owner overview made one fewer REST call. Google reports used three fewer resources and smaller HTML documents. Owner Tasks grew by 13 kB of HTML to keep the assignee breakdown available. The time log placeholder reserved room for the streamed data. Its owner median CLS changed from 0.086 to zero. The layout sweep measured 1,865,528 decoded script bytes for the owner compared with 1,866,607. This small difference does not establish a meaningful bundle reduction. Navigation follow-up measurements appear below.

**Timing investigation.** The largest load regression in the initial sweep was member time. The same 16 REST calls included a 1,331 ms duration query and 708/774 ms reads for time entries and tasks during one navigation. The baseline duration query took 259–273 ms. A seven-load rerun measured 317 ms median page load against the original 324 ms. The same outlier did not recur. Portfolio took 192 ms versus 141 ms on repeat, including a TTFB change from 34 to 50 ms and median REST time from 2.4 to 7.1 ms. The number of calls and resources stayed constant, and the document shrank. The larger always-visible plot is retained for readability. There is no measured speed gain on this page. Retest with field traffic to distinguish render time from variation in loopback service timing.

Memory samples ranged from 47.4 to 517.8 MB before and from 18.7 to 85.8 MB in the layout sweep. Fresh pages reset the JS heap, so this does not quantify memory savings. Four switches between Task activity and Team total took 70.8, 31.5, 31.6 and 31.7 ms from click handling to a second animation frame. This is a local rendering proxy. There is no field INP or per-component CPU profile.

**Repeat measurements before correcting platform shifts** use the same units and the original three baseline samples against seven new navigations.

| Route and viewer | Load | TTFB | LCP | CLS | Resources | REST | REST ms | HTML kB | JS kB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Owner overview | 186 → 218 | 50 → 50 | 168 → 188 | 0.000 → 0.000 | 47 → 47 | 13 → 12 | 5.6 → 6.5 | 280 → 276 | 1,867 → 1,866 |
| Owner portfolio | 141 → 192 | 34 → 50 | 120 → 152 | 0.000 → 0.000 | 43 → 43 | 10 → 10 | 2.4 → 7.1 | 103 → 100 | 1,867 → 1,866 |
| Owner time | 577 → 601 | 47 → 55 | 184 → 188 | 0.086 → 0.000 | 48 → 46 | 15 → 15 | 12.4 → 13.4 | 669 → 665 | 1,867 → 1,866 |
| Member time | 324 → 317 | 51 → 55 | 448 → 460 | 0.000 → 0.000 | 46 → 44 | 16 → 16 | 12.9 → 10.7 | 563 → 562 | 1,867 → 1,866 |
| Platform | 159 → 140 | 49 → 48 | 128 → 128 | 0.000 → 0.238 | 48 → 66 | 7 → 7 | 6.7 → 5.1 | 144 → 144 | 1,104 → 1,104 |

### Navigation, layout stability and login follow-up · 20 December 2026

- The hierarchy follows [Tableau’s dashboard guidance](https://help.tableau.com/current/pro/desktop/en-us/dashboards_best_practices.htm). The main activity chart spans the leading edge of the workspace. Chart mode and the reporting period stay above it. The selected date, series values and period totals share an inspector under the plot. The five deadlines follow. The portal keeps its existing Lyra colors and Geist and Oxanium typography.
- A direct fragment jump could position the heading while content above was still loading. In the Turbopack test with a 3.4 s analytics delay, Assigned projects finished 604 px from the top of a 390 × 780 viewport. After closing the nonmodal menu the selected section receives focus, scrolls into view and gets a leading accent. Only while reports are loading, a resize observer keeps the target aligned. Wheel, touch, pointer, keyboard or history navigation and component cleanup release the observer. The final heading was at 72 px on mobile and desktop. Normal link URLs, repeat selections, keyboard operation and Escape remain supported.
- The exact two extension attributes in the report reproduced the hydration warning on `/login` in development. No server data mismatch was needed to trigger it. The layout allows pre-hydration differences on the attribute-free body. [React documents the one-level scope](https://react.dev/reference/react-dom/client/hydrateRoot#suppressing-unavoidable-hydration-mismatch-errors). Descendants retain checks. Future app-controlled body attributes need explicit testing. The dev replay with the injected attributes produced no hydration warning. The regression test also operates the password toggle.
- The extra platform samples exposed a pre-existing 0.238 shift on four of seven navigations. A one-line invitation placeholder let workspace links appear before the invitation panel displaced them. The invitation list and directory now reveal together and list links avoid speculative prefetches. The trade-off is that these links wait for invitation data. Account approvals stream independently of this boundary. Seven new platform loads had zero observed shift and a median of 48 resource entries. The invitation regression test delays the response and checks the directory is not displaced.
- Two browser selectors previously matched unrelated or hidden DOM nodes. The tests now select the accessible project link and the duration text field inside its named filter form. Unit switching still has to preserve both the applied query and unsaved input. The final run also checks hydration messages on that path.

**Final overview and platform measurements** compare the original baseline against five further loads after these follow-ups. The other route rows above were captured before the final menu and login changes. No field latency guarantee is implied.

| Route and viewer | Load | TTFB | LCP | CLS | Resources | REST | REST ms | HTML kB | JS kB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Owner overview | 186 → 256 | 50 → 55 | 168 → 220 | 0.000 → 0.000 | 47 → 47 | 13 → 12 | 5.6 → 9.8 | 280 → 277 | 1,867 → 1,866 |
| Member overview | 288 → 176 | 72 → 51 | 208 → 148 | 0.000 → 0.000 | 42 → 42 | 11 → 11 | 7.3 → 4.1 | 110 → 110 | 1,867 → 1,866 |
| Platform | 159 → 143 | 49 → 36 | 128 → 128 | 0.000 → 0.000 | 48 → 48 | 7 → 7 | 6.7 → 3.6 | 144 → 145 | 1,104 → 1,104 |

In the final local run owner load increased from 186 to 256 ms, while member load moved from 288 to 176 ms. The later owner run crossed the Cairo date boundary and used a different browser session. Its notification RPC median increased from 39.9 to 56.4 ms and period analytics increased from 25.6 to 31.9 ms. These concurrent timings do not explain the entire difference. The navigation observer starts only on a jump while content loads. Owner request count fell from 13 to 12 and the decoded script volume changed from 1,866,607 to 1,866,329 bytes. Treat owner load and first chart selection (190 ms to the second frame, subsequent selections 29–32 ms) as follow-up profiling targets. No general speedup is claimed.

### Regression evidence

- **Build and code checks** — Local lint, TypeScript, production build, 116 Node results, 33 PGlite SQL files, migration replay, 322 RPC and 23 table contracts and eight HTTP results passed. The SQL files and contract counts are separate from the Node results.
- **Browser tests** — The final `npm run test:ci` passed all 108 Chromium results (86 top-level and 22 nested route results). The suite exercises ten scoped roles, every full-management destination, personal sections, repeated selections and keyboard activation. An earlier run timed out during profile navigation and board keyboard selection. An isolated keyboard trace reached the Cancelled lane and scrolled 1,147 px. Both cases passed in the final run with the original timeouts. The navigation test initially expected the former Delivery and Insights labels. It now checks Team, Workload, Clients and projects, and Listening, followed by focus transfer, forced colors and resize checks.
- **Access** — Tests cover owner, admin, MD, head, manager, lead, member, analyst, viewer, custom, pending and disabled accounts, platform administration, direct access and incomplete permission schemas. Twelve local workspace positions passed section visibility checks, including two admins with equal scopes. Platform switching kept two workspaces separate. The second workspace was denied to an unassigned admin. Local provider checks exercise fixtures. No real provider grant or delivery claim follows from these tests.
- **Seeded checks** — 17 connection and navigation checkpoints and 16 date updates passed. Independent SQL reconciled 7, 30 and 90 day team totals (7 / 18 / 44 realistic and 35 / 87 / 222 stress) and 36 personal windows per profile. The 23 route and viewer combinations passed in light and dark themes at 320, 390, 768, 1,024 and 1,440 px, with LTR and forced RTL. This gives 460 repeated geometry checks. There were no recorded page errors or horizontal overflows. The 46 LTR mobile axe scans covered WCAG 2.0 A/AA, 2.1 A/AA and 2.2 AA tags and reported zero violations.
- **Visual comparison** — 200 baseline and 200 layout-sweep viewport captures across 20 route and viewer combinations, five widths (390, 768, 1,024, 1,440 and 1,920 px) and two themes. Additional earlier geometry probes document the previous split graphs. No overflows appeared in the layout sweep. The latest follow-up provides another 30 captures for owner and personal overview and platform administration. The local archive `dashboard-layout-evidence.zip` includes images, measurements, architecture, SQL and test summaries. It is intentionally outside version control.
- **Reproduction** — Use a clean, environment-free copy for `npm run test:ci`. Use the private realistic and stress environments described in `tests/seed/` for the native suites. In this session the expanded browser harness ran `connections dashboard matrix rtl` with the repository checks and additional Google, listening and task-time destinations. The browser evidence uses local demo workspaces. No production write is needed.

### Decisions and limits

The latest instruction places plots ahead of KPI grids on analytical screens. This supersedes the proposed KPI-first order in the original checklist. The control and metric grids wrap according to usable container width. Full-width charts occupy a single track. A fixed 12/6 grid across every component would force extra wrappers around existing tables and forms. Below-fold charts keep the existing bounded series and ordinary rendering. The request counts and layout measurements did not justify adding a second visibility state or loading on scroll. There is no new cache, client provider, polling or package.

The automated suite cannot verify every custom role permutation, field INP, real-device scrolling, screen reader output or the quality of Arabic copy. Test those before a public accessibility claim. The existing provider consent, scheduler, live history and hosted email dependencies remain separate. No credential, production migration, provider sync or deployment was performed for the layout change.

### Repository state

Local `main` at `b5461125`. The 274 incoming staged paths were preserved. This revision touches 54 paths including documentation and tests. The final index contains 280 changed paths, including all 274 from the prior checkpoint. `git status`, `git diff --cached --stat` and `git diff --cached --check` were used for the final review. No commit, merge, push, deployment or CI trigger.

### Changed paths in this revision

- **Root** — `DESIGN.MD`, `IMPLEMENTATION_PROGRESS.md`
- **app** — `globals.css`, `layout.tsx`
- **app/platform** — `page.tsx`
- **docs/refactor** — `workflow-hierarchy.md`, `marketing-portal-dashboard-layout-plan.md`
- **modules/google** — `google.module.css`, `report-details.tsx`, `report-trend.tsx`, `report-view.tsx`
- **modules/listening** — `activity-chart.tsx`, `competitor-watch.module.css`, `competitor-watch.tsx`, `realtime.tsx`, `signals.module.css`, `views.tsx`
- **modules/meta** — `portfolio-view.tsx`, `portfolio.module.css`, `social-trend.tsx`, `social-view.tsx`
- **modules/workspace** — `assignee-progress-chart.tsx`, `command-center-charts.tsx`, `command-center.module.css`, `dashboard-navigation.tsx`, `dashboard-range-region.tsx`, `dashboard-range-slot.tsx`, `dashboard-range.ts`, `dashboard-section-links.tsx`, `dashboard-summary.tsx`, `manager-overview.tsx`, `member-progress-chart.module.css`, `member-progress-chart.tsx`, `operations.module.css`, `overview.tsx`, `personal-section.tsx`, `task-analytics.tsx`, `task-progress.tsx`, `task-review-summary.tsx`, `task-review.module.css`, `task-time-report.tsx`, `team-performance.tsx`, `time-report-controls.tsx`, `time-view.tsx`, `work-timer.tsx`, `working-hours.tsx`
- **tests/browser** — `directory-pages.mjs`, `feature-routes.mjs`, `portal-boundaries.mjs`, `portal-v5-regression.mjs`, `supabase-fixture.mjs`, `theme.mjs`
- **tests/seed** — `browser.mjs`, `permissions.sql`

## Original implementation checklist

Checked items have local evidence above. Updated wording identifies the superseding graph-first direction and verification limits. The route proposals below are retained for comparison.

## 1. Objective

Refactor every dashboard into a consistent, responsive, continuously visible layout. Remove unnecessary foldable/collapsible dashboard content sections and improve information hierarchy without removing features, changing permissions, or altering data semantics.

Repository: `adminops-sky/Marketing-Portal`. Target stack: Next.js, TypeScript, shadcn/ui and existing Supabase-backed data access.

Reference: https://chatgpt.com/s/cx_6b26e326a1a88191ac459f0ecc973a50

The shared conversation could not be retrieved during preparation. Before implementation, reconcile this plan with that conversation if accessible and the actual repository. Dashboard names below are known candidates, not a verified route inventory.

## 2. Phase 0 — Audit and baseline

- [x] Inspect the repository, current branch, working tree, existing implementation plans and applicable agent instructions. Preserve unrelated changes.
- [x] Inventory all dashboard routes, shared layout components, role-specific variants, loading states, charts, filters and data dependencies.
- [x] Search for Accordion, Collapsible, disclosure components, `details`, expand/collapse state, chevrons, hidden content and persisted fold preferences. Identify which are dashboard content wrappers versus legitimate interactive controls.
- [x] Capture baseline screenshots at 390, 768, 1024, 1440 and 1920px, in both themes, with representative authorized roles and empty/populated datasets.
- [x] Record baseline request counts, rendering behavior and existing test results. Create a route-to-component checklist and prioritize shared fixes.

## 3. Phase 1 — Remove dashboard folds

- [x] Replace collapsible dashboard content wrappers with semantic sections and always-visible headings, descriptions and content.
- [x] Remove expand/collapse buttons, chevrons, fold-specific animations, state, effects and obsolete persisted preferences where no longer used. Preserve compatibility with unrelated preferences.
- [x] Do not replace folds with tabs, hidden panels or additional clicks merely to access existing dashboard metrics.
- [x] Preserve navigation/sidebar collapse, dropdowns, dialogs, filters, expandable table rows and mobile controls when they serve a distinct functional purpose.
- [x] Retain permission checks at the existing server and component boundaries. Always visible means visible to authorized users only.
- [x] Use pagination or bounded tables for large datasets; avoid mounting unbounded record lists simply because sections are expanded.

## 4. Phase 2 — Shared dashboard layout system

- [x] Reuse existing design tokens and primitives; introduce shared dashboard page header, section header, responsive grid, metric card and chart card only where duplication warrants it.
- [x] Follow the revised graph-first order. Place the heading, scope and filters above the primary plot, then show related totals, secondary analysis and records.
- [x] Use the revised full-width graph layout. Arrange controls and totals by available container width with narrow-screen stacking.
- [x] Use consistent spacing, card padding, typography, borders, alignment and chart heights. Avoid excessive nested cards, blank gaps, oversized headers and arbitrary fixed heights.
- [x] Give charts adequate width; align related charts and KPI cards. Keep chart legends, labels, tooltips and units readable. Prevent horizontal page overflow.
- [x] Keep filters near the data they affect; preserve existing URL/state behavior and clear active-filter indicators.
- [x] Keep loading, empty and error states in the relevant section and check shifts on the measured routes. Continue monitoring other combinations in the field.
- [ ] Complete manual screen reader and contrast review across assistive technologies. Keyboard, forced colors, reduced-motion support and automated accessibility checks are recorded above.

## 5. Phase 3 — Dashboard-by-dashboard implementation

Apply the following to existing routes only; confirm exact names and data availability during the audit. Preserve all existing metrics and actions. Proposed ordering is a design default, not a requirement to invent new metrics.

| Dashboard / module | Proposed layout order |
| --- | --- |
| Main dashboard | Workspace context and filters; overview KPIs; task and time trends; team/workspace summaries; recent activity |
| Command Center | Member and task KPIs; member progress; task analytics; detailed team breakdown |
| Mission Control | Task status KPIs; progress and deadline analysis; priorities and overdue items; task detail |
| Tasks dashboard | Status and assignee filters; task KPIs; progress by assignee; task distribution; task list |
| Time Tracker | Timer and task selection; time KPIs; trends and breakdowns; time logs |
| Platform administration | Platform KPIs; workspace and account summaries; invitations and operational records |
| Workspace dashboards | Workspace-specific KPIs; workload and team progress; activity and records |
| Google Tools Insights | Connection status and date filters; existing Search Console and GA4 metrics; trends; detailed reports |
| Brand Portfolio / social insights | Workspace and account context; existing platform KPIs; performance trends; content/account details |
| Market Intelligence / Social Listener | Existing monitoring filters; signal summaries; trends; detailed signals and results |
| Reports and other dashboard routes | Report context; summary metrics; analysis; detailed data |

- [x] For each route, remove folds, apply the shared layout, validate data and permissions, and compare before/after screenshots.
- [x] Do not add CRM, new integrations, synthetic metrics, or restore removed Google Tag Manager insights as part of this task.

## 6. Phase 4 — Performance and data integrity

- [x] Audit whether opening all sections causes request waterfalls, duplicate queries, expensive chart rendering or excessive client-side work.
- [x] Preserve existing server/client boundaries; parallelize independent reads where appropriate and reuse existing cache/query mechanisms with correct workspace and user scoping.
- [x] Evaluate viewport-aware rendering. Keep the current bounded visualizations visible. See the performance evidence above.
- [x] Preserve metric definitions, date ranges, timezone behavior, aggregation, filters, workspace isolation, role visibility and RLS enforcement.
- [x] No database migration or production database mutation is expected for this presentation refactor. Document any discovered backend dependency separately before changing it.

## 7. Phase 5 — Verification

- [x] Run repository lint, TypeScript checks, production build and relevant unit/integration tests using existing scripts.
- [x] Add regression tests verifying dashboard content is visible without expanding sections and legitimate interactive controls still work.
- [x] Run browser tests across the audited viewport sizes and light/dark themes; check charts, tables, filters, loading, empty and error states.
- [x] Verify authorized role variants and workspace switching, including two users with the same role and equivalent scope. Confirm no cross-workspace leakage or unauthorized data access.
- [x] Compare request counts and rendering performance against baseline; investigate material regressions rather than claiming improvement without measurements.
- [x] Confirm no lost metrics, actions, filters, navigation links, chart legends or existing functionality.

## 8. Acceptance criteria

- Every audited dashboard route has a consistent layout and no unnecessary collapsible content section.
- Authorized dashboard content is accessible without expand/collapse actions.
- No clipping, overlapping cards, unreadable charts or page-level horizontal overflow at tested viewport sizes.
- Existing data, permissions, filters and workspace isolation remain intact.
- All relevant checks pass, or pre-existing failures and blockers are explicitly documented.
- Before/after screenshots and a route-by-route completion matrix are delivered.

## 9. Delivery and repository safeguards

Implement in small coherent batches: audit → shared components → individual dashboards → regression testing. Avoid unrelated refactors and unnecessary dependencies. Use existing repository skills and design conventions where available.

At completion, provide changed files, dashboard coverage, removed fold components, test results, performance comparison, screenshots and remaining issues. Do not deploy, push, merge, commit, stage unrelated changes or mutate production services without explicit authorization for this task. Leave the implementation available for review.
