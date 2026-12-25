# Phase 05 · Social capture and WhatsApp

## Try it in Northstar Demo

1. In **CRM → Channels → Social sources**, check the connection list. No approved connections is a valid starting state. Enable a source only after its provider callback and account are verified.
2. **Lead intake → Capture review** shows the oldest 100 pending submissions and retrieval failures. Check the original platform for sales interest. Accepting can create an inquiry or send a possible match to Duplicate review. Dismissal retains the receipt so a retry cannot reopen it.
3. **Channels → WhatsApp tracking** starts in one-click manual mode. For a device test, use a consenting test contact owned by the signed-in agent with an international number. Never send messages to fictional demo contacts. An agent who closes WhatsApp without sending should choose **Dismiss without sending**. Only recording a send stops the attempt clock. A reply stops the contact clock.
4. In required-note mode, try saving without a note or next action. Scheduling a follow-up also requires a future time. Automatic tracking requires explicit capability checks per approved number. Uncertain receipts need an administrator to match or dismiss them. A single same-outcome manual report within 15 minutes of the event can be verified without duplicating its note or task.
5. **Channels → Staff alerts** contains workspace policy, personal preferences and active reminders. **Workflow → Lead assignment** controls the calendar and missed first attempt policy. The default keeps the owner. Optional manager review and a single automatic transfer run on the existing authorized delivery worker's next tick. A pending assignment decision blocks automation. An outstanding WhatsApp outcome or a missing teammate requires review. A recorded attempt cancels only a deadline-based review.
6. **Lead intake → Import leads** shows dates and field coverage for the returned batch. The actual historical range depends on the account and the export. Use the same platform name, account ID and submission ID to reconcile live receipts with historical rows.

## Server setup

All connections are opt-in. Use private runtime secrets. Keep the public portal environment and ad-reporting OAuth grants separate. Never place CRM credentials in client code or commit them.

`CRM_SOCIAL_CONNECTIONS` accepts an array. The following placeholders illustrate the shape. Use a real workspace UUID, provider IDs as strings, and distinct secrets of at least 20 characters.

```json
[
  {"wid":"<workspace UUID>","channel":"fb_form","account":"123","forms":["456"],"token":"<page access token>"},
  {"wid":"<workspace UUID>","channel":"ig_comment","account":"789"},
  {"wid":"<workspace UUID>","channel":"google","account":"101","forms":["202"],"token":"<Google form key>"},
  {"wid":"<workspace UUID>","channel":"tiktok","account":"303","forms":["404"],"token":"<relay bearer token>"},
  {"wid":"<workspace UUID>","channel":"whatsapp","account":"505"},
  {"wid":"<workspace UUID>","channel":"ctwa","account":"505"}
]
```

- **Meta** uses `/api/crm/social/meta` for the verification challenge and signed POST. Set `CRM_META_VERIFY_TOKEN` and `CRM_META_APP_SECRET`. Register approved Page and form IDs for `fb_form` and `ig_form`. Use distinct forms per channel. The server retrieves form details with the Page token. A failed lookup is retriable in Capture review. Approve only necessary subscriptions for `messenger`, `ig_dm`, `fb_comment` and `ig_comment`. Use the webhook entry ID for the account. Direct message text is discarded. Comment excerpts are limited to 300 characters during review.
- **WhatsApp** uses the same signed endpoint. Bind the phone number ID to `whatsapp` for activity and `ctwa` for messages with ad referral evidence. An ad referral is treated as an inquiry, not a reply to an older lead. A click alone creates nothing. Use a different phone number ID for staff alerts.
- **Google Ads** posts lead form JSON to `/api/crm/social/google` using the configured `google_key`. Test submissions are ignored.
- **TikTok** requires a trusted, authorized form relay to POST to `/api/crm/social/tiktok` with a bearer token. Send `advertiser_id`, `form_id`, `lead_id`, `name`, `phone`, and optional `interest`, `campaign_id`, `ad_id`, `create_time`. This endpoint does not implement native TikTok authorization.
- **Staff delivery** uses `CRM_STAFF_ALERT_ACCOUNTS`, a JSON array with a workspace `wid`, optional `email` and `push` booleans, and an optional `whatsapp` object. Configure the dedicated sender ID, token, Graph version, template name, language, `templateApproved`, `deliveryVerified` and a `verifiedStaff` map of user UUIDs to international phone numbers. The approved template takes a single CRM link in the body. Enable only after a verified test. Delivery requires both workspace and employee preferences plus employee consent for WhatsApp.
- Use the [Phase 04 guide](phase-04.md) for the read-only import connector and file limits. Platform labels for matching are Facebook, Instagram, Google Ads, TikTok and WhatsApp.

Provider subscriptions, production callback registration, customer sends and live delivery tests are separate from applying these database migrations.
