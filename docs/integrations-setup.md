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
| `GEMINI_MODEL` | Optional Gemini model override. Save each workspace’s Gemini key in Integrations. |

## Collect from the portal

1. Generate a CreatorCrawl or ScrapeCreators key and save it in **Integrations**. Set a positive daily budget and check the monthly workspace and client quotas. The portal reads the key from Supabase Vault on the server. [CreatorCrawl API reference](https://api.creatorcrawl.com/docs)
2. In **Market Intelligence → Sources**, register a supported public source. Select **Approved** and press **Save** to start one collection when the provider and quota allow it. Choose **Collect now** for another page or **Collect next page** when a continuation is available. Use **Collect comments** on an eligible post in Signals.
3. Check **Collection history** for the result and supplier charge. Sources shows the retry time when the provider requests a cooldown. See **Today’s collection budget** for workspace and provider limits. Runs with no new signals use zero portal quota. The supplier may still bill the request, and the reported charge remains visible in Collection history.

4. Choose **Set schedule** on an approved source. Use an interval of five minutes or more, a daily Cairo time, or a one-time Cairo date and time. Each successful scheduled feed can also queue one page of comments from a relevant post when the budget allows. Signals prioritizes safety flags, business topics, workspace keywords, and reported engagement. Switch to **Newest collected** to browse by time.

Manual collection runs from the web app. Automatic collection runs on the hosted Supabase project. See the [deployment guide](deployment.md#automatic-collection).

## Owned Facebook and Instagram accounts

For Facebook Page metrics and comments, open **Integrations → Meta Graph API → Connect a company Page with an access token**.

1. Open Graph API Explorer and select a Meta app you can manage. Sign in as a person authorized for the Page. Generate a Facebook User token with `pages_show_list`, `pages_read_engagement`, and `pages_read_user_content`. Meta may require app review or Advanced Access for permissions used by people outside the app's development roles. [Get started with the Graph API](https://developers.facebook.com/docs/graph-api/get-started/) · [Page permissions](https://developers.facebook.com/docs/graph-api/reference/page/)
2. Run `GET /me/accounts?fields=id,name,access_token,tasks` in Explorer. Find your Page and copy the `id` and `access_token` from the same row. Put the numeric ID in **Facebook Page ID** and the row's token in **Facebook Page access token**. These identify the managed Page. [Meta Page token workflow](https://developers.facebook.com/docs/insights/get-started) · [Managed accounts endpoint](https://developers.facebook.com/docs/graph-api/reference/user/accounts/)
3. Connect the Page. The portal verifies the identity and access to published posts, then opens Brand Portfolio. If Meta rejects the token, use the Access Token Debugger to check its token type, issuing app, expiry and permissions. If the issuing app requires an app secret proof, configure its secret on the web server. [Access Token Debugger](https://developers.facebook.com/tools/debug/accesstoken/) · [Meta secure requests](https://developers.facebook.com/docs/graph-api/guides/secure-requests/)

For the linked Instagram account, connect a professional Instagram account to the managed Facebook Page in Meta. Configure `APP_URL`, `META_APP_ID` and `META_APP_SECRET`, add the exact `APP_URL/api/auth/meta/callback` URL to the Meta app's Valid OAuth Redirect URIs, and enable **Connect with Facebook** in Integrations. Grant `pages_show_list`, `pages_read_engagement`, `pages_read_user_content`, `instagram_basic`, `instagram_manage_insights`, and `instagram_manage_comments`. Then choose the managed Page in Brand Portfolio. The OAuth flow obtains both the Page credential and the User authorization used for Instagram. [Instagram on Facebook Login](https://developers.facebook.com/docs/instagram-platform/reference/instagram-media/v21.0/) · [Instagram permissions](https://developers.facebook.com/docs/graph-api/webhooks/getting-started/webhooks-for-instagram)

In **Brand Portfolio → View Meta accounts**, owners and administrators can review the Facebook Pages and linked Instagram professional accounts returned by the workspace’s Facebook login. The directory shows follower and post counts when Meta provides them. One selected Page supplies the workspace’s daily history and recent comments. For a missing business-owned Page, use **Include business Pages** to request `business_management` when the app is approved for that permission, then select the tracked Page again. A standalone Page token covers the selected Facebook Page. [Managed accounts endpoint](https://developers.facebook.com/docs/graph-api/reference/user/accounts/) · [Meta’s business-linked Page requirements](https://developers.facebook.com/docs/graph-api/changelog/non-versioned-changes/nvc-2023)

Choose **Authorize ad accounts** to request read access. The directory shows available ad accounts and their last 30 days of account-level spend, impressions and clicks in the ad account’s currency and reporting time zone. **Campaigns → Import from Meta** also accepts an ad account ID and a token with `ads_read`. [Meta Ads Insights](https://developers.facebook.com/docs/graph-api/reference/adaccount/insights/) · [Meta Campaigns API](https://developers.facebook.com/docs/marketing-api/reference/ad-account/campaigns/)

## AI classification, categorization and advice

1. Generate an API key in Gemini, OpenAI, or Anthropic. Under **Integrations → AI signal classification**, save the key in the provider's section and choose it under **Active provider → Set provider**. The portal uses that workspace selection for AI tasks. [Gemini API keys](https://ai.google.dev/gemini-api/docs/api-key) · [OpenAI API keys](https://platform.openai.com/api-keys) · [Anthropic Console](https://console.anthropic.com/)
2. Use **Signals → Automatic classification** to add keywords. Safety rules run locally. The selected model classifies new signals during collection and fills out keyword-only results when available. Saving the active key or choosing a provider also processes a batch of pending unreviewed signals. Use **Test provider** or **Classify pending signals** in Integrations to check the key or retry earlier signals.
3. Open **Market Intelligence → Listening overview → Marketing advice** and choose **Generate advice**. This sends aggregated topic and sentiment counts from the last 30 days to the selected model. Each suggestion links to the matching signals. Review the source evidence before acting on a suggestion.

Choose **Keyword rules only** to turn off model requests. The **Marketing advice** action requires a configured and selected AI provider.

## Meta MCP and the portal connector

Meta's official remote MCP servers authorize an AI client through OAuth. Meta Social Technologies MCP manages developer apps, webhooks and API health. Meta Ads MCP works with ad accounts and campaigns. WhatsApp Business Tools MCP manages WhatsApp assets. Follow each server's approved-client and authorization steps. The portal's owned-Page integration uses the Facebook Graph API and expects the Page credentials described above. [Meta MCP overview](https://developers.facebook.com/documentation/mcp) · [Meta MCP client setup](https://developers.facebook.com/documentation/mcp/connect-an-mcp-client)

The portal also provides its own MCP connector for read-only workspace queries. It uses Supabase OAuth and the workspace permissions of the signed-in user. [Marketing Portal MCP setup](connectors.md)
