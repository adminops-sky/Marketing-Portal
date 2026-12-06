# Jupiter portal implementation plan

**Outcome.** A marketing lead can explain a change in campaign results, a department head can choose a team action backed by KPIs, and a workspace admin can control which events reach the notification inbox.

**Delivery order.** Start Google access approval and notification benchmarking together. Ship the notification improvements independently. The advisor can ship against existing task data while the Google connectors are being built. Enable each feature per workspace and pilot with one client before expanding.

## 1. Google marketing reports

Interpret “Google Analysis” as Google Analytics 4 (GA4) and “Google Search” as Search Console for client-owned sites. Start with read-only reporting. Agree on an inventory of requested reports, dimensions, metrics, history and refresh frequency with the first client. Use that inventory to track coverage as additional Google products are requested.

| Source | First report and drill-down | Decision it supports |
| --- | --- | --- |
| Google Ads | Spend, impressions, clicks, conversions and cost per conversion by customer, campaign and ad group | Which campaigns account for the change in spend or acquisition cost? |
| GA4 | Users, sessions, engaged sessions and key events by channel, campaign and landing page | Which landing pages attract traffic that takes the intended action? |
| Search Console | Clicks, impressions, CTR and average position by query, page, device and country | Which pages lost search traffic, and which queries explain the change? |
| Tag Manager | Containers, published versions, tags, triggers and variables, with a comparison to the previous published version | What tracking configuration changed around the time a metric moved? Use GA4 event data separately to investigate collection. |

- [ ] **Connect a client.** Extend `modules/integrations/settings-view.tsx`. Use the existing Meta OAuth flow in `modules/meta/oauth.ts` as a reference. Add Google server-side adapters under `modules/google/`. Validate OAuth state, bind the callback to the initiating user and workspace, and recheck integration-management permission. Let admins select the Ads customer, GA4 property, verified Search Console site and GTM container independently. Verify Ads developer-token access and any manager-account requirement early. Test partial permissions, reconnect and disconnect.
- [ ] **Sync one source end to end.** Start with Ads. Add Supabase migrations for client-to-resource mappings, sync runs and daily report rows. Store credentials in restricted server-side storage. Enforce workspace and client visibility on report reads. Fetch bounded date windows in a scheduled worker, paginate, checkpoint after durable writes, and upsert by resource, date and full dimension key. Retry quota failures with backoff. Show the last successful sync even if the next run fails. Verify that replaying a window produces identical totals.
- [ ] **Add the other adapters.** Give each report its own grain and source timezone. Keep GTM configuration snapshots separate from daily metrics. Refresh recent days for late conversions, record currency, and label incomplete periods. Fetch GA4 distinct-user totals for the selected period and compute ratios from their components. Retain Search Console site totals separately because visible query rows can omit anonymized queries. Preserve Ads conversions and GA4 key events as separate measures.
- [ ] **Build the report view.** Default to one client, a date range and the previous comparable period. Show headline values, one selectable trend and a sortable detail table. Open a row to inspect its source breakdown. Show source, freshness and units next to the measure. Distinguish zero, missing permission, delayed data and disconnected accounts. Provide a narrow-screen table view and keyboard-accessible filters.
- [ ] **Pilot gate.** Reconcile each report against the provider UI for the same resource, date range, timezone, attribution and filters. Document explainable differences. Test mixed currencies, an expired grant, an interrupted backfill and a user opening another client's report. Disable individual syncs independently during rollout.

## 2. KPI-based advice for the managing director and department heads

Extend the existing Command Center advisor. It already generates up to three suggestions from scoped analytics and provides metric-based guidance when the AI provider is unavailable. Keep that path usable while improving the evidence behind each suggestion.

