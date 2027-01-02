# Phase 04 · Intake and assignment

## Try Northstar Demo

Open **Today** in Northstar Demo. The twelve fictional inquiries include a new lead, an overdue first attempt, a callback, a scheduled meeting, outstanding meeting feedback, a qualified lead, a won customer, a lost sale, an opt-out, a historical follow-up awaiting activation, an incomplete inquiry and an unassigned lead. The simulated sale adds EGP 85,000 to demo revenue. No customer messages were sent. Use the demo records for practice only.

1. Open **Manage → Needs review**. Open the waiting assignment and give the lead to someone with a reason. In a workspace without sales staff, an administrator can explicitly take the lead. The response timer begins when assigned.
2. On the same page, open the repeat inquiry. It waits because it names no interest. Join it to the open lead, add a new lead for the contact, or add a different person. A repeat with the same phone and interest joins its open lead by itself and the owner gets a notification. The lead keeps its own details, and the answers of the repeat are in its history. A new lead or a different person gets those answers. An answer the contact already has stays, and one that no longer fits its field is only in the history.
3. Open **Import history**. Inspect the demo batch. Its historical reminder stays inactive until explicitly activated.
4. Open **Import leads** and choose a small CSV file with an ID, a name, a phone number and an interest in each row. Review mappings and select **Preview import**. Cancel to avoid adding records or confirm to save them. Repeat to check the skipped count.
5. Open **Manage → People and roles → CRM access** to assign staff. Assigning duties to portal administrators preserves administrative permissions. CRM groups are workspace-specific.

## Sales roles

| Role | Default scope and responsibility |
| --- | --- |
| Telesales | Assigned inquiries, calling, follow-ups, profiles and queue claims. WhatsApp is disabled by default. |
| Sales | The same assigned scope with WhatsApp handoff. Existing sales_agent grants carry over. |
| Team Leader | One team, including team edits and assignments. |
| Manager | Managed teams, assignment decisions, qualification approval and reports. Existing sales_manager grants carry over. |

Portal Admins and Super Admins manage raw imports, cross-team identity review and sender credentials. CRM settings access controls assignment configuration. The other CRM Admin, Marketing and Management roles remain available. Current CRM identity, record scope and action rights are checked by the database.

## Routing

**Lead assignment** supports manual, round robin, workload, campaign and custom rules. Supply a fallback team with eligible sales staff before enabling automatic distribution. All active rules participate in conflict detection. Multiple matches require a manager. A later change that suggests a different team creates a transfer review. The current owner retains responsibility until approval. Replies, activity history, first-contact times and scheduled tasks remain with the inquiry. The time for the first call starts again with a new owner when nobody has tried the lead yet.

Set working days, opening and closing times, time zone, holidays and primary and backup approvers. The initial calendar uses Cairo time, Sunday through Thursday, 09:00–17:00. The escalation deadline defaults to 15 working minutes. The primary approver decides about the leads they can see. For any other lead, and when they no longer approve, every manager who sees the lead is told and can decide. Today displays in-app alerts on load or refresh. This phase does not send email, push or WhatsApp alerts.

**Duplicate rules** controls the link window, interest matching and optional name checks. Shared phone numbers require review. Missing source references also require review. Import retries use workspace, source, account, record type and reference. Provide the original platform, platform account and submission ID for overlapping advertising exports. Exact repeats preserve existing values. Historical imports can add original dates, milestones, outcome, deal amount and currency, notes, mapped stages, opt-outs and eligible owners. They do not start response clocks.

## Intake formats

File imports accept CSV and XLSX up to 5 MB, 100 columns, 100 rows and 800 KB of mapped data per batch. Save column mappings on the current device if needed. Each confirmation is atomic. An interrupted submission can be retried. Import history shows the latest 30 batches. For a file of more than 100 rows it lists up to 200 rows that need attention or have a reminder to activate. Correct invalid rows individually. A date without a time zone is Cairo time, and the day comes before the month. Preserve phone numbers as text. Multiple-choice answers use a vertical bar separator, and tags also a comma. Only a historical import saves tags. Headings of an 8X export, stages and salespeople are matched by name. The list of other headings is `aliases` in `modules/crm/import-data.ts`. A salesperson whose name nobody here has leaves the lead without an owner.

The read-only connector uses the server environment variable `CRM_IMPORT_CONNECTIONS`, a JSON array of objects with `wid`, `source`, `account`, `url` and `token`. **Import leads** offers **Read-only API** only in a workspace that has an entry there. Configure only trusted HTTPS export endpoints. The server makes a bearer-authenticated GET with record type, optional date and form filters and a 101-record limit to detect overflow. It accepts a flat JSON record array or an object containing a rows array. Split larger exports by date or form. Live provider accounts require their own authorization and compatible export endpoints.

**Lead sources** issues a one-time bearer token for each source/account pair. Send JSON to `POST /api/crm/intake` from a trusted backend. Keep credentials server-side. A sender registration fixes the workspace, source and account and can restrict the form. An example payload follows.

```json
{"ref":"example-123","name":"Sample inquiry","phone":"+12025550188","interest":"Test drive","form":"vehicle","campaign":"Launch"}
```

Sender records support key mapping. The optional fields object uses CRM field IDs with typed values. Successful requests commit the event reference and resulting work together before acknowledgement. Disabled or mismatched senders are rejected. A public website needs a server-side form handler to forward the request. No provider credentials, external webhooks or scheduled imports are enabled by this change.

## Verification

Use the local SQL suites for overlap, workspace isolation, working hours, routing, escalation, retry, manual decisions and the guarded Northstar fixture. The fixture in `tests/seed/northstar-crm.sql` is deliberately separate from schema migrations. It checks the workspace ID, demo name, approved platform administrator and clean starting state. Repeating it skips the existing demo batch.
