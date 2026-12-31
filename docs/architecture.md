# Jupiter architecture

## Product requirements and release order

The platform combines listening, work management, time management, campaigns and reports in a workspace. Build a complete signal-to-task-to-time path first. Deliver campaigns and immutable metrics alongside that foundation. Add collaborative approvals, licensed ingestion and provider-specific coverage, then intelligence and automation. Preserve the source evidence reference when a signal becomes work. The [Jupiter audit](../jupiter-social-listening.md) remains the provider and behavioral reference.

## Approaches

A modular Next.js app plus Supabase keeps authorization and reporting semantics close to the business workflows. Splitting the domains into services early would add deployment and tenant-scoping complexity. Building only an interaction prototype would leave membership, evidence and timer reliability unproven. The modular monolith in the brief is the chosen approach. Use one durable job mechanism backed by PostgreSQL, with bounded workers and leases. Separate adapters by data rights and credentials.

## Data relationships

```mermaid
erDiagram
  ORGANIZATIONS ||--o{ ORGANIZATION_MEMBERS : includes
  ORGANIZATIONS ||--o{ WORKSPACES : owns
  WORKSPACES ||--o{ WORKSPACE_MEMBERS : includes
  WORKSPACES ||--o{ PROJECTS : scopes
  PROJECTS ||--o{ CAMPAIGNS : contains
  PROJECTS ||--o{ SOURCES : configures
  SOURCES ||--o{ SIGNALS : yields
  SOURCES ||--o{ SYNC_RUNS : tracks
  SIGNALS o|--o{ TASKS : supports
  PROJECTS o|--o{ TASKS : contains
  TASKS o|--o{ TIME_ENTRIES : tracks
  WORKSPACES ||--o{ REPORTS : freezes
```

Each business object has a workspace key. Composite references enforce project/source/task pairing. A task stands alone or names one project or client, and it can name a lead or deal. Publication time and observation time are distinct. The live timer requires a task. A user can run timers on different tasks, with one active timer per workspace and task. Start and Resume continue an entry only on the Cairo day it began, with the same note and work type, and otherwise save it and go on in another one. A running timer stays one entry past midnight. Manual entries have a separate validation path. Report snapshots freeze their time window and computation version. Provider keys stay server-side.

## Permission matrix

| Role | Workspace data | Configure work and campaigns | Configure listening | Manage integrations | Time |
|---|---|---|---|---|---|
| Owner, admin | Read | Yes | Yes | Yes | Own entries |
| Head, manager | Read | Yes | Yes | By admin | Own entries |
| Lead | Read | Manage work | Review only | By admin | Own entries |
| Member | Read | Add and finish own tasks, move assigned tasks | Posts of their clients, with the section | By admin | Own entries |
| Analyst | Read | Add and finish own tasks, move assigned tasks | Review and define sources | By admin | Own entries |
| Viewer | Read | Read | No | By admin | Read own entries |

Sources, posts, runs and saved reports follow the client. People see them when they have Market Intelligence and can open the client. An account manager has the section without a setting. Owners, admins and the managing director see all of them, and the managing director changes none.

Task views use workspace roles and department membership. Owners and admins can manage assignments across the workspace. The managing director can track all departments and assign and review department heads. Heads manage their department's managers, leads, analysts and members. Managers can manage leads, analysts and members in their department. Leads can manage analysts and members in their department. All three also manage the people who report to them when one of the two has no department. A CRM Manager or Team Leader leads the people below them in their CRM teams in the same way, except for deleting tasks. Everyone except viewers adds tasks for themselves. Members and analysts open the tasks they have or made. Viewers read the tasks of their department, and none without a department.

Reviewers can approve a task with a star rating or send it back with feedback. A task that is ready for review is told to the person in “Reports to”, or to the Owners and Admins when there is none. Ratings and progress are tied to assigned work. Whoever can open a task reads its comments and files. Its lead is “Private lead” for readers who may not open that lead. Owners approve everybody else’s hours, Admins everybody’s except an Owner’s, heads those of their department, and heads, managers and leads those of the people who report to them, unless the two are in different departments. The nearest approvers are told about new hours, and about returned ones that are sent again: the person they report to and the head of the department, and for a head the managing director and the Owner. Without one, the Owners and Admins are told. Super Admins are always told. The hours of somebody who left stay in the reports as “Name (former member)”. Fortnight review covers time entries from the start of the previous Cairo workweek through today, with a shortcut back to the regular time log. Exports and background workers check current entitlement.

## Dashboard reads

The workspace page authenticates the session and checks feature access before rendering its view. Command Center uses `command_center_range_analytics` and `command_center_period_analytics` for the chosen dates and `command_center_search_tasks` for its list of assignments. Mission Control uses `mission_control_period`, which counts all open tasks and the tasks created in the chosen dates by their current status, under row-level security. Tasks uses the paged, filtered task list and `task_progress_details` for assignee totals and bounded title previews. Those RPCs have different reporting scopes and date semantics. The React components take typed view data. Client navigation retains the selected workspace, role and filter context through authenticated requests. Task mutations revalidate the workspace layout so the active task list and chart refresh together.

Provider adapters handle outbound requests. Listening charts and the Google reporting rollup read persisted results. Google refreshes run through `/api/internal/google/sync`. The GA4 report also queries exact-range distinct-user counts when saved daily coverage is complete, since adding daily users double-counts repeat visitors. Meta's Company Portfolio can schedule a refresh independently of the visit and has a separate snapshot endpoint. The [integration verification record](dashboard-validation.md) lists runtime boundaries and the checks performed.

## Provider capability matrix

| Provider | Eligible acquisition | Constraint |
|---|---|---|
| CreatorCrawl and ScrapeCreators | Selected public references with documented rights and a workspace-approved credit budget. The server and scheduler use HTTP adapters. | Verify platform endpoint, supported identifiers, credit and coverage. Block disallowed or unreviewed sources. |
| Official Facebook Graph | Granted Pages and separately approved Page public access where eligible. | Groups API has retired. Reading an arbitrary Page URL does not establish rights. |
| Official Instagram API | Scoped professional account with approved login configuration. | Linked-Page requirements vary by login type. Private insights and arbitrary comment history require specific eligibility. |
| Google Ads, GA4 and Search Console | Workspace OAuth grants with per-client resource mappings and saved report data. | Read access and enabled mappings are required for the sync worker. Historical Tag Manager records are retained with synchronization disabled. |
| Gemini, OpenAI and Anthropic | Workspace-selected analysis adapter using bounded inputs and structured output. | Human corrections are separate observations. Advice uses scoped aggregates. |

See the [audit provider matrix](../jupiter-social-listening.md#5-meta-integration-analysis) for specific Meta permissions, endpoints and limits. [ScrapeCreators MCP](https://docs.scrapecreators.com/integrations/mcp/) · [Supabase SSR](https://supabase.com/docs/guides/auth/server-side/creating-a-client)
