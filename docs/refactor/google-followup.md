# MP-F05 and MP-F07 · Google reporting

## Findings and changes

| Finding | Change | Verification |
| --- | --- | --- |
| Retired reporting could be configured, claimed and written. A stale bookmark with the old mapping produced a missing page in Chromium. | `20261215110001_google_reporting.sql` disables retired mappings, interrupts active leases and restricts existing snapshots. Remove provider scopes, tabs, controls and exports. Ignore obsolete mapping IDs for retired sources. | `tests/google-report-scope.sql` preserves an archived version, rejects its pending completion and hides the mapping. The bookmark Chromium case initially timed out waiting for the notice and now passes. |
| A single resource per client and source prevented independent history. | Key active mappings by workspace, client, source and resource. Use mapping IDs for sync, reports and export. | The SQL fixture keeps an earlier resource after adding and editing another. Four browser mappings export independently. |
| Ads discovery could lose a direct customer when its manager hierarchy returned no rows. | Verify each direct login first. Expand manager accounts and preserve login context. Limit direct discovery to eight logins per call and support explicit manager discovery. | `modules/google/providers.test.mjs` reproduced an empty result and now returns one direct account with no manager. The manager fixture also passes. |
| Provider failures were hard to distinguish from missing data. | Preserve a bounded diagnostic code and provider request ID. Pause permanent resource errors. Isolate grants by workspace and source. Retry transient failures with a bounded deadline. | `tests/google-providers.test.ts` includes Ads production denial alongside successful GA4 and Search Console reads, expired consent, wrong IDs, compatibility errors, timeout and rate limits. |
| Daily users and ratios can misstate a range. | Recompute ratios, weight position by impressions, request distinct GA4 totals for exact windows, omit unavailable monetary values and label limited rows. Keep each currency separate. | `modules/google/report-math.test.mjs` and `tests/google-report.test.mjs` check leap-day comparison, weighted position, missing data, no summed users, conversion denominators, recommendations and escaped CSV cells. |

## Local verification on 16 December 2026

- 24 Node cases passed with `node --conditions=react-server --test tests/google*.test.* modules/google/*test.mjs`. These include the provider and reporting cases above.
- The standalone scope fixture passed on native PostgreSQL 17.5 in an empty local database. The three role creations were omitted because those cluster roles already existed. The fixture sets up a minimal test schema, replays the Google migrations including a legacy job, exercises the role boundaries and rolls back.
- The report and export case in `tests/browser/feature-routes.mjs` passed on local Chromium. It checks four mappings across three providers, scoped CSV, client mismatch denial, narrow layout and a retired bookmark. A shared member-denial case checks direct export access and social restrictions. These two cases overlap the [social evidence](social-followup.md) by one.
- The active Google source list is Ads, GA4 and Search Console. Historical migrations and tests retain retired identifiers. No tracking script or shared Google authorization was revoked.

## Rollout and external checks

Pause sync scheduling during the migration and matching application rollout. Run the migration transactionally with a backup and monitor the five-second lock timeout. Check that retired mappings remain inactive and the other sources remain independently available. Follow [Google setup](../integrations-setup.md#google-reports) to verify registered callbacks, API enablement, consent, live provider fields, entitlement, reporting parity, attribution lag and scheduler credentials. The [Google Ads access migration](https://developers.google.com/google-ads/api/docs/api-policy/developer-token) moved access to the OAuth client’s Cloud project. No live resources, grants or production settings were inspected or changed.

## Provider follow-up on 17 December 2026

The local GA4 fixture rejected an optional landing-page breakdown. Previously this blocked setup and the other results. Setup now checks compatibility for the headline metrics once, down from four compatibility requests per property selection. Each optional group that fails with a documented report incompatibility is omitted and marks detail coverage as limited. The exact-period and daily totals and compatible groups remain available. Authentication, provider permissions, throttling, transport and malformed-result errors still fail with their existing diagnostics. See [GA4 compatibility](https://developers.google.com/analytics/devguides/reporting/data/v1/rest/v1beta/properties/checkCompatibility).
