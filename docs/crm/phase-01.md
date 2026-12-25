# Workspace CRM · Phase 01

The CRM opens from the existing workspace sidebar or feature search at `/w/{workspace}/crm`. Overview remains the workspace home. This phase covers access to a **read-only design preview**. Sales screens label synthetic examples and can switch to an empty queue. Settings and reporting have separate empty states. No preview action contacts a customer, performs a transfer or sends data to a provider.

## Portal map

| Existing module | Phase 01 decision |
| --- | --- |
| `modules/workspace/session.ts` | Reuse approved login, workspace selection and the existing portal guard. The Super Admin alias to owner does not establish a CRM grant. |
| `modules/crm/access.ts` and `roles.ts` | Use the caller’s session to read their own grant. Cache the lookup within a request. Unknown roles fail closed. Read failures hide the destination and show a retry message on the direct route. |
| `modules/workspace/navigation.ts`, `components/workspace-shell.tsx`, `app/w/[workspace]/(portal)/` | Keep one workspace dispatcher and the existing switcher. Gate CRM explicitly because missing feature mappings otherwise allow navigation. Reset selection on workspace or role change. |
| `app/api/search/route.ts`, `modules/search/contracts.ts` | Feature search shares the navigation check. Existing Client accounts represent operations and time tracking. CRM contacts will need separate scoped record search. |
| `modules/crm/home.tsx`, `worklist.tsx` | Server selects the role landing. The interactive list uses the local Button and Sheet. Filter counts, detail focus and keyboard dismissal can be tested without provider accounts. |

### Independent CRM roles

Phase 01 implements the landing decision. The following permission targets guide the Phase 02 role builder. No CRM data permissions or live assignments have been enabled.

| CRM role | Landing | Intended visibility and actions |
| --- | --- | --- |
| CRM Admin | CRM settings | Manage roles, sources, settings and AI budgets. Require a separate permission for customer data. |
| Sales Manager | Team Today | Managed teams, workload, assignment, transfers and designated approvals. |
| Team Leader | Team Today | Own team, follow-ups and in-team reassignments. Only designated approvers can resolve conflicts. |
| Sales Agent | Today | Assigned leads by default, permitted contact history, outcomes, meetings and next steps. |
| Marketing | Reports | Campaign totals and quality. No customer details by default. |
| Management / MD | Reports | Company totals, sales and revenue by currency. No customer details by default. |

A grant belongs to a workspace membership. Removal of that membership removes the grant. Two migrations create the table and scope the session claim lookup. Authenticated users have read-only access to their own grant under restrictive account approval and session checks. Anonymous users have no table access. No live grants were seeded. For recovery, disable CRM entry by revoking the affected CRM grant through authorized administration. Preserve unrelated workspace membership and portal roles.

Phase 02 should add custom role definitions and assignment management with an audit trail. Keep the six initial codes as templates. Enforce action and field permissions in the database, including detail links, counts, exports and AI. A team’s queue, another agent’s history and permission to edit an inquiry are separate decisions. See [the portal decisions](../refactor/architecture-decisions.md).

## Source readiness

Owners below are responsible roles. No account IDs, phone numbers, keys or customer exports are stored here. The hosted check covered schema and aggregate connection states. Local app configuration and reporting access do not prove lead retrieval. No live source, form or telephone number has been approved for testing in this phase.

