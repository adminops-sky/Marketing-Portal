# Manual release runbook

This branch of work is integrated into local `main`. The deployed application and hosted Auth settings were outside the write scope. Release remains gated on the incomplete checks in the implementation report.

## Database and recovery

1. Confirm the already-linked project matches the portal's Supabase URL and audit its migration ledger. The verified remote ledger ends at `20261213093341`. Retain the ten previously applied migrations and the two historical filename corrections exactly as recorded.
2. Confirm a usable backup or point-in-time recovery and rehearse a restore in a disposable approved environment. Compare schema bodies, grants and policies against the baseline, then rehearse upgrade with representative tenant and active-invitation data.
3. In version order, coordinate the eight local migrations below with the manual application release. Run smoke tests against the old app before calling any step backward-compatible. Lock timeouts should stop the migration and trigger investigation. Existing app dependencies and unverified recovery prevented automatic application.

| Version | Effect and rollout consideration |
|---|---|
| 20261213202823 | Privileged role department and reporting constraints. Old editors may submit values now rejected. The hosted aggregate preflight found no scoped department rows. |
| 20261213203243 | Team directory, RLS and contact narrowing. Verify former directory consumers, profile display and task assignment. |
| 20261213204029 | Private delivery attempt tracking, authorized reservation/rotation and manual links. Coordinate with the new resend UI before retiring the old service-only path. |
| 20261213204435 | Current suspension checks, workspace-confirmed approval and safer legacy approval. Old UI needs the manual cutover for multiple-workspace assignments. |
| 20261213204819 | Recipients captured on future events and legacy history restricted by join time. Verify event write cost, recipient boundaries and retention. |
| 20261213205236 | New duration reports/export and tighter weekly target scope. New RPCs are additive, while weekly reporting behavior changes. |
| 20261213205948 | New security-invoker search RPC. Review staged RLS and plans with representative volume before allowing all authenticated users to call it. |
| 20261214102225 | Stops scheduled retries for permission-paused Google sources. Confirm old operator expectations and the manual recheck path. |

Use forward repair for isolated policy, RPC or grant mistakes. Do not roll back by clearing assignments, invitations, notification rows or reporting history. If access crosses workspace or account boundaries, stop the affected workflow, preserve audit evidence, then recover the previously reviewed definitions with the database owner.

## Application and provider checks

- Use Node 24.x for deployment parity. Local verification used the installed Node 26.13.1. Set the canonical production app URL, publishable Supabase configuration and server-only secrets through the operator's existing environment configuration.
- In Supabase Auth, confirm the site URL and exact callback paths documented in [deployment.md](../deployment.md). Install the checked-in confirmation and invitation templates, verify the SMTP sender and SPF/DKIM/DMARC, and test one authorized staging inbox. Preserve normal password recovery. The portal has no verified Realtime, Web Push or notification email worker release path.
- In the Cloud Console project that issued the Google OAuth client, enable Google Ads and request Explorer or higher on the Ads API overview. Verify the exact OAuth callback and connected customer or manager relationship. After approval, use a read-only authorized customer query and the portal's manual sync. If the project is already approved but still receives authorization errors, compare Google's documented post-sunset known issue. [Google Ads access and migration](https://developers.google.com/google-ads/api/docs/api-policy/developer-token) · [Google Ads errors](https://developers.google.com/google-ads/api/docs/common-errors)
- After the operator deploys, smoke-test login and invitation/password continuation, selected-workspace approval, revoked users and invitations, notification isolation, staff avatars, exact duration export parity, authorized search result links, and saved reports through a provider outage. Include representative roles in two workspaces, mobile widths and both themes.

## V5 delivery prerequisites

| Local migration | Purpose |
|---|---|
| `20261214110406_automatic_staff_invitation_delivery.sql` | Versioned setup email lease, retry and administrative delivery status. |
| `20261214110648_personal_notification_realtime.sql` | Personal Realtime publication, active session RLS and recipient trigger. |
| `20261214110803_notification_external_channels.sql` | Preferences, session-bound devices, optional channel jobs and Cron dispatch. |

- The three migrations also require the prior remediation schema. Confirm remote drift, recovery, native locking behavior and deployed-app compatibility in a hosted-equivalent rehearsal before applying them. The hosted ledger remains at 127 versions through `20261213093341`.
- For the approved rollout, configure `PORTAL_DELIVERY_CRON_SECRET` in the app and the matching `jupiter_portal_delivery_secret` in Supabase Vault. Set Vault key `jupiter_portal_delivery_origin` to the canonical production app origin after coordinating the worker rollout. The scheduler requires `pg_cron` and `pg_net`.
- Automatic invitation retries require a stable `PORTAL_INVITATION_DELIVERY_KEY` and the existing Supabase Auth SMTP setup. Generate a random 32-byte base64url key. Preserve it while deliveries are pending. Retrying a timed-out Auth request can send another message for the same portal link.
- Browser Push requires `PORTAL_WEB_PUSH_PRIVATE_KEY` and `PORTAL_WEB_PUSH_CONTACT_EMAIL`. Generate a P-256 key, pad the private scalar to 32 bytes, and encode it as base64url. Preserve the key across releases. Changing it requires browser re-enrollment.
- Optional notification email uses `RESEND_API_KEY` and `PORTAL_NOTIFICATION_FROM_EMAIL` when Resend is the approved sender. Verify the sender domain and SPF, DKIM and DMARC with the provider. Keep this configuration separate from necessary Auth messages.
- Use synthetic staging accounts for permission, device switch and retry tests. Verify scheduled worker invocation, receiving-browser notification, unsubscribing, email acceptance and real delivery before enabling channels for production users. Coordinate application deployment separately.

Implementation references: [Supabase Realtime Postgres Changes](https://supabase.com/docs/guides/realtime/postgres-changes), [Supabase Auth SMTP](https://supabase.com/docs/guides/auth/auth-smtp), [VAPID RFC 8292](https://www.rfc-editor.org/rfc/rfc8292.html), [PushManager subscription](https://developer.mozilla.org/en-US/docs/Web/API/PushManager/subscribe), and [Resend idempotency keys](https://resend.com/docs/dashboard/emails/idempotency-keys).

## T17–T20 local migrations

| Local migration | Purpose |
|---|---|
| `20261214113137_platform_log_query_and_audit.sql` | Authorized dated log pages and immutable audit events for changes to log visibility. |
| `20261214113407_scoped_task_board_duration.sql` | Caller-RLS task totals and pre-pagination duration filtering. |

Read-only hosted verification on December 14 found 127 versions through `20261213093341`. The existing membership-removal and dashboard RPCs are present. The live database lacks `private.time_duration_window(text)`, introduced in the earlier local `20261213205236_scoped_time_duration.sql`. Keep these migrations in ledger order. Verify the complete upgrade and recovery procedure in a hosted-equivalent environment before applying the pending chain.

The two additional dashboard migrations, `20261214115232_personal_dashboard_listening_range.sql` and `20261214154913_task_analytics_duration_filter.sql`, provide personal Listening date buckets and Task analytics duration filters. The personal Listening report preserves the default seven-day view on the previous schema. Unfiltered Task analytics still uses its existing RPC. The tracked-time filter depends on the earlier duration-validation migration.

Read-only inspection also confirmed that the deployed invitation issuer requires email for Super Admin invitations and has no delivery reservation or outbox RPC. The app retains explicit email delivery on this schema after verifying a freshly issued link is active. Code-only invitations and automatic retries continue to depend on the newer invitation schema.
