# MP-F06 · Owned social insights

## Changes and evidence

The previous portfolio represented one Page and linked profile. The account directory could list assets beyond the selected Page. The new directory lists identities only for authorized administrators during explicit discovery. `modules/meta/actions.ts` verifies selection against current discovery on the server. A pending TikTok profile belongs to the authorizing user and workspace. The confirmation expires in ten minutes. `20261215120001_company_social_accounts.sql` stores secret references and separates grants, accounts and snapshots from listening data. An external identity can have only one real workspace mapping.

`modules/meta/server.ts` dispatches at most four company claims from the existing scheduler. Jobs have two-minute leases and settle through `finish_social_job`. Missing permissions pause work and cancellation invalidates the lease. The UI reads stored history through user-scoped RPCs. Approved administrators can pause, refresh, renew or disconnect a specific account. No social export or MCP operation is registered.

The initial Facebook fixture returned 120 views and omitted its 50 video views. A separate optional video request now returns both. Unsupported fields remain unavailable. Paid account delivery and organic posts stay separate. The [setup guide](../social-setup.md) explains sampling, windows and account removal.

## Local verification on 16 December 2026

- Nine Node tests in `tests/social-providers.test.mjs` passed with mocked provider responses. They cover OAuth shape, scope loss, mismatched accounts, refresh rotation, revoked grants, pagination, throttling, timeout, unsupported fields, paid reporting and Cairo day boundaries.
- `tests/social-scope.sql` passed in a migrated native PostgreSQL 17.5 scratch database. This is one rollback fixture with assertion blocks. Two owners, two workspaces and four claims exercise duplicate identity denial, wrong-workspace reads and controls, token rotation, failed and duplicated settlement, cancellation, disconnect and sponsor revocation during a lease. Vault and Auth use test shims.
- The company portfolio Chromium case in `tests/browser/feature-routes.mjs` passed for all four networks, each at 320, 768 and 1440 pixels. A separate shared denial case verifies an unauthorized member receives no portfolio data and cannot start TikTok OAuth. These are two cases. Widths are repeated layout checks.
- Reproduce with `node --conditions=react-server --test tests/social-providers.test.mjs`, the SQL fixture in a disposable migrated database and the project browser suite in a clean environment.

## External checks

Use [owned account setup](../social-setup.md) to verify app review, field availability, grant expiry, provider revocation, live parity and scheduler operation with isolated authorized tenants. Local responses cannot establish approval, historical reach or native TikTok business analytics. No provider data was fetched during the fixture runs.

## Provider follow-up on 17 December 2026

The expanded local fixture reproduced a revoke handler that required JSON even when TikTok returned a successful empty body. The adapter now accepts the provider's empty success and preserves an actionable failure when the provider rejects the revoke. An absent optional `user.info.stats` grant leaves profile totals unavailable while the authorized public video list still loads. A missing required scope pauses sync. A structured invalid access-token response gets one refresh attempt. The replacement credential must persist under the current lease before another report request.

Instagram can reject a list of daily metrics when a field is unsupported. The portal tries the compatible core group once after an unsupported-parameter response. Rate limits and expired grants still stop the job. The 46 combined provider and reporting tests covered these changes using fixtures. See [TikTok revoke](https://developers.tiktok.com/docs/en/oauth-revoke-a-user-access-token), [TikTok scopes](https://developers.tiktok.com/docs/en/scopes-overview) and [Instagram insights](https://developers.facebook.com/docs/graph-api/reference/shadow-ig-user/insights).
