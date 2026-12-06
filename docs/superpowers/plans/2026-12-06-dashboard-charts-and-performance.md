# Dashboard charts, latency and integration architecture

**Delivery order:** establish a baseline, redesign the four panels, optimize the measured bottleneck, then verify the complete data path. This document scopes future implementation. Live provider health and latency are unverified.

## 1. Establish the baseline

- [ ] Read the installed Next.js guides for data fetching, caching and loading boundaries before editing code. Trace the three routes from page entry through workspace loaders to the active Supabase RPC definitions. Start with `modules/workspace/command-center-data.ts`, `mission-control-data.ts` in the same directory, and the latest applicable SQL in `supabase/migrations`.
- [ ] Capture desktop and narrow-screen screenshots with the same seeded workspace, role and period. Record chart totals, permitted drill-downs and filters. Include an individual member and a workspace manager.
- [ ] In a production-mode staging build, measure initial navigation, period change, assignee pagination and task update → visible chart refresh. Separate cold starts from repeat visits. For each interaction record sample size, median and p95, request count, bytes, server wait, database time and browser render time. Use repeatable fixtures and network settings.

## 2. Redesign the four panels

| Panel and implementation entry under modules/workspace | Design change | Acceptance check |
|---|---|---|
| Command Center · Member progress — member-progress-chart.tsx | Give the timeline the most space. Group view and measure controls above it, move member selection into a wrapping legend and emphasize the selected series. Keep date stepping beside the selected date. | Switch views and measures, isolate members, then inspect the same date using touch and keyboard. The visible value matches the baseline. |
| Command Center · Task analytics — task-analytics.tsx | Align assignee, status and count columns on a common grid. Use labeled status marks and right-aligned counts. Put filters above results and pagination below. On small screens keep identity and count together with a second line for status. | Filters, pagination and detail links retain context. Counts remain readable with long names and three-digit values. |
| Mission Control · Task progress — task-review-summary.tsx | Lead with total tasks and a compact status distribution with counts and shares. Put the 14-day trend below on a common scale. Keep review ratings in a separate subsection with their own denominator. | Trend labels communicate creation date grouped by current status. Personal and team totals reconcile independently. Distinguish unavailable data, zero tasks and zero ratings. |
| Tasks · Progress by assignee — assignee-progress-chart.tsx | Keep horizontal stacked bars on one shared count scale. Align totals at the row edge and use one status legend. Preserve expandable counts, task titles and permitted links. | Two assignees with identical status proportions and different workloads have proportionally different bar lengths. Long Arabic and English names, zero assignments and large teams remain readable. |

- [ ] Reuse existing chart containers, status definitions, tooltip and theme tokens. Keep status order and color consistent across panels. Validate at 360px and desktop widths, in both themes, at 200% zoom, with keyboard focus and reduced motion. Every plotted value must have a text equivalent reachable without hover.

## 3. Reduce the measured delay

- [ ] Trace the slowest interaction end to end with correlated browser, server and SQL timings. Inspect duplicate fetches, sequential independent reads, excessive task-title payloads, hydration cost and full-route refresh after mutations.
- [ ] Choose the smallest fix supported by the trace. Parallelize independent authorized reads, narrow selected columns or paginate details where appropriate. Inspect slow read plans with EXPLAIN (ANALYZE, BUFFERS) against representative staging data before adding indexes. Apply schema changes through a new migration.
- [ ] If caching is justified, document workspace, role, user, period and filter scope. Exercise reassignment, status changes, revoked membership and rapid filter changes. Verify fresh counts after successful writes and that late responses cannot replace the latest selection.
- [ ] Repeat the baseline under identical conditions. Proposed release target is at least 20% lower warm p95 on the selected bottleneck, with correct totals and no repeatable regression on the other measured routes. Record raw before/after values and cold-start results separately.

## 4. Audit database and integration boundaries

- [ ] Reconcile docs/architecture.md, docs/integrations-setup.md and docs/connectors.md with actual route handlers, scheduled jobs, Supabase functions, environment configuration names and provider clients. Record each integration's entry point, credential owner, consumer, tables/RPCs, timeout, retry policy, last successful staging check and outstanding issue.
- [ ] Trace one request for each configured integration, including public social collection, owned Facebook/Instagram, Google reporting, AI classification/advice, Meta MCP and the portal MCP connector. For the latter, use an authorized test workspace and compare the read-only overview with the matching portal scope. Mark missing credentials or disabled integrations explicitly.
- [ ] Verify UI components consume typed view data, server loaders enforce workspace scope, provider adapters own external calls, and database functions own shared aggregation rules. Flag duplicated rules only where callers share the same metric semantics. Keep provider sync outside chart navigation when charts consume persisted results.
- [ ] Check RPC grants, RLS and role-specific aggregate scope against member, manager and separate-workspace fixtures. Compare SQL totals with the visible task list using identical filters. For scheduled imports, simulate timeout, rate limit and duplicate delivery in staging. Verify bounded retries, idempotent writes and preservation of the last successful data.

## 5. Release evidence

- [ ] Run npm run typecheck, npm run lint, the relevant existing tests and npm run build. Add focused regression coverage for changed aggregation, access scope or invalidation behavior.
- [ ] Attach the four before/after chart comparisons, timing table, role-based count reconciliation and per-integration results. Record each unresolved issue with its impact and affected route.
- [ ] Ship compatible database changes before dependent application changes. Retain the prior loader contract during rollout so the application release can be reverted independently.
