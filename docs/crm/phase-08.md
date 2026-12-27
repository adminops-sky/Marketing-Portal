# CRM Phase 08

## Review Geely Group

Open **CRM → Team Today**. Select 7 or 30 days. The donut counts inquiries by source. Its center equals the Inquiries total above the line chart. Qualifications and handoffs use their own event dates, including milestones on older inquiries. Dates use the workspace time zone. Use the measure buttons and Daily counts for exact values. Empty periods show a message. Curves fall back to monotone or straight segments where natural interpolation would invent peaks.

After hosted migrations `20261222072202`, `20261222072227` and `20261222080255`, the authenticated Geely Group read matched the prior desk. There were 25 inquiries, 11 qualifications, 6 handoffs and 4 wins. The assistant remained in local mode. No provider account was connected.

Workflow settings, imports and routing use a configuration query that skips lead records. The hosted configuration matched the previous Geely Group desk.

In **Settings → Roles** and **CRM → Social sources**, use the chevron or press Enter on the row to expand it. A highlighted edge marks the open section. Save confirmations appear in a toast. Validation errors also stay beside the form.

## Delete and restore leads

In **CRM → Sales → Leads**, choose **Delete lead** and confirm the inquiry. Open **Deleted leads** from the list or **CRM settings**. Search by source or reference, then choose **Restore**. Users with contact access can also search by name or phone. The list shows deletion times in UTC.

Workspace Admins, Super Admins and CRM Admins can manage deleted leads. The standalone CRM Admin role sees a limited list with hidden contact details. Custom roles need **Delete and restore leads** and their current record scope still applies. Managing another person's inquiry also requires team editing permission.

Deletion preserves the original owner, customer link, notes and scheduled work. Restoring a lead can make existing reminders overdue and pending conversions eligible again. Jobs already in flight cannot be recalled. Each change records the actor, workspace and time in the private recovery log.

Migration `20261222145047` keeps active inquiries at `public.crm_leads` through an updatable view. New foreign keys should reference `public.crm_lead_records`. Since migration `20261227200000` that table holds the whole lead: its team, person, stage, answers, client and campaign. `private.crm_journeys` and `private.crm_details` are views on it, kept for older functions, so new code reads the table. `crm_journeys_before` and `crm_details_before` are copies of the old tables and are no longer written. Use `private.crm_activity` for active timelines. The hosted read after migration showed 26 Geely inquiries and no deleted records.

## Connect one channel at a time

1. A platform administrator opens **Settings → Integrations → Social accounts** to save the Meta app ID and secret. This app is shared across the installation. The portal uses an existing server-managed app when configured. A dedicated `CRM_META_APP_SECRET` takes precedence for CRM.
2. Open **CRM → Social sources**. Copy the callback and, as a platform administrator, the generated verify token into Meta's webhook settings. A server-managed `CRM_META_VERIFY_TOKEN` overrides the generated value and stays off the screen. Reverify after replacing the app secret. The callback needs a public HTTPS `APP_URL`. Provider subscriptions and permissions must be granted in Meta.
3. Select **Connect a Facebook Page** once per Page. Enter the Page ID and token. Optionally add the linked Instagram professional account ID. Classify each lead form ID once. A shared form cannot distinguish ad placements. Leave form lists blank to use messages or comments alone. The portal verifies the Page and Instagram association before saving.
4. For **Send conversion events to Meta**, add the Page's Facebook lead forms, dataset ID and Conversions API token. Keep the server delivery switch off until sharing is approved. Removing a dataset or form deletes the associated pending conversions.
5. Under **WhatsApp Business**, enter the phone number ID and a token with access to that number. Select the corresponding Page or leave it independent. The portal verifies and displays the phone number, discards its token and stores the association within the workspace. This selection does not modify the Page at Meta. Connect additional numbers separately. Use **Tracking settings** for sent and reply events. Staff notifications need a separate sender. Sales conversations remain in WhatsApp.
6. **Ad webhooks** supports Google Ads and a trusted TikTok forwarder. Supply a unique random key, account and form IDs. Only a one-way verifier is stored. Website forms use **Lead sources** and a trusted server sending a bearer token to `/api/crm/intake`.
7. Choose **Review first** for one account and channel. Test a permitted inquiry and verify the workspace, owner, source, timestamp and duplicate behavior before switching to automatic capture. Use **Off** to pause intake. Existing pending reviews remain. New events received while off are ignored and must be replayed by the sender if needed. Keep the original reference when replaying.

## Operations

- Keep `SUPABASE_SERVICE_ROLE_KEY` and a stable base64-encoded 32-byte `CRM_META_CREDENTIAL_KEY` on the server. Keep the encryption key in the deployment secret store and recovery plan. Never add provider tokens to source control. Existing `CRM_SOCIAL_CONNECTIONS` remains supported. Avoid registering an account or key in both places.
- Pause conversion delivery with `CRM_META_CONVERSIONS_ENABLED=false`. Keep the Page connected to retain pending jobs. Check the destination and expiry before resuming. Existing delivery configuration is in [Phase 07](phase-07.md).
- The [test matrix](phase-08-regression.csv) preserves R01–R122 and adds 25 pilot scenarios. See [verification gaps](phase-08-drift.md) and [local performance and recovery](phase-08-performance.md). Local fixtures exercise the portal independently of live providers. Further rollout needs an approved provider test and a backup check for the target environment.
