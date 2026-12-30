# Connect Facebook and Instagram to Marketing Portal

**If Facebook shows “URL blocked”, start with steps 1 and 2.** Facebook checks the redirect URI against the app identified by the login request before it sends the browser back. At that point the portal has received no code to exchange. Changing the Supabase Auth Site URL, resetting a password or replacing a Page token cannot register a Facebook redirect.

## 1. Identify the app and portal

1. Sign in to the portal as a Super Admin. Open the target workspace and go to **Integrations → Social accounts → Facebook → Set up → Facebook Login redirect URI**. If the running version predates this panel, expand **Meta API credentials** and check the configured app ID with the server administrator.
2. Sign in to [Meta for Developers](https://developers.facebook.com/) and open **My Apps** or use the portal’s **Meta app** link. A signed-out app link may show “Page Not Found”. Select the same numeric app ID. You need permission to edit that app. Development and production may use separate apps.
3. Copy the complete address for the environment where you started. Register each address only in the app that uses it.

| Portal | APP_URL | Valid OAuth Redirect URI |
| --- | --- | --- |
| Hosted | `https://marketing-portal-brown.vercel.app` | `https://marketing-portal-brown.vercel.app/api/auth/meta/callback` |
| Local development | `http://localhost:3000` | `http://localhost:3000/api/auth/meta/callback` |

The local address is for a development setup that accepts loopback HTTP. If Meta requires HTTPS, use the approved hosted setup. Keep HTTPS enforcement enabled for production. The isolated demo on port 3216 uses fixtures and cannot verify Facebook access.

## 2. Fix the redirect in Meta

1. In the matching app, open **Facebook Login → Settings** or **Facebook Login for Business → Settings**. If your dashboard groups products under **Use cases**, open the Facebook Login use case and its settings.
2. Under **Client OAuth Settings**, turn on **Client OAuth Login** and **Web OAuth Login**. Keep strict redirect matching enabled.
3. In **Valid OAuth Redirect URIs**, add the exact callback from step 1 on its own line. Preserve other authorized callbacks. Do not add a trailing slash, query string, wildcard or workspace ID. The website home page, the old sky-test domain and Supabase’s Auth callback are different destinations.
4. Save changes. Reopen the settings and verify the saved URI. If the redirect URI validator is available, test the same address there.
5. Start a fresh **Connect with Facebook** from the matching portal in the same browser. A Facebook permissions screen or a return to Company Portfolio means the redirect check passed. Opening the bare callback in a tab will fail the session check.

If Facebook still blocks the request, compare just the numeric `client_id` and decoded `redirect_uri` on the Facebook login request with the selected app and saved address. Never share the full login URL, state, cookies, authorization code, token or app secret. Check [Meta’s login security guidance](https://developers.facebook.com/documentation/facebook-login/security/) and [business login setup](https://developers.facebook.com/docs/facebook-business-extension/fbe/get-started/business-login/).

## 3. Verify portal settings

1. Set `APP_URL` on the server to the appropriate origin above. Use the same hostname to open the portal. The portal builds the callback from that origin and uses it again for the code exchange.
2. Configure the project’s `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` and server-only `SUPABASE_SERVICE_ROLE_KEY`. Keep the service key private.
3. Use one credential source. A complete server pair of `META_APP_ID` and `META_APP_SECRET` takes precedence. Otherwise a Super Admin can enter the pair in **Integrations → Social accounts → Facebook → Set up → Meta API credentials**, confirm the installation-wide change and save. Use the secret for the same app. Avoid changing an existing app ID to solve a redirect error.
4. Leave `META_GRAPH_VERSION` empty for the portal default of `v26.0` or use the version approved for the app. Restart the local server if you changed its environment. Editing only Meta’s allowlist requires no portal build.

## 4. Authorize and select assets

1. Use a workspace owner or administrator with Full Company Portfolio access. Sign in to Facebook with a person who manages the Page. For Instagram, link the professional account to that Page. During app development use an eligible app role or test account.
2. Select **Connect with Facebook** or **Reconnect with Facebook**. Complete the flow in the same browser within ten minutes. Grant access to the intended Pages. Review app access and any required approvals before onboarding other users. Meta switches an app to **Live** only with a privacy policy, terms, data deletion instructions, an icon, a category and a contact address under **App settings → Basic**. Use pages of the company website, because the portal has none and blocks crawlers. Recent comments need the Page token connection. An account connected here shows figures and posts.
3. The portal requests `pages_show_list`, `pages_read_engagement`, `pages_read_user_content`, `read_insights`, `instagram_basic`, `instagram_manage_insights` and `instagram_manage_comments`. **Include business Pages** adds `business_management`. **Authorize ad accounts** adds `ads_read`.
4. In **Company Portfolio → View Meta accounts**, choose **Connect Page** and **Connect Instagram** for the matching identities. Choose ad accounts separately if needed. Saving app credentials alone does not select or sync assets.

## 5. Verify actual data

1. Configure `META_SNAPSHOT_CRON_SECRET` with at least 32 random characters on the server and trusted scheduler. Schedule authenticated `POST /api/internal/meta/snapshots` requests every five minutes with the secret as a bearer token. The database can make this call by itself: see section 4.3 of [the deployment checklist](../deployment.md). Keep the secret out of URLs and browser code.
2. Choose **Refresh** on the mapped account. Wait for **Last sync** to advance. A queued request alone is insufficient evidence.
3. Compare account IDs, dates and values with Meta Insights. The worker requests up to 90 days of Facebook views and 30 days of Instagram reach. Coverage depends on provider access. Missing days stay empty. Repeat after the cooldown and check for duplicate dates. See [sync and backfill details](social-setup.md#verify-and-interpret).

| Symptom | Next check |
| --- | --- |
| URL blocked before returning | Recheck the app ID, exact callback and both login switches in step 2. |
| Connection expired | Restart from the same portal hostname and browser session. Avoid reusing an old callback. |
| Authorization succeeds but no Page appears | Check Page tasks, consent, app access and business permissions. |
| Instagram missing | Verify the professional account linkage and Instagram permissions. |
| Scheduled sync is off or Last sync never changes | Check the scheduler, worker secret, account status and provider permissions. |
| Refresh stopped, the person it ran for no longer manages accounts | An Owner or Admin chooses **Refresh** on that account. If it then asks to reconnect, sign in again. |
