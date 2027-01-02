# Phase 03 · Manual sales journey

The CRM has its own sidebar section. The active workspace still determines access, contacts, settings and history. The portal uses its existing Lyra theme, responsive sidebar, heading, form controls and record sheet. The page list in `modules/crm/pages.ts` drives navigation, feature search and direct-link checks.

## Try the journey

1. Sign in to the local portal and choose **Northstar Demo → CRM → Today**. Use fictional details. This workspace uses hosted data and saved entries persist.
2. Choose **New lead**, enter the contact, source and interest, and check the owner, group and pipeline. The record opens after creation.
3. Log a call outcome and schedule a follow-up. **Call** opens the device dialer and **Open WhatsApp** hands off to the agent’s app. Opening a link records no successful contact. Enter the actual outcome separately.
4. Check **Follow-ups** and **Calendar**. Schedule a meeting from a record, mark attendance and enter the required feedback under **Meetings**. A scheduled task can remain actionable after closing the inquiry.
5. On **Leads**, choose **Board**, then drag a card or use **Move to** and **Move**. Complete required fields and use **Progress** to qualify, submit for review, hand off or record a sale according to the pipeline. Whoever asked for a review can take it back with **Withdraw request**.
6. Review **Customers**, open the timeline and start a new inquiry for the same person. Check **Report** for inquiry totals and permitted revenue by pipeline and currency.

## Page map

All paths below follow `/w/{workspace}/crm/`. The old CRM root redirects to the first permitted page. A saved `?lead=` link rechecks record access before showing a detail sheet.

| Section | Pages and paths |
| --- | --- |
| CRM | Today · `today`, Leads · `leads` (list, `?as=board` and `?state=deleted`), Customers · `customers` |
| CRM | Calendar · `calendar` (`?as=meetings`), Targets · `targets`, Report · `reports` |
| Manage | Needs review · `needs-review` |
| Manage → Import | Import leads · `imports`, Import history · `batches` |
| Manage → Channels | Lead sources · `sources`, Social sources · `social`, WhatsApp tracking · `whatsapp` |
| Manage → Rules | Lead assignment · `routing`, Duplicate rules · `matching`, Profile fields · `fields`, Pipeline settings · `pipeline-settings`, Call settings · `call-settings`, Meeting feedback · `meeting-feedback`, Follow-up automation · `automation`, AI settings · `ai-settings` |
| Manage → People and roles | Teams · `teams`, CRM access · `access`, CRM roles · `roles`, Change history · `history` |

Today shows the leads a role can see: a person's own, a team's or the whole workspace. Marketing and Management get the totals of this month instead. The old `team-today`, `follow-ups` and `meetings` addresses redirect to Today and the calendar. Leads lists all inquiries within the viewer’s scope, as a list or a board. Deleted leads are the **Deleted** choice of its Status filter, for people who may delete or restore. The old `pipeline` and `deleted` addresses redirect there. A lead can have a rating and up to 20 tags. The Rating and Tags filters find leads with any of the chosen values. Search inside a CRM page filters visible records. Portal search finds permitted feature pages. Record actions and history access are checked by the database.

## Administration

Phase 03 supersedes the explicit-grant requirement for approved Super Admins and workspace Admins in the earlier guides. They retain administrative access when assigned an operational role and groups. A workspace owner has the same CRM access as an Admin. The independent CRM Admin role manages configuration without automatic sales record access.

- Use **Manage → People and roles → Teams** to build the team list. Use **CRM access**, or the **Access** page of a person in Staff management, to give a CRM role and teams. Use **CRM roles** to build a custom role.
- The section levels of a person, role or permission group include CRM leads, CRM reports and CRM settings. They limit a CRM role and never add to it. When they close everything a role shows, **CRM access** says so under the role.
- For somebody who works only in the CRM, create a workspace role that opens only CRM leads and CRM reports, and give it to them with a CRM role. They start in the CRM and have no Overview. `/crm` is a short address that leads everybody to the CRM of their workspace.
- Use **Workspace settings → Workspace roles → Administrator assignments** for portal roles and permission groups. Assigning duties cannot grant platform administrator status. A duty does not keep a custom role or group from being deleted or archived, and disappears with it. Workspace Admins manage their own workspace. Platform-only operations remain restricted.
- Use **Change history** for CRM changes. Refresh before retrying a stale configuration edit.

## Pilot limits and verification

The sales desk loads the visible workspace records together. Add pagination before bulk ingestion. Deadline clocks use elapsed minutes, with defaults of 15 minutes to first attempt and 60 minutes to successful contact. Displays use Cairo time and date-time inputs use the device time zone. Automated escalations, live provider imports and AI qualification are outside this manual phase. There is no inventory or shared messaging inbox.

The SQL suites in `tests/crm-journey.sql` and `tests/portal-admin-permissions.sql` exercise the migrations against local synthetic data. The CRM browser cases in `tests/browser/feature-routes.mjs` use isolated fixtures. Run browser fixtures in a disposable checkout without hosted credentials.
