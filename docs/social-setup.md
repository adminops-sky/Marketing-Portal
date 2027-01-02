# Owned company accounts

Keep each mapping in the company’s workspace. A workspace owner or administrator with Full portfolio access selects the account. Discovery alone grants no report access. Only portfolio readers can open saved observations, and only those of the clients they can open. Accounts without a client are for Owners, Admins and Managing directors. Demo accounts cannot run jobs.

## Configure the portal apps

For Facebook’s **URL blocked** error, follow the [Meta login and redirect guide](meta-integration.md).

A Super Admin with full Integrations and Company Portfolio access can open **Integrations → Social accounts**. Select **Set up** beside Facebook and expand **Meta API credentials** for the Meta app ID and secret. Select **Set up** beside TikTok and expand **TikTok API credentials** for the TikTok client key and secret. Register the displayed callback on the provider's app. Use the authorized HTTPS origin for TikTok. Confirm that the change applies to all workspaces before saving. Existing complete environment pairs take precedence and appear as server-managed.

The app credentials go to Supabase Vault through a server action. Replacing a secret requires the current revision. Changing a stored app identifier while it has grants is blocked. Saving an app does not authorize an account. Workspace owners and admins with the appropriate permissions still choose the company assets. Never paste app secrets into support messages, screenshots or source control.

## Connect a provider

