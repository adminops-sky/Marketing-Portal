# Portal environment keys

This inventory covers all 42 names in the local `.env`, including the optional and development entries. Start with [the example file](../.env.example). Use the same names in the hosting environment. Keep actual credentials out of source control, screenshots and browser code. Only the two `NEXT_PUBLIC_` entries belong in the public client bundle.

For a basic local sign-in, set the portal origin and both public Supabase entries, then point them at a configured project. Add server credentials only for the features you run. Restart the local app after changing configuration. Rebuild a hosted deployment after changing public settings.

## Portal and database

| Name | Where to get it and what to enter |
|---|---|
| `APP_URL` | Choose the canonical origin accepted by [lib/config.ts](../lib/config.ts). Local development uses `http://localhost:3000`. The current hosted origin is `https://marketing-portal-brown.vercel.app`. Other domains require a coordinated origin and redirect allowlist change. |
| `NEXT_PUBLIC_SUPABASE_URL` | Copy Project URL from **Connect** in the [Supabase project dashboard](https://supabase.com/dashboard). Use the same project for both keys below. |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Copy the publishable key from **Settings → API Keys**. See [Supabase key types](https://supabase.com/docs/guides/getting-started/api-keys). |
| `SUPABASE_SERVICE_ROLE_KEY` | In the same project’s API Keys, find the legacy `service_role` credential used by this deployment. Keep it server-only. It powers privileged operations including delivery and integration setup. |

## Files and reports

| Name | Where to get it and what to enter |
|---|---|
| `CLOUDINARY_CLOUD_NAME` | Use the selected Cloudinary product environment's cloud name. [Find Cloudinary credentials](https://cloudinary.com/documentation/developer_onboarding_faq_find_credentials). |
| `CLOUDINARY_API_KEY` | Copy the API key from that environment’s API Keys settings. |
| `CLOUDINARY_API_SECRET` | Reveal the secret for that exact API key. Store it on the server. |
| `GOOGLE_OAUTH_CLIENT_ID` | Create a web application in [Google Cloud Clients](https://console.cloud.google.com/auth/clients). Register the portal origin followed by `/api/auth/google/callback` and copy the client ID. |
| `GOOGLE_OAUTH_CLIENT_SECRET` | Copy the secret issued for that same web client. See [Google web OAuth](https://developers.google.com/identity/protocols/oauth2/web-server). |
| `GOOGLE_CREDENTIAL_KEY` | Generate an independent, stable 32-byte **base64url** key using the instructions below. It protects stored Google credentials. |
| `GOOGLE_SYNC_CRON_SECRET` | Generate a separate random secret of at least 32 characters. Use the identical value for the worker and Vault entry `jupiter_google_sync_secret`. Set `jupiter_google_worker_origin` to the hosted origin. |
| `GOOGLE_ADS_API_VERSION` | Optional. Select a supported [Google Ads version](https://developers.google.com/google-ads/api/docs/release-notes) in the format `vNN`. This checkout defaults to `v26`. |
| `UPSTASH_REDIS_REST_URL` | Optional GA4 report cache. Copy the HTTPS REST endpoint from the selected Redis database in [Upstash](https://console.upstash.com/). |
| `UPSTASH_REDIS_REST_TOKEN` | Use the read/write token for that database from its [REST API panel](https://upstash.com/docs/redis/features/restapi). Leave both entries blank to disable the cache. |

## Social accounts and listening

Complete server-managed pairs take precedence over saved app settings. Alternatively, configure the app under **Integrations → Social accounts**. The workspace still needs to connect the desired accounts. See [social setup](social-setup.md).

| Name | Where to get it and what to enter |
|---|---|
| `META_APP_ID` | Open the Facebook Login app in [Meta for Developers](https://developers.facebook.com/apps/). Copy its App ID. Register the origin plus `/api/auth/meta/callback`. |
| `META_APP_SECRET` | Reveal the same app's secret under [App settings → Basic](https://developers.facebook.com/docs/development/create-an-app/app-dashboard/basic-settings/). |
| `META_GRAPH_VERSION` | Optional. Choose a [Graph API version](https://developers.facebook.com/docs/graph-api/changelog/versions/) supported by the app. The portal defaults to `v26.0`. |
| `META_SNAPSHOT_CRON_SECRET` | Generate a separate random secret of at least 32 characters. Configure the scheduler calling `/api/internal/meta/snapshots` with the same bearer secret for Meta and TikTok snapshots. |
| `TIKTOK_CLIENT_KEY` | In [TikTok for Developers](https://developers.tiktok.com/doc/getting-started-create-an-app/), open the app configured for Login Kit and Display API. Copy the client key. Register the HTTPS origin plus `/api/auth/tiktok/callback`. |
| `TIKTOK_CLIENT_SECRET` | Copy the secret paired with that TikTok client key from the same environment. |
| `GEMINI_MODEL` | Optional model ID from the [Gemini model list](https://ai.google.dev/gemini-api/docs/models). Save provider API keys in workspace Integrations. Set the override separately in the collection worker environment if it should use the same model. |

## Invitations, email and browser push

The bell and inbox work without external delivery credentials. For scheduled delivery see the [release runbook](portal-remediation/release-runbook.md). Supabase Auth SMTP is configured separately.

| Name | Where to get it and what to enter |
|---|---|
| `PORTAL_DELIVERY_CRON_SECRET` | Generate an independent random secret of at least 32 characters. Match Vault’s `jupiter_portal_delivery_secret` and set `jupiter_portal_delivery_origin` to the hosted origin. Used by `/api/internal/delivery`. |
| `PORTAL_INVITATION_DELIVERY_KEY` | Generate a stable, independent 32-byte **base64url** key for queued invitation links. |
| `PORTAL_WEB_PUSH_PRIVATE_KEY` | Generate the VAPID P-256 private key below. The app derives the public key. Preserve the private key across releases to keep subscriptions working. |
| `PORTAL_WEB_PUSH_CONTACT_EMAIL` | Use a monitored technical contact address, without a display name or mailto prefix. |
| `RESEND_API_KEY` | Create a sending key in [Resend API Keys](https://resend.com/docs/dashboard/api-keys/introduction) for the approved domain. |
| `PORTAL_NOTIFICATION_FROM_EMAIL` | Choose a plain sender address on a domain verified in [Resend Domains](https://resend.com/domains). |

## CRM

Use the workspace UUID after `/w/` as `wid`. Keep optional JSON arrays blank or set them to `[]` when unused. Each JSON setting is one value. Never reuse an inbound number for staff alerts.

| Name | Where to get it and what to enter |
|---|---|
| `CRM_IMPORT_CONNECTIONS` | Obtain the HTTPS URL and bearer token from the upstream CRM administrator. Supply an array of objects with `wid`, `source`, `account`, `url` and `token`. [Import schema](../modules/crm/import-api.ts). |
| `CRM_SOCIAL_CONNECTIONS` | Prefer **CRM → Social sources**. For server-managed bindings use the provider's numeric account ID, `wid` and `channel`. Facebook and Instagram forms require form IDs and a Page token. Google and TikTok require distinct matching form secrets. See [channel names](../modules/crm/social-types.ts) and [binding checks](../modules/crm/social-connections.ts). |
| `CRM_META_APP_SECRET` | Optional override from the Meta app that signs CRM webhook requests. Leave empty to use the configured portal Meta app. |
| `CRM_META_VERIFY_TOKEN` | Optional override. Generate a private random string and enter the same value in the Meta webhook verification setup. Otherwise use the verification token the portal derives from the app secret. |
| `CRM_STAFF_ALERT_ACCOUNTS` | Set an array per the [staff account schema](../modules/crm/staff-alerts-accounts.ts). Each entry uses `wid` and optional `email` and `push` booleans. For WhatsApp, obtain the dedicated sender ID, version, token and approved template from Meta. Add verified staff numbers, template language and actual verification flags. |
| `CRM_META_CREDENTIAL_KEY` | Generate a stable 32-byte **standard base64** key with padding. This key protects Page and dataset credentials. Keep the same key on each instance of the environment. |
| `CRM_META_CONVERSIONS_ENABLED` | An operator decision. Set to `true` only after configuring the dataset, conversion token and approved event flow. Leave off otherwise. |
| `CRM_AI_ENABLED` | Set to `true` only when the following three entries are configured and the workspace has approved provider use and spending. |
| `CRM_OPENAI_API_KEY` | Create a project key in the [OpenAI API dashboard](https://platform.openai.com/api-keys). [API setup](https://developers.openai.com/api/docs/quickstart/). |
| `CRM_OPENAI_MODEL` | Choose a model ID available to that project with structured output support from the [model catalog](https://developers.openai.com/api/docs/models). |
| `CRM_AI_MIN_RESERVE_CENTS` | Set a positive integer in US cents per request. Estimate a conservative upper bound from the model price and request limits. Coordinate it with the workspace budget in [CRM setup](crm/phase-07.md). |

## Local development and external tooling

| Name | Where to get it and what to enter |
|---|---|
| `INITIAL_PASSWORD_DEV_ONLY` | Choose a unique temporary test password for direct local account creation. Only supported in development with a loopback Supabase endpoint. Leave unset on hosted systems. |
| `DEMO_PASSWORD` | Choose an isolated local demo password of 8–128 characters, distinct from the fixture password. Used by the [demo preview](demo-accounts.md) for an existing local operator. |
| `JUPITER_MCP_WORKSPACE` | This checkout has no runtime reader for this name. If an external client requires it, check its contract and use the selected workspace UUID from the portal URL. Otherwise leave it unset. |
| `JUPITER_MCP_TOKEN` | This checkout has no runtime reader for this name. Leave unset unless a separate client requires it. Connect that client through the portal OAuth consent flow for the selected workspace. Keep any issued access token in the client’s secret store. |

## Generate private values locally

Run only the command for the required format in a private shell. Generate a fresh value for each independent setting. Save it directly in the appropriate secret store. Preserve existing credential keys when redeploying. Replacing them can make saved credentials or queued invitations unreadable.

**Random secrets and 32-byte base64url keys** produce 43 characters without padding.

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

**CRM Meta credential key** uses standard base64.

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
```

**Browser push** uses a P-256 key with a 32-byte private scalar, following the project's [fixture setup](../tests/run-browser.sh).

```sh
node -e "const key=require('node:crypto').createECDH('prime256v1'); key.generateKeys(); console.log(Buffer.from(key.getPrivateKey('hex').padStart(64,'0'),'hex').toString('base64url'))"
```