- [ ] **Define the measures.** Extend `modules/workspace/management-evidence.ts` with period, scope, numerator, denominator, baseline and evidence ID. Start with on-time delivery (tasks completed by their due date / completed tasks with due dates), overdue backlog (open tasks past due at the cutoff) and review turnaround (median elapsed time from submission to first review). Check timestamp coverage before enabling a measure. Use historical status events or snapshots for past backlog. Show sample size and withhold comparisons when history is insufficient.
- [ ] **Resolve leadership scope.** In `management-advice-action.ts`, resolve the viewer's authorized workspace, departments and reporting relationships before aggregating. Map the MD and department-head labels to existing permissions with the workspace owner. Give the MD department-level comparisons across authorized teams and each head a drill-down into their own team's work. Preserve current authorized advisor use during rollout. Test overlapping roles, reassignment and revoked access.
- [ ] **Generate actionable advice.** Extend `management-advice.ts` and `management-advisor.tsx` to show the observed change, supporting counts, a suggested management action and a follow-up measure/date. Pass scoped aggregates to the provider and resolve names and evidence links inside Jupiter. Preserve validation, request budgeting and fallback. Example using illustrative data: “Six of eight overdue items are awaiting review. At the next stand-up, confirm a reviewer for those six items. Recheck the waiting count on Friday.”
- [ ] **Pilot gate.** Use fixtures with a known backlog, missing dates, a small team and an unavailable provider. Verify every displayed number against its drill-down and each recommendation against its evidence. A head must see only authorized team data in the interface, server response and model input. Ask the pilot MD and head whether each can identify the action and how to check its result.

## 3. Faster notifications and editable topics

The inbox already has cursor pagination, a badge-only request, hidden-tab suppression and a 60-second refresh. Topic areas and their destinations are defined in `modules/notifications/contracts.ts`. Treat a custom topic as a named subscription to supported event types and actions. This gives admins a working way to add topics such as “Campaign changes” without creating a new event producer.

- [ ] **Measure first.** Benchmark badge reads, first page, older pages and mark-read through `app/api/notifications/route.ts`. Use the existing inbox migration ending in `portal_notification_inbox.sql` as the SQL baseline. Record p50/p95 latency, requests per active user, query plans and rows scanned on representative small and large workspaces.
- [ ] **Optimize the measured bottleneck.** Add targeted indexes through a new migration where query plans justify them. In `notification-center.tsx`, coalesce concurrent refreshes and back off after failures. Evaluate cross-tab refresh sharing if duplicate polling dominates. Preserve cursor order, existing badge semantics, read-through behavior and audience checks. Proposed pilot target: 30% lower p95 on the slowest inbox read under identical load, with no regression in delivery freshness.
- [ ] **Add topic management.** Introduce workspace topic definitions with stable IDs, labels, enabled state and event/action mappings. Seed existing defaults and keep their current routing. Add create, edit, preview and delete controls in workspace settings. Require settings permission on writes and validate supported mappings server-side. Preview matching events within the admin's own visibility. Keep platform-wide account notices outside workspace controls.
- [ ] **Define delivery on edits.** Apply changes to future events. Archive deleted definitions, preserve historical labels and read state, and deduplicate events matching several topics for one recipient. Recheck event visibility on every inbox read. A new event type requires a producer, audience rule and safe link destination before admins can select it.
- [ ] **Pilot gate.** Create a topic, trigger a matching event, verify one delivery, rename it, then delete it and trigger another event. Verify historical entries remain readable and the deleted topic produces no further deliveries. Repeat with overlapping topics, two tabs marking events read, pagination during new arrivals and users from different workspaces. Compare latency and request volume with the baseline before enabling broadly.

## Implementation handoff

Before writing Next.js code, read the relevant guides in the installed `node_modules/next/dist/docs/`. Use additive database migrations, stage permission and data checks with client-scoped fixtures, and retain the existing portal paths while piloting. Confirm three product inputs at kickoff: the first client's Google resources and reporting priorities, leadership scope and KPI definitions, and which notification topics admins should manage by default.

**Provider references**

- [Google Ads reporting](https://developers.google.com/google-ads/api/docs/reporting/overview)
- [GA4 Data API](https://developers.google.com/analytics/devguides/reporting/data/v1)
- [Search Console Search Analytics](https://developers.google.com/webmaster-tools/v1/api_reference_index)
- [Google Tag Manager API](https://developers.google.com/tag-platform/tag-manager/api/v2)
