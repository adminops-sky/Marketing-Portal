# Current application contracts

Every workspace page and action verifies the Supabase session and current workspace membership. RLS scopes direct queries. Security-definer RPCs have scoped execute grants, empty search paths and explicit membership checks. The worker receives only operation IDs and provider references.

| Surface | Action | Permission and transaction |
|---|---|---|
| Home | Create organization + workspace | Super Admin, or an Owner, Admin or Managing Director of a workspace that is not a demo. Inserts owning memberships in the same transaction. |
| Team and join | Issue and redeem one-time codes | Owner/admin can issue codes. Verified matching email, fresh issuer role and current expiration are required on redemption. |
| Projects | Create project | Owner, admin, department head or manager. |
| Tasks | Create a task, with an optional assignment, client, project, campaign, signal, lead or deal | Everyone except viewers, for themselves. Team leads and above also for people in their scope, and a CRM Manager or Team Leader for people below them in their CRM teams. Same-workspace and same-project relationships enforced in SQL. The creator must be able to open the lead. |
| Tasks | Move to a permitted status, or change title, text, priority, due date and time | Whoever leads the assignee, or the assignee for eligible transitions. People also change and finish a task they made for themselves. Locks the task while checking current state. |
| Tasks | Comments and files through `task_thread`, `task_comment` and `task_file` | Whoever can open the task reads them. Everyone who can be given a task writes. People remove their own, and whoever leads the assignee removes any. Closed to MCP clients. |
| Campaigns | Create, edit, start, or stop a campaign | Owner, admin, department head or manager. Meta campaign imports require an owner or admin and use ad-account read access. |
| Sources | Register, approve, collect now, or schedule | Analysts, managers and department heads can register, for a project whose client they can open. Owners and admins approve sources and control collection. People see the sources of their clients. Manual collection requires a saved key and available budget, and a client that is not paused or ended. Supabase handles scheduled collection, and manual collection that had to wait. Continuations use a private cursor. |
| Find businesses | Search the ad library and add a business as a lead | Needs edit access to Market Intelligence and the right to add leads. Each page counts one credit before the provider is called, and a deep search asks for one page after the other from the browser. It stops at its own limit of 1 to 200 credits, at any error and when the page closes, and never repeats a request by itself. A person can ask for up to 60 pages in a minute. One word in one country ends near 1,500 ads. Results are not stored. |
| Words for Find businesses | Suggest up to eight market words from a description | Needs the same access as the search, and an AI key of the workspace. Uses no search credit. The description, the words and the countries stay in the browser of the person. The description goes to the AI provider without what looks like a phone number or an email address. |
| Signals | Search, review, and configure automatic topic rules | People see the posts of the clients they can open. New evidence is matched against workspace keyword phrases. The worker uses the selected Gemini, GPT, or Claude provider for unmatched text when configured. |
| Owned accounts | `GET /api/auth/tiktok/login?workspace=<uuid>` and `GET /api/auth/tiktok/callback` | Full portfolio access with owner or admin privileges. Confirm the returned profile in Company Portfolio. |
| Company snapshots | `POST /api/internal/meta/snapshots` | Server scheduler with the configured bearer secret. Handles legacy Meta and selected company accounts. |
| Google reporting | `POST /api/internal/google/sync` | Server scheduler with the Google worker secret. Claims up to three active resources. |
| Google CSV | `GET /api/google/export` with `workspace`, `client`, `mapping`, `source`, `from` and `to` | Full Google reports access and visible resource. Supply IDs, an active source and an inclusive ISO date range of 1–92 days. |
| Meta Graph | Authorize managed Pages through OAuth, a User token, or a Page token | Owners and admins with the relevant features can connect. A submitted Page token is matched to the supplied Page ID and stored in Vault. |
| MCP | Read workspace summaries and manage approved workspace records and competitor classifications | An OAuth grant and current feature access are required. Writes also require an explicit management grant from a workspace Owner or Admin with Full access. |
| Time | Start, pause, resume, stop and record a completed window | Own time only. The live timer requires a task. One active entry per user, workspace and task. Timers on different tasks can run concurrently. Manual overlap checks hold the same user lock. |
| Reports | Generate a fixed snapshot | Analyst or manager. New reports use local calendar days and freeze their exact observation window and source set. |
| GET `/w/{workspace}/reports/{report}/export` | Download CSV | Owner, Admin, Head, Manager, Analyst or MD with Reports access. Scope checked again at download. |
| GET `/w/{workspace}/tasks/files/{file}` | Open a file of a task | Whoever can open the task. Scope and the download budget are checked each time, before a signed redirect. |
| Collector | Claim and finish an operation | Portal server and Supabase Edge Function with service-role access. Validates rights and writes idempotently. |

Current pages use framework Server Actions. The future versioned REST surface in the audit remains a design reference.
