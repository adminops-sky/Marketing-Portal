# Current application contracts

Every workspace page and action verifies the Supabase session and current workspace membership. RLS scopes direct queries. Security-definer RPCs have scoped execute grants, empty search paths and explicit membership checks. The worker receives only operation IDs and provider references.

| Surface | Action | Permission and transaction |
|---|---|---|
| Home | Create organization + first workspace | Signed-in user. Inserts owning memberships in the same transaction. |
| Team and join | Issue and redeem one-time codes | Owner/admin can issue codes. Verified matching email, fresh issuer role and current expiration are required on redemption. |
| Projects | Create project | Owner, admin or manager. |
| Tasks | Create task, optional signal evidence and assignment | Owner, admin, manager or lead. Same-workspace and same-project relationships enforced in SQL. |
| Tasks | Move to a permitted status | Managers/leads or assignee members for eligible transitions. Locks the task while checking current state. |
| Campaigns | Create, edit, start, or stop a campaign | Owner, admin or manager. Meta campaign imports require an owner or admin and use ad-account read access. |
| Sources | Register, approve, collect now, or schedule | Analysts and managers can register. Owners and admins approve sources and control collection. Manual collection requires a saved key and available budget. Supabase handles scheduled collection. Continuations use a private cursor. |
| Signals | Search, review, and configure automatic topic rules | New evidence is matched against workspace keyword phrases. The worker uses the selected Gemini, GPT, or Claude provider for unmatched text when configured. |
| Meta Graph | Authorize managed Pages through OAuth, a User token, or a Page token | Owners and admins with the relevant features can connect. A submitted Page token is matched to the supplied Page ID and stored in Vault. |
| MCP | Read workspace summaries and manage approved workspace records and competitor classifications | An OAuth grant and current feature access are required. Writes also require an explicit management grant from a workspace Owner or Admin with Full access. |
| Time | Start, pause, resume, stop and record a completed window | Own time only. One active entry regardless of workspace. Manual overlap checks hold the same user lock. |
| Reports | Generate a fixed snapshot | Analyst or manager. New reports use local calendar days and freeze their exact observation window and source set. |
| GET `/w/{workspace}/reports/{report}/export` | Download CSV | Analyst or manager. Scope checked again at download. |
| Collector | Claim and finish an operation | Portal server and Supabase Edge Function with service-role access. Validates rights and writes idempotently. |

Current pages use framework Server Actions. The future versioned REST surface in the audit remains a design reference.
