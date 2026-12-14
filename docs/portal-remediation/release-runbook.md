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
