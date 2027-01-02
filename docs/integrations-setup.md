# Set up the workspace integrations

Use `.env` for local configuration. Set the same server variables on the appropriate runtime for a hosted deployment. Owners and admins with Full access save workspace provider keys under **Workspace settings → Integrations**. The portal stores those credentials in Supabase Vault. See the [deployment guide](deployment.md) for database and hosting setup.

| Variable | Where it is used |
| --- | --- |
| `APP_URL` | Canonical origin for the web app, including OAuth callbacks. |
| `NEXT_PUBLIC_SUPABASE_URL` | The Supabase project used by the web app. |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | The web app's Supabase client. |
| `SUPABASE_SERVICE_ROLE_KEY` | Server access for operations such as immediate collection. Supabase supplies it to the hosted scheduler. Keep this server-side. |
| `META_APP_ID`, `META_APP_SECRET` | The web server's Meta app credentials for Facebook OAuth. The issuing app secret also supports Page tokens for apps that require proof. |
| `META_GRAPH_VERSION` | Optional Graph API version. Defaults to `v26.0`. |
| `META_SNAPSHOT_CRON_SECRET` | Optional authorization secret for the Meta snapshot scheduler. See [scheduled snapshots](deployment.md#facebook-and-instagram). |
| `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET` | Server credentials for [owned TikTok accounts](social-setup.md). |
| `GEMINI_MODEL` | Optional Gemini model override. Save each workspace’s Gemini key in Integrations. |

## Collect from the portal

1. Generate a CreatorCrawl or ScrapeCreators key and save it in **Integrations**. Set a positive daily budget and check the monthly limits of the workspace and of the client. The portal reads the key from Supabase Vault on the server. [CreatorCrawl API reference](https://api.creatorcrawl.com/docs)
2. In **Market Intelligence → Sources**, add a public page, a group or a TikTok search word. The source needs a client, and the client needs a project. Select **Approved** and press **Save** to start one collection when the provider and the limits allow it. Choose **Collect now** for another page or **Collect next page** when a continuation is available. Use **Collect comments** on an eligible post in Signals.
3. Check **Collection history** for the result and supplier charge. Sources shows the retry time when the provider requests a cooldown. See **Today’s collection budget** for the limit of each provider. Every credit counts for the day and the month, also when a run brings nothing new, and also for searches under **Find businesses**, which are not in this history. A deep search there uses one credit for each page, up to the limit that the person chooses. Asking AI for market words there uses the AI key and no credit. A request without a known price counts as 1.

4. Choose **Set schedule** on an approved source. Use an interval of five minutes or more, a daily Cairo time, or a one-time Cairo date and time. Each successful scheduled feed can also queue one page of comments from a relevant post when the budget allows. Signals prioritizes safety flags, business topics, workspace keywords, and reported engagement. Switch to **Newest collected** to browse by time. The schedule stays when the person who saved it leaves or loses the right to collect. An Owner who may collect takes it over, or else an Admin. **Waiting since** means that a run is more than an hour late: check the key, the credits and the scheduler.

Manual collection runs from the web app. Automatic collection runs on the hosted Supabase project. A workspace collects one page at a time. A manual collection that has to wait is started by the hosted project in one of the next minutes after the other one ends. After an hour of waiting it is closed as failed and costs no credit. See the [deployment guide](deployment.md#automatic-collection).

## Owned Facebook and Instagram accounts

For Facebook’s **URL blocked** error, follow the [Meta login and redirect guide](meta-integration.md).

For Facebook Page metrics and comments, open **Integrations → Facebook → Set up → Connect a company Page with an access token**.

1. Open Graph API Explorer and select a Meta app you can manage. Sign in as a person authorized for the Page. Generate a Facebook User token with `pages_show_list`, `pages_read_engagement`, and `pages_read_user_content`. Meta may require app review or Advanced Access for permissions used by people outside the app's development roles. [Get started with the Graph API](https://developers.facebook.com/docs/graph-api/get-started/) · [Page permissions](https://developers.facebook.com/docs/graph-api/reference/page/)
2. Extend the User token first in the [Access Token Debugger](https://developers.facebook.com/tools/debug/accesstoken/) and use the extended token in Explorer. Otherwise the Page token from the next step ends within hours. A system user token in Meta Business settings works too. Then run `GET /me/accounts?fields=id,name,access_token,tasks` in Explorer. Find your Page and copy the `id` and `access_token` from the same row. Put the numeric ID in **Facebook Page ID** and the row's token in **Facebook Page access token**. These identify the managed Page. [Meta Page token workflow](https://developers.facebook.com/docs/insights/get-started) · [Managed accounts endpoint](https://developers.facebook.com/docs/graph-api/reference/user/accounts/)
3. Connect the Page. This way is only for a workspace that is not signed in with Facebook, because the token would take the place of the sign-in that Instagram and the ad accounts need. The portal verifies the identity and access to published posts, then opens Company Portfolio. If Meta rejects the token, use the Access Token Debugger to check its token type, issuing app, expiry and permissions. If the issuing app requires an app secret proof, configure its secret on the web server. [Access Token Debugger](https://developers.facebook.com/tools/debug/accesstoken/) · [Meta secure requests](https://developers.facebook.com/docs/graph-api/guides/secure-requests/)

For the linked Instagram account, connect a professional Instagram account to the managed Facebook Page in Meta. Configure `APP_URL`, `META_APP_ID` and `META_APP_SECRET`, add the exact `APP_URL/api/auth/meta/callback` URL to the Meta app's Valid OAuth Redirect URIs, and enable **Connect with Facebook** in Integrations. Grant `read_insights`, `pages_show_list`, `pages_read_engagement`, `pages_read_user_content`, `instagram_basic`, `instagram_manage_insights`, and `instagram_manage_comments`. Then choose each managed Page and professional profile separately in Company Portfolio. The OAuth flow obtains both the Page credential and the User authorization used for Instagram. [Instagram on Facebook Login](https://developers.facebook.com/docs/instagram-platform/reference/instagram-media/v21.0/) · [Instagram permissions](https://developers.facebook.com/docs/graph-api/webhooks/getting-started/webhooks-for-instagram)

In **Company Portfolio → View Meta accounts**, owners and administrators can review the Facebook Pages and linked Instagram professional accounts returned by the workspace’s Facebook login. Select **Connect Page** or **Connect Instagram** beside the authorized identity. Each company account has separate snapshots. The original single Page connection keeps its own daily history and recent comments. For a missing business-owned Page, use **Include business Pages** to request `business_management` when the app is approved for that permission, then select the tracked Page again. A standalone Page token covers the selected Facebook Page. [Managed accounts endpoint](https://developers.facebook.com/docs/graph-api/reference/user/accounts/) · [Meta’s business-linked Page requirements](https://developers.facebook.com/docs/graph-api/changelog/non-versioned-changes/nvc-2023)

Choose **Authorize ad accounts** to request read access. Select **Connect ad account** to schedule paid snapshots for the last 30 days in the ad account’s currency and reporting time zone. **Campaigns → Import from Meta** also accepts an ad account ID and a token with `ads_read`. [Meta Ads Insights](https://developers.facebook.com/docs/graph-api/reference/adaccount/insights/) · [Meta Campaigns API](https://developers.facebook.com/docs/marketing-api/reference/ad-account/campaigns/)

Follow [owned account setup](social-setup.md) for TikTok, scheduler configuration, account selection and disconnection.

## Google reports

In the client’s workspace, an owner or admin with Full access to Integrations opens **Workspace settings → Integrations → Google reporting** and selects **Set up** beside a source. Choose the client under **Client for resource mappings**, select **Show client mappings** and save its resource. Repeat this for each source.

| Source | Resource field |
| --- | --- |
| Google Ads | **Ads customer ID** accepts the 10-digit ID with or without dashes. Enter the **Ads manager ID** only when the connection uses a manager account. |
| Google Analytics 4 | **GA4 property ID** takes the numeric property ID. |
| Google Search Console | **Search Console property** takes the exact URL-prefix property or a domain property such as `sc-domain:example.com`. |

Each resource has separate settings and history. Save priorities, backfill length and refresh interval before authorization if needed. Enable reports and authorize each provider separately. Confirm the account’s access through **Find accessible resources**. Saving a different resource ID adds another resource. The present one stays with its saved reports until it is removed with **Remove from this client**. Check **Market Intelligence → Google reports** with the correct client, resource and observation window.

For OAuth, enable the APIs in use on the Google Cloud project. GA4 requires Analytics Admin and Analytics Data. Search Console requires the Search Console API. Ads requires the Google Ads API and production access to the Cloud project for production customers. Developer tokens were retired in September 2026. Verify Explorer access or higher in the Ads API overview. Leave other providers running if Ads needs approval. See [Google Ads production access](https://developers.google.com/google-ads/api/docs/api-policy/developer-token).

Create a web OAuth client and register the exact `APP_URL/api/auth/google/callback` redirect URI shown in settings. Set `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET` and `GOOGLE_CREDENTIAL_KEY` on the server. Generate the credential key from 32 cryptographically random bytes encoded as unpadded base64url and keep it stable across deployments. Before anybody connects, open **Google Auth Platform → Audience** in Google Cloud and publish the app, so that its status is **In production**. While the status is **Testing**, Google ends every connection after 7 days and the reports stop. Reconnect each source that was connected during Testing once. Until Google has checked the app, its sign-in page may warn that the app is not verified. See [when Google ends a connection](https://developers.google.com/identity/protocols/oauth2#expiration). Restrict consent to the requested source scope. Use `adwords` for Ads, `analytics.readonly` for GA4 and `webmasters.readonly` for Search Console. See [Google OAuth web-server setup](https://developers.google.com/identity/protocols/oauth2/web-server).

For the scheduled worker, set `GOOGLE_SYNC_CRON_SECRET` to a server secret of at least 32 characters. With Supabase Cron and pg_net, save the app’s HTTPS origin as `jupiter_google_worker_origin` and the identical secret as `jupiter_google_sync_secret` in Vault. Alternatively call `POST /api/internal/google/sync` with the worker secret as a bearer token.

Use **Sync now** to collect the first due day. The scheduler backfills remaining history. Check last successful sync and coverage for each resource. **Remove from this client** takes away a resource that was saved for the wrong client, together with its saved days. Transient failures retry automatically. For a permission failure, reconnect the source if **Sync now** is not shown. Otherwise select **Sync now** to read the reason. Then check the grant, API, account access and manager ID before retrying. Review delayed conversions in Ads. Search Console uses final web data in Pacific time and can omit private queries. GA4 distinct users need an exact-range response. Export requires Full client account access.

Before rollout, reconcile each provider with its source UI using matching time zones, currency, attribution and filters. Exercise expired consent, grant renewal, partial backfill, a second resource and denied client access. Keep the [Google verification record](refactor/google-followup.md) with the deployment evidence.
