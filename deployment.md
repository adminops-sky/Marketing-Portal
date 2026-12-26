# Marketing Portal Deployment Guide

This guide covers deploying **Marketing Portal** (Next.js 16 + Supabase PostgreSQL 17 + Vercel) including the **CRM**, **Meta / Instagram**, **WhatsApp Business**, **Google**, **TikTok**, **AI**, and **background delivery workers**.

> **Important domain note:** This codebase currently pins the production origin `https://marketing-portal-brown.vercel.app` in [`lib/config.ts`](lib/config.ts) and [`supabase/migrations/20261214205312_notification_external_channels.sql`](supabase/migrations/20261214205312_notification_external_channels.sql). If you deploy to a different domain, update those references (or add a migration for `private.dispatch_portal_deliveries()`) before deploying, otherwise `canonicalAppOrigin()` and scheduled delivery will fail closed.

---

## 1. Prerequisites & Architecture Overview

- **Runtime:** Node.js `24.x` (`package.json` `engines.node`).
- **Hosting:** Vercel (Next.js preset; install and build commands are preconfigured in [`vercel.json`](vercel.json)).
- **Database & Auth:** Supabase project on PostgreSQL 17 with **Vault**, **`pg_cron`**, **`pg_net`**, and **Realtime** enabled.
- **External Providers (depending on enabled features):**
  - **Cloudinary** (files and profile avatars)
  - **Resend** (transactional notification emails; Supabase Auth also requires custom SMTP for production emails)
  - **Meta for Developers** (Facebook Login OAuth, Page/IG Insights, Lead Ads, Messenger/IG DMs/Comments, Conversions API, WhatsApp Business Cloud API)
  - **Google Cloud** (OAuth for Google Ads, GA4, Search Console)
  - **TikTok for Developers** (Login Kit + Display API; CRM TikTok forms via a trusted forwarder)
  - **Upstash Redis** (optional GA4 report cache)
  - **OpenAI** (optional CRM AI Assistant; Gemini/OpenAI/Claude keys for Social Listening are saved per-workspace in **Workspace settings → Integrations**)

---

## 2. Where to Get Every Deployment Key (`.env.example`)

Never commit real secrets. Only `NEXT_PUBLIC_*` variables are exposed to the browser; all others are server-only.

### A. Core Portal & Supabase

| Variable | Where to get it | Format / Notes |
| --- | --- | --- |
| `APP_URL` | Your deployment origin | `https://marketing-portal-brown.vercel.app` for production, `http://localhost:3000` for local dev. Must match `lib/config.ts`. |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase Dashboard → **Connect** (or **Project Settings → Data API**) | `https://<project-ref>.supabase.co` |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Supabase Dashboard → **Project Settings → API Keys** | Publishable (`sb_publishable_...`) or legacy `anon` key. |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase Dashboard → **Project Settings → API Keys** | Legacy `service_role` secret. Server & Edge Function only. |

### B. Files & Profile Photos (Cloudinary)

