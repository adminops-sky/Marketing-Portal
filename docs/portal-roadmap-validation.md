# Portal roadmap validation

## Notification inbox

The local benchmark called the Next.js notification endpoint over loopback with synthetic events and a PostgreSQL-compatible PGlite database. The same fixture contained a workspace with 120 events, a workspace with roughly 42,000 events, and 130,000 unrelated events. The large workspace already had most events marked read. Each path reports 20 timed requests after five warmups. Read-through writes were rolled back between samples to keep the workload consistent.

| Workspace and request | Baseline p50 / p95 | Updated p50 / p95 |
| --- | ---: | ---: |
| Small badge | 49.5 / 84.6 ms | 26.9 / 27.5 ms |
| Small first page | 87.1 / 101.9 ms | 45.7 / 46.2 ms |
| Small older page | 85.5 / 89.4 ms | 29.4 / 32.4 ms |
| Small read-through | 45.8 / 47.0 ms | 11.6 / 13.5 ms |
| Large badge | 326.8 / 462.5 ms | 43.3 / 49.9 ms |
| Large first page | 590.9 / 626.5 ms | 67.2 / 68.0 ms |
| Large older page | 470.1 / 494.9 ms | 73.4 / 134.4 ms |
| Large read-through | 175.0 / 177.5 ms | 37.0 / 84.1 ms |

In the large first-page candidate query, the baseline returned 35,883 qualifying event rows to the outer sort. The new plan used the existing workspace and event-ID index and examined 26 workspace events before finding 21. The large badge still walks a heavily read workspace to find fewer than 100 unread entries. The revised query skips the visibility function for entries already marked read. The measured improvement used the existing indexes.

One continuously visible tab polls up to about 60 times per hour while idle. Opening the inbox, returning to a tab, paging, and marking notifications can add requests. Duplicate in-flight refreshes within each tab share one request. Hidden tabs skip idle polling, and repeated failures slow the retry cadence. Each visible tab maintains its own schedule. Measure active-tab request volume and delivery freshness during the hosted pilot.

## Google reports

The local browser test saved all four source mappings for a synthetic client. The SQL fixture checks client boundaries, credential RPC permissions, checkpoint leases, repeated date windows, and preservation of the last successful totals on a failed run. Provider fixtures cover consent state, grant expiry, Ads paging, GA4 period users, separate Search Console totals, and Tag Manager snapshots.

Live reconciliation requires an authorized pilot workspace and Google properties. Compare Ads, GA4 and Search Console with the same filters and time zone in the provider UI. Confirm that report ordering and coverage are clear for mixed currencies, conversion delays and partial history. Compare Tag Manager after Jupiter has observed two distinct published versions.

## Leadership advisor

The workspace owner or admin enables KPI evidence from the Command Center advisor. Scope fixtures check owner department breakdowns, department-head reporting relationships and revoked access. In a newly enabled workspace, backlogs need a recorded historical cutoff, and on-time delivery and first-review comparisons need complete periods plus measured samples. KPI evidence can be enabled before those comparisons are available. For the live pilot, verify that a workspace owner and department head can choose an action and identify the follow-up measure in their own scope.

## Re-run local checks

Run `npm run lint`, `npm run typecheck`, and `npm run build`. Provider and refresh fixtures use the Node test runner.

```sh
node --conditions=react-server --test tests/*.test.ts modules/google/*.test.* modules/notifications/*.test.ts
```

Use an empty scratch PostgreSQL database to run each SQL fixture with `psql -f`. Each fixture creates and rolls back its own small schema.