1. Configure the server-side service key and canonical HTTPS `APP_URL`. Register the exact Facebook and TikTok callbacks on the apps approved for that origin. Keep client secrets on the server.
2. For Meta, use the form above or configure `META_APP_ID` and `META_APP_SECRET` on the server. Choose the matching Graph version. The default is v26.0. Follow [Meta setup](integrations-setup.md#owned-facebook-and-instagram-accounts) for scopes and the `/api/auth/meta/callback` redirect. Use **View Meta accounts** in Company Portfolio. Connect each Page, linked Instagram professional profile and ad account separately. Reconnect and select the same account again to renew its mapping. Pages connected before January 2027 keep an end date of 60 days: choose **Reconnect with Facebook** once after that release.
3. For TikTok, use the form above or configure `TIKTOK_CLIENT_KEY` and `TIKTOK_CLIENT_SECRET` on the server. Register `/api/auth/tiktok/callback` on the canonical HTTPS origin. Obtain Login Kit and Display API approval for the three requested scopes. TikTok refuses apps for private use and websites that open on a sign-in page, so start with a sandbox app and add your own profiles as target users, and check there that Display API answers. For a full review give the company website with its privacy policy and terms, not the portal address. `user.info.basic` and `video.list` are required on the user's grant. `user.info.stats` enables profile totals. The dashboard shows unavailable profile totals if the profile owner declines statistics. From Company Portfolio, sign in with the company profile and confirm the returned identity within ten minutes. The worker saves a rotated token under the current lease before reporting. If TikTok explicitly rejects an access token ahead of expiry, the worker refreshes once and checks the replacement. A missing required scope or rejected refresh returns the account to reconnect status. See [token management](https://developers.tiktok.com/docs/en/oauth-user-access-token-management), [error handling](https://developers.tiktok.com/docs/en/tiktok-api-v2-error-handling) and [video listing](https://developers.tiktok.com/docs/en/tiktok-api-v2-video-list).
4. Configure `META_SNAPSHOT_CRON_SECRET` with at least 32 random characters. Have a trusted scheduler call `POST /api/internal/meta/snapshots` with the secret as a bearer token every five minutes. The database can make this call by itself: see section 4.3 of [the deployment checklist](../deployment.md). This route also handles TikTok. Each call claims at most four due company jobs for two minutes. Successful accounts become due again after twelve hours. Temporary failures use increasing delay. **Refresh** requests the next run. **Pause** invalidates outstanding work. Each account runs in the name of the person who connected or last refreshed it. When that person leaves or no longer manages accounts, the refresh stops and the Owners and Admins are told. Any of them can choose **Refresh** to continue with the saved sign-in. Only a sign-in that the provider refuses needs a new one.

## Verify and interpret

When a Facebook Page or Instagram account is mapped or renewed, existing Graph observations for that exact workspace and provider identity fill missing observation dates. A newer account snapshot takes precedence. Imported observations contain only the totals actually recorded. Missing days and unsupported fields remain unavailable. TikTok public content includes publication dates and current lifetime counts. Past follower totals cannot be inferred from that content.

Each successful sync can also bring in earlier provider periods. Company Portfolio plots them separately from the portal’s own observation dates. The **Through** date limits which saved observations contribute to the chart.

| Series | Source and limits |
|---|---|
| Facebook daily views | The worker requests up to 90 days of `page_media_view`. If Meta rejects the optional unique viewer metric it retries views alone. |
| Instagram daily reach | The worker requests up to 30 days of `reach` as a time series. The single-day totals are a separate request. |
| TikTok publication history | The latest sample covers up to three pages of 20 public videos. Each unique video counts once on its Cairo publication date. Lifetime engagement stays attached to the video. |

For Meta, dates identify the UTC date of the reported period end. On overlapping periods the latest measured value wins, including zero. Missing days remain gaps. A partial account may still return valid profile totals without any daily insights.

If **Scheduled sync is off** appears for a Super Admin, the server lacks a usable worker secret. The absence of that warning alone cannot verify a scheduler. In an authorized test workspace, confirm that a queued refresh completes and that **Last sync** advances. Compare provider totals and period dates against the selected account, then repeat after the cooldown. A second successful refresh on the same Cairo date should update that day's observation without adding another date. Never use exported user tokens, raw grants or response bodies in evidence logs.

Select the account and a 7, 30 or 90 day window. Each Cairo date keeps the last successful observation. Changes compare the latest observation in each adjacent window. Gaps mean missing observations. Followers, posts and TikTok likes are account totals. Meta daily figures use the reported provider interval. The latest sample covers up to 60 posts or videos, sorted by the displayed metric and filtered by publication date. Account totals and top content have different coverage. Country breakdowns require eligible Instagram audiences.

Review [Facebook insights](https://developers.facebook.com/docs/graph-api/reference/insights/) and [Meta ad insights](https://developers.facebook.com/documentation/ads-commerce/marketing-api/insights) in the approved app. Ad values are separate rolling 30-day observations by source currency. Never add rolling snapshots as daily spend. TikTok Display API supplies public video counts and profile statistics. Business analytics, audience demographics and watch time need separate provider products and approval.

**Disconnect** removes the chosen company mapping, local company snapshots and stored grant. TikTok also receives a revoke request. If that fails, revoke the app from TikTok settings. **Disconnect all Meta accounts** clears company Meta mappings and the workspace Meta connection, leaving TikTok alone. The legacy Page history becomes inaccessible through the portal after disconnection.

Use two isolated workspaces with distinct approved accounts to confirm discovery, sync, field availability, provider parity, grant renewal and disconnection. Never supply provider secrets to automated fixtures. See [local test evidence](refactor/social-followup.md).

## What the owner needs to verify

| Provider | Access and test assets | Server configuration and permitted test |
|---|---|---|
| TikTok | Confirm which developer app has Login Kit and Display API approval. Authorize a company-owned profile with at least one public video in a test workspace. The callback derives the profile identifier from the authorization response. | In the TikTok developer portal register `APP_URL/api/auth/tiktok/callback` under the web Login Kit settings. Save the client key and secret in Integrations or the server secret store. Use the configured snapshot scheduler to check optional stats, video pagination, reconnect and revoke. |
| Meta | Identify one Facebook Page with business access, its linked Instagram professional profile, and the authorized ad account if paid reporting is wanted. Verify app review, assigned Page tasks and authorized scopes for each asset. | Register `APP_URL/api/auth/meta/callback` and save the app ID and secret in Integrations or server configuration. Set `META_SNAPSHOT_CRON_SECRET` on the server. Confirm the Graph version and compare each displayed metric with that account's Insights. |
| Google | Confirm the Ads OAuth client's Cloud project entitlement, supported manager and customer IDs, an authorized GA4 property, and a verified Search Console domain or URL prefix. Test each source independently. | Register `APP_URL/api/auth/google/callback` and set `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GOOGLE_CREDENTIAL_KEY` and `GOOGLE_SYNC_CRON_SECRET` using the [Google setup](integrations-setup.md#google-reports). Confirm totals and separate detail coverage per source. |

TikTok paid campaigns and lead forms require a separate TikTok for Business approval, an authorized advertiser and the applicable product scopes. Display API tests establish neither business access nor advertiser ownership. Configure or test those products only under an approved scope.