| Variable | Where to get it | Format / Notes |
| --- | --- | --- |
| `CLOUDINARY_CLOUD_NAME` | [Cloudinary Console](https://cloudinary.com/console) → Product Environment | Cloud name string |
| `CLOUDINARY_API_KEY` | Cloudinary Console → **Settings → API Keys** | Numeric/string key |
| `CLOUDINARY_API_SECRET` | Cloudinary Console → **Settings → API Keys** (Reveal) | Server-only secret |

> If your Cloudinary plan restricts PDF delivery, enable PDF delivery in Cloudinary Security settings for workspace PDF uploads.

### C. Google Reporting (Ads, GA4, Search Console)

| Variable | Where to get it | Format / Notes |
| --- | --- | --- |
| `GOOGLE_OAUTH_CLIENT_ID` | [Google Cloud Console → APIs & Services → Credentials](https://console.cloud.google.com/apis/credentials) | Create **OAuth 2.0 Client ID (Web application)**; register `<APP_URL>/api/auth/google/callback`. Enable Google Analytics Admin, Analytics Data, Search Console, and Google Ads APIs. |
| `GOOGLE_OAUTH_CLIENT_SECRET` | Same Google OAuth Web Client | Client secret string |
| `GOOGLE_CREDENTIAL_KEY` | Generate locally (see Section 3) | Stable 32-byte **base64url** (43 chars). Keep identical across redeploys. |
| `GOOGLE_SYNC_CRON_SECRET` | Generate locally (see Section 3) | Random secret ≥ 32 chars. Must match Supabase Vault `jupiter_google_sync_secret`. |
| `GOOGLE_ADS_API_VERSION` | Optional ([Google Ads Release Notes](https://developers.google.com/google-ads/api/docs/release-notes)) | Defaults to `v26` if omitted. |

### D. Meta & TikTok (Brand Hub & Market Intelligence)

| Variable | Where to get it | Format / Notes |
| --- | --- | --- |
| `META_APP_ID` | [Meta for Developers → My Apps](https://developers.facebook.com/apps/) → App Dashboard | Numeric App ID. Leave empty if configured by a Super Admin in **Integrations → Social accounts**. |
| `META_APP_SECRET` | Meta App Dashboard → **App settings → Basic** | App Secret. Register `<APP_URL>/api/auth/meta/callback` in **Facebook Login → Settings → Valid OAuth Redirect URIs**. |
| `META_GRAPH_VERSION` | Optional ([Meta Graph Changelog](https://developers.facebook.com/docs/graph-api/changelog/versions/)) | Defaults to `v26.0`. |
| `META_SNAPSHOT_CRON_SECRET` | Generate locally (see Section 3) | Random secret ≥ 32 chars for `POST /api/internal/meta/snapshots`. |
| `TIKTOK_CLIENT_KEY` | [TikTok for Developers](https://developers.tiktok.com/) → App Dashboard | App configured with Login Kit + Display API. Register `<APP_URL>/api/auth/tiktok/callback`. |
| `TIKTOK_CLIENT_SECRET` | TikTok App Dashboard | Client secret paired with `TIKTOK_CLIENT_KEY`. |
| `GEMINI_MODEL` | Optional ([Gemini Models](https://ai.google.dev/gemini-api/docs/models)) | Model ID override. Per-workspace AI keys for listening are saved in **Workspace settings → Integrations**. |

### E. Delivery Worker, Email & Web Push

| Variable | Where to get it | Format / Notes |
| --- | --- | --- |
| `PORTAL_DELIVERY_CRON_SECRET` | Generate locally (see Section 3) | Random secret ≥ 32 chars for `POST /api/internal/delivery`. Must match Supabase Vault `jupiter_portal_delivery_secret`. |
| `PORTAL_INVITATION_DELIVERY_KEY` | Generate locally (see Section 3) | Stable 32-byte **base64url** key (43 chars) to encrypt queued staff invitation links. |
| `PORTAL_WEB_PUSH_PRIVATE_KEY` | Generate locally (see Section 3) | VAPID P-256 private scalar padded to 32 bytes in **base64url**. Keep stable so browser subscriptions stay valid. |
| `PORTAL_WEB_PUSH_CONTACT_EMAIL` | Your ops email | Plain email address (e.g. `ops@example.com`, no `mailto:` or display name). |
| `RESEND_API_KEY` | [Resend Dashboard → API Keys](https://resend.com/api-keys) | Sending API key for a domain verified in [Resend Domains](https://resend.com/domains). |
| `PORTAL_NOTIFICATION_FROM_EMAIL` | Verified Resend domain | Plain sender email (e.g. `notifications@yourdomain.com`). |

### F. Upstash Cache (Optional)

| Variable | Where to get it | Format / Notes |
| --- | --- | --- |
| `UPSTASH_REDIS_REST_URL` | [Upstash Console](https://console.upstash.com/) → Redis DB → REST API | `https://...upstash.io`. Leave both blank to disable GA4 caching. |
| `UPSTASH_REDIS_REST_TOKEN` | Same Upstash Redis DB → REST API | Read/write REST token. |

### G. CRM Credentials & Channels

| Variable | Where to get it | Format / Notes |
| --- | --- | --- |
| `CRM_META_CREDENTIAL_KEY` | Generate locally (see Section 3) | **Required** for saving Meta Page/Dataset tokens in CRM. Must be a stable 32-byte **standard base64** key with `=` padding (44 chars). Never rotate without reconnecting Pages. |
| `CRM_META_APP_SECRET` | Meta App Dashboard → **App settings → Basic** | Optional override if CRM uses a separate Meta App from Brand Hub (`META_APP_ID`/`META_APP_SECRET`). |
| `CRM_META_VERIFY_TOKEN` | Generate locally or leave blank | Optional override for `GET /api/crm/social/meta`. If omitted, the app derives an HMAC token from the Meta app secret (visible to Super Admins in **CRM → Social sources**). |
| `CRM_META_CONVERSIONS_ENABLED` | Operator toggle | Keep `false` until Conversions API datasets/tokens are verified; set `true` to start sending events via `/api/internal/delivery`. |
| `CRM_SOCIAL_CONNECTIONS` | Optional JSON array | Prefer configuring in **CRM → Channels → Social sources** UI. Use only for server-managed static bindings (`wid`, `channel`, `account`, `forms`, `token`). |
| `CRM_IMPORT_CONNECTIONS` | Optional JSON array | From upstream CRM admin: `[{"wid":"...","source":"...","account":"...","url":"https://...","token":"..."}]`. |
| `CRM_STAFF_ALERT_ACCOUNTS` | Optional JSON array | Enables workspace email/push/WhatsApp staff alerts. See Section 6 for schema. Never reuse an inbound WhatsApp number as a staff alert sender. |
| `CRM_AI_ENABLED` | Operator toggle | Set `true` only after configuring OpenAI key, model, and spending floor. |
| `CRM_OPENAI_API_KEY` | [OpenAI Platform → API Keys](https://platform.openai.com/api-keys) | Project API key for CRM AI Assistant. |
| `CRM_OPENAI_MODEL` | [OpenAI Models](https://platform.openai.com/docs/models) | Model supporting Structured Outputs (`json_schema`), e.g. `gpt-4o-mini`. |
| `CRM_AI_MIN_RESERVE_CENTS` | Operator budget floor | Positive integer in US cents per AI call (e.g. `5`). |

### H. Local Development Only

| Variable | Where to get it | Format / Notes |
| --- | --- | --- |
| `INITIAL_PASSWORD_DEV_ONLY` | Choose a temporary dev password | Only works against local/loopback Supabase. **Leave unset in production.** |
| `PORTAL_LOCAL_PASSWORD` | Optional | Changes the sign-in password of the test environment below. Default `local-test-password`. |

#### Run the test environment on http://localhost:3226

Use this to try the portal without Supabase, Docker or any key. It holds invented data only.

1. Use Node.js 24 and install once:
   ```bash
   npm ci
   ```
2. Start it, and keep this terminal open:
   ```bash
   npm run dev:test
   ```
3. When the terminal shows the address, open **http://localhost:3226/login**. The first page takes a few seconds to compile.
4. Sign in with one of these accounts and the password `local-test-password`:

   | Email | Role |
   | --- | --- |
   | `team1.1@portal.example.test` | Owner |
   | `team1.2@portal.example.test` | Admin and CRM administrator |
   | `team1.4@portal.example.test` | Managing director |
   | `team1.5@portal.example.test` | Department head |
   | `team1.6@portal.example.test` | Marketing manager |
   | `team1.7@portal.example.test` | Team lead |
   | `team1.8@portal.example.test` | Analyst |
   | `team1.9@portal.example.test` | Member |
   | `team1.11@portal.example.test` | Viewer |

   The CRM has its own roles. Here `team1.2`, `team1.6`, `team1.7`, `team1.8` and `team1.9` can open leads. `team1.1` and `team1.4` have the CRM role Management, which shows sales totals without customer records. `team1.5` and `team1.11` have no CRM role.

5. Press **Ctrl+C** to stop. Every start applies all migrations to a new database and loads the same sample data, so your test changes are erased.

Good to know:
- It uses ports **3226** (portal) and **54338** (database). It can run next to `npm run dev` on port 3000. If a port is taken, stop the other program first.
- It never uses the hosted project: keys found in your `.env` files are blanked for this process.
- Saving a code change reloads the page. A change in `supabase/migrations/`, `tests/seed/` or `tests/local/demo.sql` loads the sample data again and keeps you signed in, but erases your test changes. After a change to another file in `tests/local/`, stop and start it again.
- These parts need real services and do not work here: email, file and photo uploads, live updates without a refresh, Google, Meta, TikTok, WhatsApp and AI.
- Never put this server on the internet. Its accounts and password are public.

---

## 3. Generate Cryptographic Keys Locally

Run these in a private terminal (Node.js 24):

```bash
# 1. 32-byte base64url (43 chars) — run separately for:
#    GOOGLE_CREDENTIAL_KEY, PORTAL_INVITATION_DELIVERY_KEY,
#    GOOGLE_SYNC_CRON_SECRET, META_SNAPSHOT_CRON_SECRET,
#    PORTAL_DELIVERY_CRON_SECRET, CRM_META_VERIFY_TOKEN
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"

# 2. 32-byte standard base64 with padding (44 chars) — ONLY for CRM_META_CREDENTIAL_KEY
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"

# 3. VAPID P-256 private scalar — ONLY for PORTAL_WEB_PUSH_PRIVATE_KEY
node -e "const k=require('node:crypto').createECDH('prime256v1');k.generateKeys();console.log(Buffer.from(k.getPrivateKey('hex').padStart(64,'0'),'hex').toString('base64url'))"
```

---

## 4. Step-by-Step Supabase Setup

### 4.1 Database Backup & Migrations
1. Ensure your hosted Supabase project is healthy and take a backup / verify PITR before applying DDL.
2. Link and review pending migrations against the target database before pushing:
   ```bash
   npx supabase link --project-ref <your-project-ref>
   npx supabase migration list
   ```
   > **Note from `docs/deployment.md`:** If deploying to the existing `jupiterdashboard` project, review `supabase/migrations/20261215110001_google_reporting.sql` carefully before applying (historic note held it to preserve an active Tag Manager sync). On a fresh project, apply all migrations in timestamp order.
   > **CRM and dashboard release of December 2026:** apply `20261226090000` to `20261226140000` in order **before** the new code goes live. The new pages call functions that these migrations create.
3. After migrating, check **Database → Advisors (Security & Performance)** in the Supabase Dashboard.

### 4.2 Authentication Settings
1. **Authentication → URL Configuration**:
   - **Site URL:** `https://marketing-portal-brown.vercel.app` (no trailing slash).
   - **Redirect URLs (add exact paths):**
     - `https://marketing-portal-brown.vercel.app/auth/callback`
     - `https://marketing-portal-brown.vercel.app/auth/confirm-email`
     - `https://marketing-portal-brown.vercel.app/auth/staff-invitation?invite=*`
     - `https://marketing-portal-brown.vercel.app/auth/reset-password`
     - (Add `http://localhost:3000/...` equivalents only if testing against a dev project.)
2. **Authentication → Providers → Email**:
   - Set **Email OTP Expiration** to `3600` seconds (1 hour) to match workspace invitation expiry.
3. **Authentication → Emails (Custom SMTP & Templates)**:
   - Configure custom SMTP (e.g., Resend SMTP) with sender name **Marketing Portal** and **disable click/link tracking** in the SMTP provider so verification/invitation tokens are not consumed by scanners.
   - Install the four HTML templates from `supabase/templates/`:
     - **Confirm signup:** `supabase/templates/signup-confirmation.html`
     - **Invite user:** `supabase/templates/staff-invite.html` (Subject: `You were invited to Marketing Portal`)
     - **Magic link:** `supabase/templates/staff-magic-link.html` (Subject: `Your Marketing Portal sign-in link`)
     - **Reset password:** `supabase/templates/password-recovery.html` (Subject: `Reset your Marketing Portal password`)
4. **Authentication → OAuth Server (for MCP Connectors)**:
   - Enable OAuth Server and set **Authorization Path** to `/oauth/consent` (see [`docs/connectors.md`](docs/connectors.md)).

### 4.3 Vault Secrets & Cron Jobs
Run in a privileged SQL session (never commit secrets in SQL files):

```sql
-- 1. Portal delivery worker (CRM deadlines, CRM automation, Meta Conversions, staff alerts, invite retries, push/email)
select vault.create_secret('https://marketing-portal-brown.vercel.app', 'jupiter_portal_delivery_origin');
select vault.create_secret('<PORTAL_DELIVERY_CRON_SECRET>', 'jupiter_portal_delivery_secret');

-- 2. Google reporting worker
select vault.create_secret('https://marketing-portal-brown.vercel.app', 'jupiter_google_worker_origin');
select vault.create_secret('<GOOGLE_SYNC_CRON_SECRET>', 'jupiter_google_sync_secret');
```

Also store the snapshot secret, so the database can start social account refreshes:

```sql
-- 3. Facebook, Instagram, TikTok and Meta ads snapshots (same origin as the portal delivery worker)
select vault.create_secret('<META_SNAPSHOT_CRON_SECRET>', 'jupiter_meta_snapshot_secret');
```

**The migrations do not schedule these two workers.** First check what already runs, so no job is scheduled twice:

```sql
select jobid, jobname, schedule, command, active from cron.job order by jobname;
```

If neither these jobs nor an external scheduler calls the endpoints, add them:

```sql
select cron.schedule('jupiter-portal-delivery', '* * * * *', 'select private.dispatch_portal_deliveries()');
select cron.schedule('jupiter-social-snapshots', '*/5 * * * *', 'select private.dispatch_social_snapshots()');
```

- **Portal Delivery (`POST /api/internal/delivery`):** sends invitations, email, push and staff alerts, runs CRM deadlines, automation and Conversions API events, and retries lead forms Meta could not return the first time. The database only calls it when there is work, which includes any open lead.
- **Meta & TikTok Snapshots (`POST /api/internal/meta/snapshots`):** refreshes the accounts that are due. An external scheduler can call it instead with `Authorization: Bearer <META_SNAPSHOT_CRON_SECRET>`.
- **Google Sync (`POST /api/internal/google/sync`):** Periodically with `Authorization: Bearer <GOOGLE_SYNC_CRON_SECRET>`.
- **Inbox Reminders:** Confirm `portal-inbox-reminders` is scheduled daily in `pg_cron` (or run `select private.inbox_reminders();`).

### 4.4 Social Listening Edge Function (`collection-scheduler`)
If using scheduled Market Intelligence scraping:
1. Deploy the function:
   ```bash
   npx supabase functions deploy collection-scheduler --no-verify-jwt
   ```
2. Ensure `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and optionally `GEMINI_MODEL` are set in Edge Function secrets.
3. Register the Vault secret and `pg_cron` schedule:
   ```sql
   select public.configure_hosted_collection('https://<your-project-ref>.supabase.co');
   ```

### 4.5 Provision the First Super Admin & First CRM Admin
1. Sign up on `/register` and confirm your email.
2. In the Supabase SQL Editor, promote your user to Super Admin:
   ```sql
   insert into private.platform_administrators (user_id)
   values ('<your-auth-user-uuid>');
   ```
3. Sign in, open **Platform administration**, create your company workspace, and note the workspace UUID from `/w/<workspace-uuid>/...`.
4. Workspace Admins and Super Admins automatically gain CRM administrative access. To provision a standalone **CRM Admin** (`crm_admin`) for a specific workspace member:
   ```sql
   insert into public.crm_workspace_access (workspace_id, user_id, role_code)
   select m.workspace_id, m.user_id, 'crm_admin'
   from public.workspace_members m
   join auth.users u on u.id = m.user_id
   where m.workspace_id = '<workspace-uuid>'
     and m.user_id = '<member-user-uuid>'
     and private.account_is_approved(m.user_id)
     and (u.invited_at is null or coalesce(u.encrypted_password, '') <> '')
     and (u.banned_until is null or u.banned_until <= now())
     and not exists (
       select 1 from public.crm_workspace_access
       where workspace_id = '<workspace-uuid>' and role_code = 'crm_admin'
     )
   on conflict do nothing
   returning workspace_id, user_id;
   ```

---

## 5. Step-by-Step Vercel Deployment

1. Import the repository into **Vercel** (select the directory containing `package.json` as Root Directory).
2. Set **Node.js Version** to **24.x** in **Project Settings → General**.
3. `vercel.json` automatically configures:
   - Install: `env -u npm_config_cache_dir -u NPM_CONFIG_CACHE_DIR npm ci`
   - Build: `env -u npm_config_cache_dir -u NPM_CONFIG_CACHE_DIR npm run build`
4. Add all required environment variables from Section 2 under **Project Settings → Environment Variables** separately for **Production** (and **Preview** pointing to a staging Supabase project).
   - Keep `CRM_META_CONVERSIONS_ENABLED=false` and `CRM_AI_ENABLED=false` until channels and budgets are tested.
5. Deploy to Production, then verify:
   - `GET <APP_URL>/login` loads cleanly.
   - `POST <APP_URL>/api/mcp` returns `401` with `WWW-Authenticate` Bearer metadata when unauthenticated.
   - Sign in as Super Admin, open `/w/<workspace-uuid>/crm`, and verify CRM pages load.

---

## 6. Integrating & Testing Meta and WhatsApp in CRM

There are **two separate Meta integrations** in Marketing Portal:
1. **Brand Hub / Market Intelligence OAuth** (`/api/auth/meta/login` & `/api/auth/meta/callback`): Connects Pages/IG/Ad Accounts for analytics & campaign imports. Uses `META_APP_ID` + `META_APP_SECRET` (or Super Admin credentials in **Workspace settings → Integrations → Social accounts**).
2. **CRM Social Capture, WhatsApp & Conversions API** (`/api/crm/social/meta` & `/api/internal/delivery`): Receives Lead Ads, Messenger, Instagram DMs/Comments, Click-to-WhatsApp referrals, WhatsApp activity webhooks, and sends Conversions API milestones.

### 6.1 Prerequisites for CRM Meta & WhatsApp
- Public HTTPS `APP_URL` (Meta cannot reach `http://localhost:3000` for webhooks).
- `SUPABASE_SERVICE_ROLE_KEY` and `CRM_META_CREDENTIAL_KEY` (32-byte standard base64) set on Vercel.
- A Meta App configured either via:
  - Server env vars (`META_APP_ID` + `META_APP_SECRET`, or `CRM_META_APP_SECRET`), **or**
  - **Workspace settings → Integrations → Social accounts** (saved by a Super Admin).
- Optional: `CRM_META_VERIFY_TOKEN` set on Vercel (if omitted, a Super Admin can copy the derived verify token from **CRM → Channels → Social sources**).

### 6.2 Configure Meta Webhook
1. Open **CRM → Channels → Social sources** in a **company workspace** (live Pages cannot be connected in a Demo workspace).
2. Copy the **Webhook callback URL**: `<APP_URL>/api/crm/social/meta`.
3. Copy the **Verify token** (either your `CRM_META_VERIFY_TOKEN` or click **Copy verify token** as Super Admin).
4. In **Meta for Developers → App Dashboard → Webhooks**:
   - Subscribe to **Page** (`leadgen`, `messages`, `feed`) — `feed` delivers Page comments.
   - Subscribe to **Instagram** (`messages`, `comments`).
   - Subscribe to **WhatsApp Business Account** (`messages`).
   - Paste the Callback URL and Verify Token, then click **Verify and save**.
   - **Smoke test the handshake:**
     ```bash
     curl -i "<APP_URL>/api/crm/social/meta?hub.mode=subscribe&hub.verify_token=<VERIFY_TOKEN>&hub.challenge=hello123"
     # Expect HTTP 200 with body: hello123
     ```

### 6.3 Connect & Test Facebook Page, Instagram & Conversions API
1. In **CRM → Channels → Social sources → Connect a Facebook Page**:
   - Enter **Facebook Page ID** (numeric) and **Page access token** (with `leads_retrieval`, `pages_manage_metadata`, `pages_show_list`, `pages_read_engagement`, `pages_messaging` / `instagram_basic` / `instagram_manage_comments` as needed).
   - Saving the token also subscribes the Page to this app, which needs `pages_manage_metadata`. **Pages connected before the December 2026 release must be saved once more**, otherwise Meta may not send their leads and messages.
   - Add **Facebook lead form IDs** and optionally **Instagram professional account ID** + **Instagram lead form IDs** (do not put the same form ID on both Facebook and Instagram).
   - Optionally check **Send conversion events to Meta**, enter the **Dataset ID** and **Conversions API token** from Meta Events Manager.
   - Click **Verify and connect** (calls Meta Graph API `/me` to verify Page ID & linked IG account, then encrypts tokens with `CRM_META_CREDENTIAL_KEY`).
2. Set the channel capture rule (e.g., **Facebook Lead Ads**) to **Review first** (never start directly on `Create automatically`).
3. **Test Lead Ads safely:**
   - Use Meta's **Lead Ads Testing Tool** for that Page & Form to send a test lead.
   - Verify the webhook returns `200 {"accepted":true}` and the submission appears in **CRM → Lead intake → Capture review**.
   - If `fetchFailed` appears, confirm the Page token has `leads_retrieval` and `CRM_META_APP_SECRET` / `META_APP_SECRET` matches the token's issuing app (`appsecret_proof`), then click **Retry form**.
   - Accept the lead and confirm duplicate detection / routing / SLA timers behave as expected before switching to **Create automatically**.
4. **Test Conversions API:**
   - Keep `CRM_META_CONVERSIONS_ENABLED=false` during capture testing; queued jobs stay eligible for 7 days.
   - When ready, set `CRM_META_CONVERSIONS_ENABLED=true`, move a matched Facebook Lead Ad inquiry through pipeline milestones (`QualifiedLead`, `AcceptedHandoff`, `ConvertedLead`, `Lost`), and trigger `POST /api/internal/delivery` with `Authorization: Bearer <PORTAL_DELIVERY_CRON_SECRET>`. Verify receipt in Meta Events Manager.

### 6.4 Connect & Test WhatsApp Business (Inbound Tracking & Click-to-WhatsApp)
1. In **CRM → Channels → Social sources → WhatsApp Business → Connect a WhatsApp number**:
   - Enter the **Phone number ID** from WhatsApp Manager (not the phone number itself) and a **WhatsApp System User access token**.
   - Optionally link an already-connected Facebook Page.
   - Click **Verify number** (the server calls Graph API `/<phone_number_id>?fields=id,display_phone_number`, saves the verified ID & label, and discards the token).
2. **Understand WhatsApp tracking modes** (**CRM → Channels → WhatsApp tracking**):
   - **One-click manual logging (`manual`)**: Clicking **Open WhatsApp** opens `https://wa.me/<phone>`; the agent manually logs the outcome afterward.
   - **Require notes and next step (`required`)**: Same handoff, enforces notes/next action when logging.
   - **Verified with manual fallback (`automatic`)**: Unlocked only after verifying **Send event verified** and/or **Reply event verified** for a connected number.
3. **Test WhatsApp & Click-to-WhatsApp (CTWA) safely:**
   - Use a real consenting test phone number owned by your test agent (never send messages to fictional demo numbers).
   - **Click-to-WhatsApp (`ctwa`):** In **Social sources**, set `Click to WhatsApp` to **Review first**. Send a WhatsApp message to the Business number with an ad referral (`referral.source_type = "ad"`, `referral.source_id = "<ad_id>"`). Confirm it creates a new inquiry in **Capture review** rather than attaching as a reply to an older lead.
   - **Sent / Reply tracking (`whatsapp`):** Send an outbound WhatsApp message from the Business number and reply from the test phone. Confirm **Last received** updates in **CRM → Channels → WhatsApp tracking**, and check **Unmatched events** if the phone does not uniquely match an open inquiry. Once verified, check **Send event verified** / **Reply event verified** and save.

### 6.5 Optional: WhatsApp Staff Alerts (`CRM_STAFF_ALERT_ACCOUNTS`)
Staff alert WhatsApp notifications use a **dedicated sender Phone Number ID** (separate from any inbound/CTWA number in `CRM_SOCIAL_CONNECTIONS` or CRM UI) and an approved WhatsApp utility template accepting one body parameter (the CRM link).

Example `CRM_STAFF_ALERT_ACCOUNTS` entry:
```json
[
  {
    "wid": "<workspace-uuid>",
    "email": true,
    "push": true,
    "whatsapp": {
      "sender": "<dedicated-sender-phone-number-id>",
      "version": "v26.0",
      "token": "<system-user-token>",
      "template": "crm_staff_alert",
      "language": "en_US",
      "templateApproved": true,
      "deliveryVerified": true,
      "verifiedStaff": {
        "<staff-user-uuid>": "+201000000000"
      }
    }
  }
]
```
Staff must also opt in under **CRM → Channels → Staff alerts** (`consent = true`).

---

## 7. Pre-Launch Verification Commands

Run these checks locally on a clean checkout before deploying:

```bash
npm run lint
npm run typecheck
npm run test:unit
npm run test:sql
bash tests/run-browser.sh   # needs a checkout without .env files, and ports 3216 and 54328 free
```

To click through the result yourself, start the [test environment on port 3226](#run-the-test-environment-on-httplocalhost3226).
