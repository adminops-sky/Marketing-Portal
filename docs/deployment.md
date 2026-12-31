# Deploy Marketing Portal

## Web app and database

Import the repository into Vercel with the Next.js preset, using the directory containing `package.json` as the root. Use Node.js 24.x. The repository supplies the install and build commands in `vercel.json`. Configure environment variables separately for Preview and Production using [the environment template](../.env.example). Point Preview at a staging Supabase database. [Next.js on Vercel](https://vercel.com/docs/frameworks/full-stack/nextjs)

Set the hosted `APP_URL` to `https://marketing-portal-brown.vercel.app`. Use `http://localhost:3000` for intentional local testing. Set the Supabase URL and publishable key on the Next.js build and web runtime. Keep the service role key on the web server and the collection function. The web server uses it for Vault-backed Meta authorization, staff invitation delivery, and additional password attempt limits on Vercel.

For this portal, the public origin is `https://marketing-portal-brown.vercel.app`. Use it for production invitations, password resets, Google callbacks and MCP. A Vercel preview alias can redirect to Vercel Authentication before Next.js handles the request. Keep preview protection and give recipients the public production URL. The portal accepts the brown origin for hosted links and localhost on port 3000 in local development. [Vercel Authentication](https://vercel.com/docs/deployment-protection/methods-to-protect-deployments/vercel-authentication)

Review migration history against the target before release. For the current jupiterdashboard project, hold `20261215110001_google_reporting.sql` until the owner decides about it. The Tag Manager sync that it would have stopped is gone since 28 December 2026. The file changes how Google resources and daily budgets are saved, so the sentence about another resource in `modules/google/settings-forms.tsx` and in `docs/integrations-setup.md` changes with it. Avoid a blanket database push: `supabase db push` stops at that older file, and `--include-all` would apply it. Push from a copy of `supabase/` without that file, and run `supabase db push --dry-run` first. The dry run must list only the changes of this release. If a CRM page reports error code PGRST202, the database is behind the code. Preserve all previously recorded versions and check the hosted Security Advisor after migration. [Supabase migration workflow](https://supabase.com/docs/guides/deployment/database-migrations)

### Auth emails

In the hosted project’s **Authentication → URL Configuration**, set **Site URL** to the same canonical `APP_URL` origin without a trailing slash. Allow `/auth/callback`, `/auth/confirm-email`, `/auth/staff-invitation?invite=*` and `/auth/reset-password` on the brown origin and `http://localhost:3000`. The staff invitation carries a one-time `invite` query parameter. Verify the project matches that URL without adding an origin or path wildcard. Install `supabase/templates/signup-confirmation.html` under Confirm signup so mobile or cross-device confirmation can use the token hash. In the email provider settings, set **Email OTP Expiration** to 3,600 seconds to match the workspace’s one-hour invitations. [Supabase redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls) · [Supabase email sign-in](https://supabase.com/docs/guides/auth/auth-email-passwordless)

Resend affected invitations through **Staff management** after updating the Site URL, allow list and email templates. Existing emails keep their original destination, and an invite sent directly from Supabase only provisions an Auth user. The portal's staff invitation also provisions the intended workspace access. [Supabase email templates](https://supabase.com/docs/guides/auth/auth-email-templates)

Configure custom SMTP in the hosted project’s **Authentication → Emails** settings before testing signup, invitations, or password recovery with staff. Supabase’s built-in sender allows two messages per hour across these flows and only sends to Supabase project team addresses. Free projects created on or after June 3, 2026 need custom SMTP to customize auth email templates. Use a verified sender and set the sender name to **Marketing Portal**. Turn off email link tracking in the SMTP provider. [Supabase custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp) · [Email template customization change](https://supabase.com/changelog/46599-changes-to-email-template-customisation-on-free-tier)

In **Authentication → Emails**, paste the HTML and subject for each template and save it. The local Supabase stack loads the same files from `supabase/config.toml`.

Deploy the portal's `/auth/confirm-email` page before updating the hosted Invite user and Magic link templates. Workspace staff links lead to `/auth/staff-invitation` with the workspace invitation code. Account-level emails lead to `/auth/confirm-email`, where verification runs after the recipient clicks **Verify and sign in**.

| Template | HTML file | Subject |
| --- | --- | --- |
| Invite user | `supabase/templates/staff-invite.html` | You were invited to Marketing Portal |
| Magic link | `supabase/templates/staff-magic-link.html` | Your Marketing Portal sign-in link |
| Reset password | `supabase/templates/password-recovery.html` | Reset your Marketing Portal password |

A public app origin lets mail clients load `/logo-email.png`. The brand name remains visible as text when recipients block remote images. [Supabase email templates](https://supabase.com/docs/guides/auth/auth-email-templates)

On Sign in, **Accept invitation** lets recipients enter a shared invitation code. Apply `20261213092704_invited_password.sql` to require password setup for invited users after email verification or at first sign-in, even if their account is already approved. Existing passwords are preserved. Apply `20270103020000_password_after_confirmation.sql` before the website that registers with an email only, and keep email confirmation on. `20270103030000_refuse_email_changes.sql` refuses email changes that an account requests for itself. Change a sign-in email from the Supabase dashboard. Apply `20270104010000_access_rules.sql` before its website: until then an invited person is refused.

After saving the templates, send fresh invitations to a new address and an existing account, then verify a password reset. Open the messages in a separate browser session and check that the staff link waits for **Verify invitation**. Resend earlier invites that were consumed by a mail scanner or have expired. Workspace owners and admins with Full access can share the private `/join` link shown on email delivery failure. The recipient signs in with the matching email address to use it.

For MCP, configure OAuth resource audiences and the Auth access-token hook as documented in [MCP setup](connectors.md). Production connector requests require the exact HTTPS resource audience. The app rejects cross-origin browser requests to the connector.

## Automatic collection

The web app handles manual source and comment collection. A manual collection that has to wait for another one of the workspace is taken by the hosted scheduler. For hosted schedules, apply the collection migrations and deploy the `collection-scheduler` Edge Function from the repository, including its relative module imports. Then run `select public.configure_hosted_collection('https://<project-ref>.supabase.co');` as the database administrator. This stores a dispatch secret in Vault and installs a Supabase Cron job. Keep the function’s project URL and service role key in its server environment. A valid request updates the scheduler check-in, and Sources reports when it is stale. [Schedule Supabase Edge Functions](https://supabase.com/docs/guides/functions/schedule-functions)

Save the provider credentials and enable daily limits in Workspace Settings → Integrations. From Market Intelligence → Sources, approve the source with its documented collection rights and queue a page. A source belongs to the client of its project, so its project needs a client. Each provider has a daily limit from 0 to 1,000 credits, and 0 pauses it. The workspace and each client also have a monthly limit, which starts at 500 credits per UTC calendar month. Every credit counts towards these limits, also when a page brings nothing new. Business searches use ScrapeCreators and share its daily limit. A credit is held before the provider is called. A request without a known price counts as 1, also when no answer comes. A request that the provider refuses counts nothing, unless the answer names a price. The day starts at midnight UTC.

The hosted scheduler checks due work each minute and respects provider cooldowns, the daily credits of each provider, and the monthly limits of the workspace and the client. A client that is paused or ended collects nothing, and its schedules go on when it is active again. Save provider keys in each workspace and choose an interval, daily Cairo time, or one-time Cairo date and time in Sources. Scheduled collection can queue one follow-up comment page for a relevant post. It costs its own credit. A failed request with an unknown price remains visible in Collection history and counts as 1.

Release a change of collection in this order: the database migrations, then the `collection-scheduler` Edge Function, which has its own copy of the code, then the web app. After `20261231010000_market_intelligence.sql` the earlier web app keeps working, but it can add a source only in a project that has a client. Then save the provider keys, the AI key and the limits, write the market description of each client, and approve the sources one by one, because each approval collects a page at once.

In **Integrations → AI setup → Set up**, a workspace owner or admin opens the provider, saves its API key, and then chooses it under **Active provider → Set provider**. The choice needs Full access to Market Intelligence, the key only to Integrations. GPT and Claude require their own API keys stored in the workspace’s Vault. Collection sends eligible signals to the selected provider, with the market description of the client. Integrations can test the provider with sample text or process a batch of signals awaiting classification. **Keyword rules only** disables AI calls. The portal then finds only a few emergency words, and no complaints at all. The `20261129151048_campaign_meta_and_ai_integrations.sql` migration adds the GPT and Claude setup and classification support. [Gemini structured output](https://ai.google.dev/gemini-api/docs/structured-output) · [OpenAI structured output](https://developers.openai.com/api/docs/guides/structured-outputs) · [Claude structured output](https://platform.claude.com/docs/en/build-with-claude/structured-outputs)

Collection categorizes posts from approved competitor sources as Launch, Announcement, Routine, Events, or Other. Existing posts and campaigns have a **Classify with AI** action for permitted editors. The selected provider receives the competitor post text or campaign name and objective. Competitor posts keep their keyword category until AI returns a category. Campaign categories clear when the name or objective changes.

Owners and admins can edit sources. Changes to the monitoring purpose route existing posts to Competitor Watch or Signals while keeping the source’s approval and collection schedule. A public reference change requires a new review of collection rights. Owners and admins with Full access can clear finished runs from Collection history while retaining supplier charges and quota records. They can also delete unused sources. Disable sources with existing evidence or collection records to stop collecting and keep their data available for reporting.

## Facebook and Instagram

Owners and admins can enter a Facebook Page ID and matching Page access token under **Integrations → Facebook → Set up**. The server verifies the Page and stores the token in Vault. To enable Facebook OAuth, also set `META_APP_ID` and `META_APP_SECRET`, register the exact `APP_URL/api/auth/meta/callback` URL, and obtain the Page and Instagram permissions. `META_GRAPH_VERSION` defaults to `v26.0`. [Meta Graph API versions](https://developers.facebook.com/docs/graph-api/changelog/versions/) · [Meta access tokens](https://developers.facebook.com/docs/facebook-login/guides/access-tokens/get-long-lived/)

Under **Campaigns → Import from Meta**, enter your Meta ad account ID and a token with `ads_read`, or use the stored Facebook User authorization if you granted ad account access in Integrations. The portal reads up to 200 campaigns per import and preserves edits to previously imported records. Start and Stop update the campaign status in Marketing Portal. [Meta ad account campaigns](https://developers.facebook.com/docs/marketing-api/reference/ad-account/campaigns/)

For daily snapshots even when nobody opens Brand Hub, set a unique `META_SNAPSHOT_CRON_SECRET` of at least 32 characters. Configure an HTTPS `POST` every five minutes to `/api/internal/meta/snapshots` with `Authorization: Bearer <secret>`. The endpoint refreshes eligible portfolios in batches and stores at most one snapshot per Page and Cairo calendar day.

## Release a change

A push to GitHub publishes nothing. `vercel.json` switches automatic deployments off, so a push to `main` or a pull request only runs the checks. Release in this order:

1. The database migrations, as described under [Web app and database](#web-app-and-database). The website that is online must keep working with them.
2. The `collection-scheduler` Edge Function, if the code of collection changed.
3. `vercel deploy --prod --skip-domain` from a clean copy of the release version without `.env` files. The public address does not change yet. Test on the address that the command prints. It uses the live database.
4. `vercel promote <that address>` switches the public address to the same build. `vercel rollback <address of the earlier release>` goes back.

## Dashboard and invitation rollout

Compare hosted migration history with the local SQL before applying the December 12–13 migrations in filename order. The two December 7 reporting migrations and the December 13 rollout files use their recorded hosted versions. Apply schema changes before deploying the portal. Publish both staff email templates to include the one-time code with the setup link. A shared code expires after 48 hours and an emailed invitation expires after one hour.

Enable KPI evidence from the management dashboard for each participating workspace. The advisor uses Cairo dates. Delivery requires a completion event with a due date. Turnaround requires a submission and first review for the same assignee within the selected period. Incomplete event history suppresses comparisons.

For Google reports, follow [the worker setup](integrations-setup.md). Use the canonical HTTPS origin without a trailing slash for `jupiter_google_worker_origin` and match `jupiter_google_sync_secret` to the server's `GOOGLE_SYNC_CRON_SECRET` of at least 32 characters. Store these in Vault. Check Integrations for setup warnings, map a resource per client and source, and run **Sync now**. Confirm that subsequent scheduled runs advance coverage. The reporting worker processes one historical day per mapping per run.

The inbox reminder job requires pg_cron. Confirm that `portal-inbox-reminders` runs daily. Without pg_cron an administrator can schedule `select private.inbox_reminders()` on the database. Time targets use Sunday-start weeks and stopped time entries.