| Source and required asset | Owner | Access and current evidence | Test path or blocker |
| --- | --- | --- | --- |
| 8X CRM and other CRM exports | CRM Admin | Authorized CSV or Excel export with source IDs and field dictionary. Actual formats and history coverage unverified. | Synthetic contacts, two interests, a repeated ID and an unmapped owner. Historical imports must not restart outreach. |
| Direct CRM connection | CRM Admin | Read-only tenant credentials, record scopes and test account pending. [8X describes integrations](https://blog.8xcrm.com/) without establishing this tenant’s read access. | Simulate interrupted pagination, resume and compare the same IDs from a file. No write-back or scheduled sync. |
| Facebook Lead Ads | Marketing | Page, ad account and form IDs plus approved lead retrieval. Portal portfolio status showed an access issue. | Replay a synthetic submission twice and retain campaign and timestamp once. |
| Instagram Lead Ads | Marketing | Professional account, linked business assets, ad and form identifiers. Lead access unverified. | Test overlapping historical and new submissions. |
| Messenger and Instagram DMs | Marketing | Separate Page and professional account event permissions unverified. | Review a simulated sales inquiry and a support request separately. Replies stay external. |
| Facebook and Instagram comments | Marketing | Page or media identity and event permissions pending. Existing portfolio code reads limited observations. | Test capture and review modes separately in two companies. |
| Click-to-WhatsApp ads | Marketing | Business number and referral evidence required. No verified number. | A click alone creates no lead. Link a confirmed inquiry to the ad once. |
| Agent WhatsApp | Sales Manager | Agent device and permitted destination. Automatic events depend on number eligibility and approved business access. | Test an abandoned launch, manual outcome, outage and delayed confirmation. Keep chats in WhatsApp and exclude transcripts. |
| Click-to-call | Sales Manager | Agent dialer, contact permission and permitted number. No phone integration needed. | Use a fixture to cancel a handoff, then log an outcome manually. |
| Google Ads | Marketing | Ads reporting mapping marked ready. Form delivery and historical coverage unverified. | Use a test form event and verify campaign attribution separately from reporting. |
| TikTok instant forms | Marketing | Advertiser account, form IDs and lead access pending. Existing social reporting does not establish lead access. | Map a synthetic form and replay the delivery. |
| Website forms | CRM Admin | Approved site, stable form ID and sender credentials pending. | Synthetic campaign, landing page and incomplete contact details. |
| Custom webhooks | CRM Admin | Approved sender and source-to-workspace mapping pending. | Reject unknown senders and replay the same accepted reference. |
| Manual entry | Sales Agent | Explicit CRM grant and create permission in Phase 03. | Log a walk-in, referral and callback in separate workspaces. |
| Employee alerts | CRM Admin | Existing portal notifications, push and email paths. WhatsApp sender, staff opt-in and template approval pending. | Simulate revoked access, opt-out and canceled escalation. No customer text in alerts. |

Map each provider asset to a company before enabling it. Keep source IDs, original times and owners when available. Route uncertain duplicates to review. Validate the two contact deadlines independently. See [social setup](../social-setup.md) and [integration setup](../integrations-setup.md).

## Design and review

The work list keeps priority, next action and due time together. The panel opens from the selected row and returns keyboard focus to it. On narrow screens the action moves below the name. The design uses the portal’s Lyra taupe theme, burnt orange selection line, square panels, Oxanium headings and Geist body. Call and WhatsApp actions, assignment submissions and editable records belong to subsequent phases. Inventory and a CRM inbox are excluded.

| Role | Review task | Result in synthetic browser fixture |
| --- | --- | --- |
| Agent | Filter New leads, inspect an Arabic name, open details with Enter and close with Escape | Selection and focus preserved |
| Manager | Filter Approvals and inspect a transfer with a pending callback | Current owner and next commitment remain visible |
| Analyst and administrator | Open Reports or CRM settings | No sample customer rows |
| Ungranted portal owner | Search for CRM, then open a direct link | No result and page unavailable |
| Viewer during a failed permission lookup | Open CRM, then Projects | Retry message, no preview and portal remains usable |

Tested 320, 390 and 1440 px in light and dark themes. The browser suite used a disposable build, synthetic auth and a loopback fixture. SQL tests used a disposable in-memory replay. The hosted database was checked separately for policies, grants and migration history.

- Run `npm run typecheck`, `npm run lint`, `npm run test:unit`, `npm run test:sql` and `node tests/architecture.mjs`.
- Run the CRM tests in `tests/browser/feature-routes.mjs` under the isolated environment from `tests/run-browser.sh`. The default uses Chromium. Set `PORTAL_HEADLESS_SHELL=1` for the headless shell.
- Before a live pilot, verify a disposable workspace with explicitly granted test users, check provider-specific access and rehearse import reconciliation. Keep the existing Strada CRM untouched.
